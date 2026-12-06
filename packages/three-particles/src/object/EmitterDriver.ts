import type { BufferAttribute } from 'three'
import type { ParticleEmitterModel } from '../model'
import {
    attributeLayout,
    type EmitterRenderTarget,
    type RenderBuffers,
} from '../sim/renderTarget'

/**
 * The receiving end of an emitter object (shared by `ParticleEmitterPoints`
 * and `ParticleEmitterInstancedMesh`): applies the frames the simulation
 * worker produces to the object's attributes, and keeps the shader clock.
 */
export class EmitterDriver {
    shaderTime = 0
    private _alpha = 0
    /** The attribute arrays, keyed by attribute name. */
    readonly buffers: RenderBuffers = {}

    constructor(
        readonly model: ParticleEmitterModel,
        readonly target: EmitterRenderTarget,
        private readonly attributes: Record<string, BufferAttribute>,
        private readonly setDrawCount: (count: number) => void,
    ) {
        for (const { name } of attributeLayout(target))
            this.buffers[name] = attributes[name].array as Float32Array
    }

    /** Emitter progress for the particle shader uniform (last frame). */
    get alpha(): number {
        return this._alpha
    }

    /** Particles this object can draw at once. */
    get capacity(): number {
        const first = attributeLayout(this.target)[0]
        return this.buffers[first.name].length / first.itemSize
    }

    /** Advances the shader clock; particles arrive through applyFrame. */
    update(dT: number): void {
        if (this.target.shader && this.model.enabled) this.shaderTime += dT
    }

    /**
     * Applies a worker frame. `buffers` replace the attribute arrays
     * (transferred or shared memory); the previous arrays are returned so
     * they can be handed back to the worker for reuse. A count of -1 (the
     * emitter is disabled) leaves everything as it was.
     */
    applyFrame(
        count: number,
        alpha: number,
        buffers: RenderBuffers,
    ): RenderBuffers | null {
        if (count < 0) return null
        this._alpha = alpha
        const previous: RenderBuffers = {}
        for (const { name } of attributeLayout(this.target)) {
            const next = buffers[name]
            previous[name] = this.buffers[name]
            this.buffers[name] = next
            this.attributes[name].array = next
            this.attributes[name].needsUpdate = true
        }
        this.setDrawCount(count)
        return previous
    }

    reset(): void {
        this.shaderTime = 0
    }
}
