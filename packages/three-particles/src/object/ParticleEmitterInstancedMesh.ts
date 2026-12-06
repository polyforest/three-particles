import { InstancedBufferAttribute, InstancedMesh, ShaderMaterial } from 'three'
import { ParticleEmitterObject } from './ParticleEmitterObject'
import { ParticleEmitterModel } from '../model'
import {
    firstMaterial,
    getParticleShaderSettings,
    ParticleShaderSettings,
    prepareParticleShaderMaterial,
    updateParticleShaderUniforms,
} from './particleShader'
import { EmitterDriver } from './EmitterDriver'
import type { RenderBuffers } from '../sim/renderTarget'

/**
 * ParticleEmitterInstancedMesh renders particles an instanced mesh
 * Supports transformations per instance.
 */
export class ParticleEmitterInstancedMesh
    extends InstancedMesh
    implements ParticleEmitterObject
{
    readonly isParticleEmitterObject = true as const
    /** Set when the material is a particle ShaderMaterial. */
    private readonly shader: ParticleShaderSettings | null
    /** @internal Applies the worker's frames to this object. */
    readonly driver: EmitterDriver

    /**
     * @param capacity Particles the object can draw at once (default
     * `model.count`; a sub-emitter template draws all of its instances in one
     * draw: count × subEmitterMaxInstances).
     */
    constructor(model: ParticleEmitterModel, capacity: number = model.count) {
        const count = capacity
        const shader = getParticleShaderSettings(firstMaterial(model.material))
        // Shader emitters add per-instance attributes to the geometry, so a
        // registry geometry shared across emitters must be cloned first;
        // standard materials keep sharing it as before.
        const geometry = shader
            ? (model.geometry?.clone() ?? undefined)
            : (model.geometry ?? undefined)
        super(geometry, model.material ?? undefined, count)
        this.shader = shader
        // Allocated up front (setColorAt would create it on the first live
        // particle) so the simulation can write colors directly.
        this.instanceColor = new InstancedBufferAttribute(
            new Float32Array(count * 3),
            3,
        )

        // Enable shadows by default so lit materials work in demos.
        this.castShadow = true
        this.receiveShadow = true

        // Optionally, set frustumCulled false since particles may be spread.
        this.frustumCulled = false

        if (shader) {
            prepareParticleShaderMaterial(
                firstMaterial(model.material) as ShaderMaterial,
                shader,
            )
            // The shader contract's per-particle data (see particleShader.ts).
            const attr = (itemSize: number) =>
                new InstancedBufferAttribute(
                    new Float32Array(count * itemSize),
                    itemSize,
                )
            this.geometry.setAttribute('particleColor', attr(4))
            this.geometry.setAttribute('particleAge', attr(1))
            this.geometry.setAttribute('particleLife', attr(1))
            this.geometry.setAttribute('particleSeed', attr(1))
            this.onBeforeRender = (renderer, _scene, _camera, _geometry, mat) =>
                updateParticleShaderUniforms(
                    mat,
                    renderer,
                    this.driver.shaderTime,
                    this.driver.alpha,
                )
        }

        const target = {
            kind: 'instanced',
            shader: shader !== null,
            shaderSize: shader?.size ?? 1,
        } as const
        this.driver = new EmitterDriver(
            model,
            target,
            {
                ...(this.geometry.attributes as Record<string, any>),
                instanceMatrix: this.instanceMatrix,
                instanceColor: this.instanceColor,
            },
            (n) => (this.count = n),
        )
    }

    update(dT: number): void {
        this.driver.update(dT)
    }

    /** @internal Applies a frame from the simulation worker. */
    applyFrame(
        count: number,
        alpha: number,
        buffers: RenderBuffers,
    ): RenderBuffers | null {
        return this.driver.applyFrame(count, alpha, buffers)
    }

    reset(): void {
        this.driver.reset()
    }
}
