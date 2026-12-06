import { ParticleEmitterPoints } from './ParticleEmitterPoints'
import { ParticleEmitterInstancedMesh } from './ParticleEmitterInstancedMesh'
import { Group, PointsMaterial } from 'three'
import { firstMaterial, getParticleShaderSettings } from './particleShader'
import {
    isParticleEmitterObject,
    ParticleEmitterObject,
} from './ParticleEmitterObject'
import { ParticleEffectModel, ParticleEmitterModel } from '../model'
import { emitterLayout } from '../sim/emitterPlan'
import {
    ParticleSimulationWorker,
    RemoteEffect,
} from '../sim/worker/ParticleSimulationWorker'

export interface ParticleEffectOptions {
    /**
     * The worker that simulates this effect. Defaults to
     * {@link ParticleSimulationWorker.shared}. Pass your own to control how
     * the worker script is loaded, or to spread effects over several workers.
     */
    worker?: ParticleSimulationWorker
}

export interface ParticleSimulationStats {
    /** The worker's time for the effect's most recent step, in ms. */
    readonly stepMs: number
    /**
     * Frames received from the worker so far. The worker simulates at its
     * own pace (one step in flight), so this can grow more slowly than the
     * number of rendered frames.
     */
    readonly frames: number
    /** True when frames are shared through SharedArrayBuffer. */
    readonly sharedMemory: boolean
}

/**
 * A Particle effect. This is a group of particle emitters with properties
 * and methods to update all emitters.
 *
 * The particles are simulated in a Web Worker by a WebAssembly kernel; the
 * effect's emitter objects receive each frame. `update()` never waits for
 * the worker, so what is drawn trails the simulation by one update.
 */
export class ParticleEffect extends Group {
    /**
     * Set to true after changing the model (adding or removing emitters, or
     * editing them: the worker simulates a copy). Next update the emitters
     * are rebuilt from the model.
     */
    public emittersNeedUpdate: boolean = true

    private remote: RemoteEffect | null = null

    /**
     * Constructs a new ParticleEffect from the given data.
     */
    constructor(
        readonly model: ParticleEffectModel,
        readonly options: ParticleEffectOptions = {},
    ) {
        super()
    }

    /** Timing of the effect's simulation in the worker. */
    get simulationStats(): ParticleSimulationStats {
        const remote = this.connect()
        return {
            stepMs: remote.stepMs,
            frames: remote.frames,
            sharedMemory: this.worker.sharedMemory,
        }
    }

    private get worker(): ParticleSimulationWorker {
        return this.options.worker ?? ParticleSimulationWorker.shared
    }

    /** The effect's worker connection, (re)building the emitters if needed. */
    private connect(): RemoteEffect {
        if (this.emittersNeedUpdate || !this.remote) this.refreshEmitters()
        const remote = this.remote!
        if (remote.error) throw remote.error
        return remote
    }

    private forEachEmitter(cb: (emitter: ParticleEmitterObject) => void) {
        for (const child of this.children) {
            if (isParticleEmitterObject(child)) {
                cb(child)
            }
        }
    }

    private refreshEmitters() {
        this.disposeEmitters()
        const objects = emitterLayout(this.model).map(({ model, capacity }) => {
            const instance = createEmitterObject(model, capacity)
            this.add(instance)
            return instance
        })
        // Throws when no worker can run (the emitters are rebuilt on the
        // next call).
        this.remote = this.worker.attach(this.model, objects)
        this.emittersNeedUpdate = false
    }

    private disposeEmitters() {
        this.remote?.dispose()
        this.remote = null
        for (const child of [...this.children]) {
            if (isParticleEmitterObject(child)) child.dispose()
        }
        this.clear()
    }

    /**
     * Releases the emitters' buffers and detaches the effect from its
     * worker. The effect can be updated again afterwards; emitters are
     * rebuilt on demand.
     */
    dispose(): void {
        this.disposeEmitters()
        this.emittersNeedUpdate = true
    }

    /**
     * Progresses all emitters: posts a step to the worker (or, while one is
     * still running, adds `dT` to the next) and returns without waiting.
     * Throws if the simulation worker could not be started or failed.
     */
    update(dT: number): void {
        const remote = this.connect()
        this.forEachEmitter((instance) => {
            instance.update(dT)
        })
        remote.step(dT, this.matrixWorld)
    }

    /**
     * Rewinds all emitters.
     */
    rewind(): void {
        this.connect().control('rewind')
    }

    /**
     * Stops all emitters
     */
    stop(allowCompletion: boolean): void {
        this.connect().control('stop', allowCompletion)
    }

    /**
     * Resets all emitters.
     */
    reset(): void {
        const remote = this.connect()
        this.forEachEmitter((instance) => instance.reset())
        remote.control('reset')
    }

    clone(): this {
        return new ParticleEffect(this.model, this.options) as this
    }
}

function createEmitterObject(
    emitter: ParticleEmitterModel,
    capacity: number,
): (ParticleEmitterPoints | ParticleEmitterInstancedMesh) &
    ParticleEmitterObject {
    const mat = firstMaterial(emitter.material)
    // Particle shaders pick their renderer explicitly; standard
    // materials render as points only for PointsMaterial.
    const shader = getParticleShaderSettings(mat)
    const usePoints = shader
        ? shader.render === 'points'
        : mat instanceof PointsMaterial
    return usePoints
        ? new ParticleEmitterPoints(emitter, capacity)
        : new ParticleEmitterInstancedMesh(emitter, capacity)
}
