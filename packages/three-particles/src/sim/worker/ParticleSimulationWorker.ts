import type { Matrix4 } from 'three'
import type { ParticleEffectModel } from '../../model'
import type { EmitterDriver } from '../../object/EmitterDriver'
import { allocateRenderBuffers, type RenderBuffers } from '../renderTarget'
import {
    type FromWorkerMessage,
    type ToWorkerMessage,
    transferablesOf,
} from './protocol'
import { createDefaultSimulationWorker } from './workerFactory'

export interface ParticleSimulationWorkerOptions {
    /**
     * Creates the Worker. Defaults to the library's bundled
     * `simulationWorker.js` (resolved next to the library's `index.js`).
     */
    createWorker?: () => Worker
    /**
     * Share render buffers with the worker through SharedArrayBuffer instead
     * of transferring them each frame. Defaults to true when the page is
     * cross-origin isolated (`crossOriginIsolated`); ignored otherwise.
     */
    sharedMemory?: boolean
}

/** An emitter object the worker produces frames for. */
export interface RemoteEmitter {
    readonly driver: EmitterDriver
}

/**
 * The Web Worker that simulates particle effects. One worker can serve any
 * number of effects; a `ParticleEffect` uses
 * {@link ParticleSimulationWorker.shared} unless given its own (to choose
 * how the worker script is loaded, or to spread effects over several
 * workers).
 *
 * Each effect keeps at most one step in flight: `update(dT)` posts a step
 * when the previous frame has arrived and otherwise accumulates `dT`, so
 * the main thread never waits on the worker. Frames are therefore shown
 * one update late.
 */
export class ParticleSimulationWorker {
    private static sharedInstance: ParticleSimulationWorker | null = null

    /** The worker used by effects that don't specify one. */
    static get shared(): ParticleSimulationWorker {
        return (this.sharedInstance ??= new ParticleSimulationWorker())
    }

    /** True when frames travel through SharedArrayBuffer. */
    readonly sharedMemory: boolean

    private worker: Worker | null = null
    private failure: Error | null = null
    private nextId = 1
    private readonly effects = new Map<number, RemoteEffect>()

    constructor(
        private readonly options: ParticleSimulationWorkerOptions = {},
    ) {
        // Browsers only allow SharedArrayBuffer messaging on cross-origin
        // isolated pages; environments without the flag (Node) allow it.
        const canShare =
            typeof SharedArrayBuffer !== 'undefined' &&
            (globalThis as { crossOriginIsolated?: boolean })
                .crossOriginIsolated !== false
        this.sharedMemory = canShare && (options.sharedMemory ?? true)
    }

    /** Set once the worker failed to start or crashed. */
    get error(): Error | null {
        return this.failure
    }

    /** Starts the worker if needed. Throws when it can't be created. */
    private ensureWorker(): void {
        if (this.failure) throw this.failure
        if (this.worker) return
        if (!this.options.createWorker && typeof Worker === 'undefined')
            throw new Error(
                'three-particles simulates in a Web Worker, which is not available here. Pass `createWorker` to a ParticleSimulationWorker to supply one.',
            )
        let worker: Worker
        try {
            worker = (
                this.options.createWorker ?? createDefaultSimulationWorker
            )()
        } catch (error) {
            // eslint-disable-next-line preserve-caught-error -- the ES2019 lib has no ErrorOptions; the message carries the cause.
            throw new Error(
                `three-particles could not start its simulation worker: ${errorMessage(error)}`,
            )
        }
        worker.onmessage = (event: MessageEvent<FromWorkerMessage>) =>
            this.onMessage(event.data)
        worker.onerror = (event) => {
            event.preventDefault()
            this.fail(
                `the simulation worker failed to load or crashed (${event.message || 'no details'}). ` +
                    'Check that simulationWorker.js is served next to the library, or pass `createWorker`.',
            )
        }
        worker.onmessageerror = () =>
            this.fail('a simulation worker message could not be decoded')
        this.worker = worker
    }

    private fail(message: string): void {
        if (this.failure) return
        this.failure = new Error(`three-particles: ${message}`)
        console.error(this.failure)
        this.worker?.terminate()
        this.worker = null
        const effects = [...this.effects.values()]
        this.effects.clear()
        for (const effect of effects) effect.fail(this.failure)
    }

    private onMessage(message: FromWorkerMessage): void {
        if (message.type === 'error') {
            const error = new Error(
                `three-particles simulation worker: ${message.message}`,
            )
            const effect =
                message.id === null ? undefined : this.effects.get(message.id)
            if (!effect) {
                console.error(error)
                return
            }
            this.effects.delete(effect.id)
            effect.fail(error)
            return
        }
        this.effects.get(message.id)?.onFrame(message)
    }

    /** @internal */
    post(message: ToWorkerMessage, transfer: Transferable[] = []): void {
        this.worker?.postMessage(message, transfer)
    }

    /**
     * Registers an effect's emitters with the worker.
     * @internal Used by ParticleEffect.
     */
    attach(
        model: ParticleEffectModel,
        emitters: readonly RemoteEmitter[],
    ): RemoteEffect {
        this.ensureWorker()
        const id = this.nextId++
        const effect = new RemoteEffect(this, id, emitters)
        // Registered before init is posted, so even an immediate error reply
        // finds the effect.
        this.effects.set(id, effect)
        effect.init(model)
        return effect
    }

    /** @internal */
    detach(id: number): void {
        if (this.effects.delete(id)) this.post({ type: 'dispose', id })
    }

    /** Stops the worker. Effects attached to it can no longer update. */
    terminate(): void {
        this.fail('the simulation worker was terminated')
        if (ParticleSimulationWorker.sharedInstance === this)
            ParticleSimulationWorker.sharedInstance = null
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/** Strips what the worker can't receive (and doesn't need) from a model. */
function simulationModel(model: ParticleEffectModel): ParticleEffectModel {
    return {
        version: model.version,
        emitters: model.emitters.map((e) => ({
            ...e,
            geometry: null,
            material: null,
        })),
        materials: {},
        textures: {},
        geometries: {},
    }
}

/**
 * One effect's connection to the worker.
 * @internal Used by ParticleEffect.
 */
export class RemoteEffect {
    private inFlight = false
    private pendingDt = 0
    private readonly returned: (RenderBuffers | null)[]
    private readonly shared: RenderBuffers[][] | null
    private _stepMs = 0
    private _frames = 0
    private closed = false
    private failure: Error | null = null

    constructor(
        private readonly host: ParticleSimulationWorker,
        readonly id: number,
        private readonly emitters: readonly RemoteEmitter[],
    ) {
        this.returned = emitters.map(() => null)
        const targets = emitters.map((e) => e.driver.target)
        this.shared = host.sharedMemory
            ? emitters.map((e, i) =>
                  [0, 1].map(() =>
                      allocateRenderBuffers(
                          targets[i],
                          e.driver.capacity,
                          (length) =>
                              new Float32Array(
                                  new SharedArrayBuffer(length * 4),
                              ),
                      ),
                  ),
              )
            : null
    }

    /** Sends the effect to the worker. */
    init(model: ParticleEffectModel): void {
        this.host.post({
            type: 'init',
            id: this.id,
            model: simulationModel(model),
            targets: this.emitters.map((e) => e.driver.target),
            capacities: this.emitters.map((e) => e.driver.capacity),
            shared: this.shared,
        })
    }

    /** Worker time spent on the most recent step, in milliseconds. */
    get stepMs(): number {
        return this._stepMs
    }

    /** Frames received from the worker so far. */
    get frames(): number {
        return this._frames
    }

    /** Set when the worker failed this effect; updates then throw it. */
    get error(): Error | null {
        return this.failure
    }

    /** @internal */
    fail(error: Error): void {
        this.failure = error
        this.closed = true
    }

    step(dT: number, matrixWorld: Matrix4): void {
        if (this.closed) return
        this.pendingDt += dT
        if (this.inFlight) return
        this.inFlight = true
        const returned = this.shared ? null : this.returned.slice()
        this.returned.fill(null)
        this.host.post(
            {
                type: 'step',
                id: this.id,
                dt: this.pendingDt,
                matrixWorld: matrixWorld.toArray(),
                returned,
            },
            returned ? transferablesOf(returned) : [],
        )
        this.pendingDt = 0
    }

    control(op: 'rewind' | 'stop' | 'reset', allowCompletion = true): void {
        if (this.closed) return
        this.host.post({ type: 'control', id: this.id, op, allowCompletion })
    }

    onFrame(message: Extract<FromWorkerMessage, { type: 'frame' }>): void {
        this.inFlight = false
        if (this.closed) return
        this._frames++
        this._stepMs = message.stepMs
        this.emitters.forEach(({ driver }, i) => {
            // -1: the emitter is disabled; keep showing what it last drew.
            if (message.counts[i] < 0) return
            const buffers = this.shared
                ? this.shared[i][message.slot]
                : message.buffers![i]!
            const previous = driver.applyFrame(
                message.counts[i],
                message.alphas[i],
                buffers,
            )
            // Transfer mode: hand the arrays we just replaced back to the
            // worker with the next step for reuse.
            if (!this.shared && previous) this.returned[i] = previous
        })
    }

    dispose(): void {
        if (this.closed) return
        this.closed = true
        this.host.detach(this.id)
    }
}
