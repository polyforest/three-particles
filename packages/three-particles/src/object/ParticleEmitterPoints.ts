import {
    Float32BufferAttribute,
    Points,
    PointsMaterial,
    ShaderMaterial,
} from 'three'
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
 * ParticleEmitterPoints is a Points Object3D and renders ParticleEmitterState
 * as gl.POINTS.
 * This is the most basic Particle emitter object.
 */
export class ParticleEmitterPoints
    extends Points
    implements ParticleEmitterObject
{
    readonly isParticleEmitterObject = true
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
        // Registry-resolved geometries are shared by every emitter that
        // references the same id, but this constructor writes per-emitter
        // position/color/rotation buffers and a drawRange into `this.geometry`.
        // Clone the shared instance so two emitters on one geometry id stay
        // independent; with no geometry given, Points allocates one that is
        // already emitter-owned.
        super(model.geometry?.clone() ?? undefined, model.material ?? undefined)
        const n = capacity

        // Create a Float32BufferAttribute for position data:
        this.geometry.setAttribute(
            'position',
            new Float32BufferAttribute(new Float32Array(n * 3), 3),
        )

        this.geometry.setAttribute(
            'color',
            new Float32BufferAttribute(new Float32Array(n * 4), 4),
        )

        // Per-particle rotation (around Z axis, in radians).
        // This is used by a custom shader patch on PointsMaterial
        // to rotate the point sprite.
        this.geometry.setAttribute(
            'rotation',
            new Float32BufferAttribute(new Float32Array(n), 1),
        )

        this.configureMaterialForRotation()

        const material = firstMaterial(model.material)
        this.shader = getParticleShaderSettings(material)
        if (this.shader) {
            prepareParticleShaderMaterial(
                material as ShaderMaterial,
                this.shader,
            )
            // The shader contract's per-particle data (see particleShader.ts).
            // Standard PointsMaterial emitters don't pay for these buffers.
            const attr = (itemSize: number) =>
                new Float32BufferAttribute(
                    new Float32Array(n * itemSize),
                    itemSize,
                )
            this.geometry.setAttribute('particleColor', attr(4))
            this.geometry.setAttribute('particleAge', attr(1))
            this.geometry.setAttribute('particleLife', attr(1))
            this.geometry.setAttribute('particleSeed', attr(1))
            this.geometry.setAttribute('particleSize', attr(1))
            this.geometry.setAttribute('particleRotation', attr(1))
            this.onBeforeRender = (renderer, _scene, _camera, _geometry, mat) =>
                updateParticleShaderUniforms(
                    mat,
                    renderer,
                    this.driver.shaderTime,
                    this.driver.alpha,
                )
        }

        const target = {
            kind: 'points',
            shader: this.shader !== null,
            shaderSize: this.shader?.size ?? 1,
        } as const
        this.driver = new EmitterDriver(
            model,
            target,
            this.geometry.attributes as Record<string, any>,
            (count) => this.geometry.setDrawRange(0, count),
        )

        // Particles may spread beyond the geometry's bounding sphere, which this
        // emitter never updates; default culling would hide live particles when
        // the origin sits offscreen. Mirrors ParticleEmitterInstancedMesh.
        this.frustumCulled = false

        // // Set a default bounding sphere (optional):
        // this.geometry.boundingSphere = new Sphere(new Vector3(0, 0, 0), 10)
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

    /**
     * Configure the material so that point sprites rotate using the per-particle
     * `rotation` attribute (Z Euler).
     */
    private configureMaterialForRotation(): void {
        const materials = Array.isArray(this.material)
            ? this.material
            : [this.material]

        for (const mat of materials) {
            if (!(mat instanceof PointsMaterial)) continue

            mat.onBeforeCompile = (shader) => {
                // Vertex shader: declare attribute + varying and pass rotation through.
                shader.vertexShader =
                    'attribute float rotation;\n' +
                    'varying float vRotation;\n' +
                    shader.vertexShader.replace(
                        '#include <color_vertex>',
                        '#include <color_vertex>\n    vRotation = rotation;\n',
                    )

                // Fragment shader: declare varying and rotate gl_PointCoord
                // around the center before sampling textures.
                //
                // NOTE: three.js' default PointsMaterial fragment shader uses
                // `#include <map_particle_fragment>` instead of an explicit
                // `vec2 uv = gl_PointCoord;` line. Because `onBeforeCompile`
                // receives the shader source *before* includes are expanded,
                // we must replace that include block rather than looking for
                // the generated lines.
                shader.fragmentShader =
                    'varying float vRotation;\n' +
                    shader.fragmentShader.replace(
                        '#include <map_particle_fragment>',
                        [
                            '#ifdef USE_MAP',
                            '    vec2 uv = gl_PointCoord;',
                            '    uv -= 0.5;',
                            '    float s = sin(vRotation);',
                            '    float c = cos(vRotation);',
                            '    mat2 rot = mat2(c, -s, s, c);',
                            '    uv = rot * uv;',
                            '    uv += 0.5;',
                            '    vec4 mapTexel = texture2D(map, uv);',
                            '    diffuseColor *= mapTexel;',
                            '#endif',
                        ].join('\n'),
                    )
            }
        }
    }

    reset(): void {
        this.driver.reset()
    }

    /** Releases this emitter's GPU buffers (its geometry is its own clone). */
    dispose(): void {
        this.geometry.dispose()
    }
}
