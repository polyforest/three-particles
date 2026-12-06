import { Object3D } from 'three'
import type { SubEmitterSystem } from '../../object/SubEmitterSystem'
import { getSimCore } from '../../wasm/simCore'
import { type EmitterSim, JsEmitterSim } from '../EmitterSim'
import { planEmitters } from '../emitterPlan'
import {
    allocateRenderBuffers,
    attributeLayout,
    type EmitterRenderTarget,
    type RenderBuffers,
} from '../renderTarget'
import { isWasmCompatible, WasmEmitterSim } from '../WasmEmitterSim'
import {
    type FromWorkerMessage,
    type ToWorkerMessage,
    transferablesOf,
} from './protocol'

/** @internal Exposed for tests (in-process hosts). */
export interface HostedEffect {
    readonly sims: EmitterSim[]
    readonly targets: EmitterRenderTarget[]
    readonly capacities: number[]
    readonly system: SubEmitterSystem | null
    /** Stands in for the effect's world transform. */
    readonly object: Object3D
    readonly shared: RenderBuffers[][] | null
    /** Transfer mode: free buffer sets per emitter. */
    readonly free: RenderBuffers[][]
    frame: number
}

export type PostMessage = (
    message: FromWorkerMessage,
    transfer: Transferable[],
) => void

/**
 * The simulation worker's logic, independent of the worker global so it can
 * be tested directly. Simulates each `init`ed effect and answers every
 * `step` with a frame of render buffers.
 *
 * Emitters run on the WebAssembly kernel. Emitters with sub-emitters (and
 * the templates they spawn) run on the JS emitter simulation, still inside
 * the worker: their triggers need per-particle callbacks into the effect's
 * sub-emitter system.
 */
export class SimulationHost {
    /** @internal Hosted effects by id (read by tests). */
    readonly effects = new Map<number, HostedEffect>()

    constructor(private readonly post: PostMessage) {}

    handle(message: ToWorkerMessage): void {
        try {
            switch (message.type) {
                case 'init':
                    this.init(message)
                    break
                case 'step':
                    this.step(message)
                    break
                case 'control':
                    this.control(message)
                    break
                case 'dispose':
                    this.dispose(message.id)
                    break
            }
        } catch (error) {
            this.post(
                {
                    type: 'error',
                    id: 'id' in message ? message.id : null,
                    message:
                        error instanceof Error ? error.message : String(error),
                },
                [],
            )
        }
    }

    private init(message: Extract<ToWorkerMessage, { type: 'init' }>): void {
        this.dispose(message.id)
        const object = new Object3D()
        object.matrixAutoUpdate = false
        const { system, emitters } = planEmitters(message.model, object)
        if (emitters.length !== message.targets.length)
            throw new Error(
                `Emitter plan mismatch: worker has ${emitters.length}, main thread ${message.targets.length}.`,
            )
        const core = getSimCore()
        const sims = emitters.map(({ model, pool }, i): EmitterSim => {
            const target = message.targets[i]
            if (isWasmCompatible(model, pool !== null))
                return new WasmEmitterSim(model, target, core)
            const sim = new JsEmitterSim(model, target, pool)
            sim.setSubEmitterSink(system)
            return sim
        })
        this.effects.set(message.id, {
            sims,
            targets: message.targets,
            capacities: message.capacities,
            system,
            object,
            shared: message.shared,
            free: sims.map(() => []),
            frame: 0,
        })
    }

    private step(message: Extract<ToWorkerMessage, { type: 'step' }>): void {
        const effect = this.effects.get(message.id)
        if (!effect) return
        effect.object.matrixWorld.fromArray(message.matrixWorld)
        if (message.returned) {
            message.returned.forEach((set, i) => {
                if (set && this.fits(effect, i, set)) effect.free[i].push(set)
            })
        }

        const slot = effect.frame++ % 2
        const counts: number[] = []
        const alphas: number[] = []
        const buffers: (RenderBuffers | null)[] = []
        const t0 = performance.now()
        effect.sims.forEach((sim, i) => {
            const out = effect.shared
                ? effect.shared[i][slot]
                : (effect.free[i].pop() ??
                  allocateRenderBuffers(
                      effect.targets[i],
                      effect.capacities[i],
                  ))
            const count = sim.step(message.dt, out)
            counts.push(count)
            alphas.push(sim.alpha)
            if (effect.shared) return
            if (count < 0) {
                effect.free[i].push(out)
                buffers.push(null)
            } else buffers.push(out)
        })
        const stepMs = performance.now() - t0

        this.post(
            {
                type: 'frame',
                id: message.id,
                counts,
                alphas,
                buffers: effect.shared ? null : buffers,
                slot,
                stepMs,
            },
            effect.shared ? [] : transferablesOf(buffers),
        )
    }

    /** A returned set is reusable if it still matches the emitter's layout. */
    private fits(effect: HostedEffect, i: number, set: RenderBuffers): boolean {
        if (i >= effect.targets.length) return false
        return attributeLayout(effect.targets[i]).every(
            ({ name, itemSize }) =>
                (set[name] as Float32Array | undefined)?.length ===
                effect.capacities[i] * itemSize,
        )
    }

    private control(
        message: Extract<ToWorkerMessage, { type: 'control' }>,
    ): void {
        const effect = this.effects.get(message.id)
        if (!effect) return
        for (const sim of effect.sims) {
            if (message.op === 'rewind') sim.rewind()
            else if (message.op === 'stop') sim.stop(message.allowCompletion)
            else sim.reset()
        }
    }

    private dispose(id: number): void {
        const effect = this.effects.get(id)
        if (!effect) return
        for (const sim of effect.sims) sim.dispose()
        effect.system?.dispose()
        this.effects.delete(id)
    }
}
