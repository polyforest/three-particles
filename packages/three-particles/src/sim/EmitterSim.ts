import type { ParticleEmitterModel } from '../model'
import { ParticleEmitterState, type SubEmitterSink } from '../state'
import type { SubEmitterPool } from '../object/SubEmitterSystem'
import type { EmitterRenderTarget, RenderBuffers } from './renderTarget'
import { writeInstancedBuffers, writePointsBuffers } from './renderWriters'

/** One emitter's simulation inside the worker. */
export interface EmitterSim {
    readonly model: ParticleEmitterModel
    /** Emitter progress for the particle shader's emitter-alpha uniform. */
    readonly alpha: number
    /**
     * Advances by `dT` seconds and writes the live particles into `out`
     * (packed from index 0). Returns the number written, or -1 when the
     * emitter is disabled and the buffers were left untouched.
     */
    step(dT: number, out: RenderBuffers): number
    rewind(): void
    stop(allowCompletion: boolean): void
    reset(): void
    /** Routes sub-emitter triggers (root emitters with sub-emitters only). */
    setSubEmitterSink(sink: SubEmitterSink | null): void
    dispose(): void
}

/**
 * The JavaScript emitter simulation (`ParticleEmitterState`, or a
 * sub-emitter pool). The worker uses it for emitters that have sub-emitters
 * and for their templates: triggers call back into the effect's
 * sub-emitter system per particle, which the wasm kernel doesn't do.
 */
export class JsEmitterSim implements EmitterSim {
    /** The emitter's own state; null when simulating a sub-emitter pool. */
    readonly state: ParticleEmitterState | null
    private readonly single: readonly ParticleEmitterState[]

    constructor(
        model: ParticleEmitterModel,
        private readonly target: EmitterRenderTarget,
        private readonly pool: SubEmitterPool | null = null,
    ) {
        this.state = pool ? null : new ParticleEmitterState(model)
        this.single = this.state ? [this.state] : []
    }

    get model(): ParticleEmitterModel {
        return this.pool ? this.pool.template : this.state!.model
    }

    get alpha(): number {
        return this.state?.alpha ?? this.pool!.alpha
    }

    step(dT: number, out: RenderBuffers): number {
        if (this.pool) this.pool.update(dT)
        else this.state!.update(dT)
        if (!this.model.enabled) return -1
        const states = this.pool ? this.pool.activeStates : this.single
        return this.target.kind === 'points'
            ? writePointsBuffers(states, out, this.target)
            : writeInstancedBuffers(states, out, this.target)
    }

    rewind(): void {
        // Pool instances are spawned by their parents, not rewound.
        this.state?.rewind()
    }

    stop(allowCompletion: boolean): void {
        if (this.state) this.state.stop(allowCompletion)
        else if (!allowCompletion) this.pool!.reset()
    }

    reset(): void {
        if (this.state) this.state.reset()
        else this.pool!.reset()
    }

    setSubEmitterSink(sink: SubEmitterSink | null): void {
        if (this.state && this.state.model.subEmitters.length > 0)
            this.state.subEmitterSink = sink
    }

    dispose(): void {}
}
