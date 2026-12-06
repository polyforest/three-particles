/**
 * What an emitter renders into, independent of THREE objects. The worker
 * receives this instead of the material so it can fill the same buffers.
 */
export interface EmitterRenderTarget {
    /** Point sprites (`ParticleEmitterPoints`) or instances (`ParticleEmitterInstancedMesh`). */
    readonly kind: 'points' | 'instanced'
    /** The material is a particle ShaderMaterial (adds the contract attributes). */
    readonly shader: boolean
    /** The particle shader's `size` (points `particleSize = scale.x * size`). */
    readonly shaderSize: number
}

export interface RenderAttributeSpec {
    readonly name: string
    readonly itemSize: number
}

/**
 * A named set of render buffers, keyed by attribute name (`position`,
 * `instanceMatrix`, `particleAge`, ...) as listed by {@link attributeLayout}.
 */
export type RenderBuffers = Record<string, Float32Array>

const POINTS: readonly RenderAttributeSpec[] = [
    { name: 'position', itemSize: 3 },
    { name: 'color', itemSize: 4 },
    { name: 'rotation', itemSize: 1 },
]
const POINTS_SHADER: readonly RenderAttributeSpec[] = [
    ...POINTS,
    { name: 'particleColor', itemSize: 4 },
    { name: 'particleAge', itemSize: 1 },
    { name: 'particleLife', itemSize: 1 },
    { name: 'particleSeed', itemSize: 1 },
    { name: 'particleSize', itemSize: 1 },
    { name: 'particleRotation', itemSize: 1 },
]
const INSTANCED: readonly RenderAttributeSpec[] = [
    { name: 'instanceMatrix', itemSize: 16 },
    { name: 'instanceColor', itemSize: 3 },
]
const INSTANCED_SHADER: readonly RenderAttributeSpec[] = [
    ...INSTANCED,
    { name: 'particleColor', itemSize: 4 },
    { name: 'particleAge', itemSize: 1 },
    { name: 'particleLife', itemSize: 1 },
    { name: 'particleSeed', itemSize: 1 },
]

/**
 * The per-particle attributes an emitter writes each frame, in a fixed
 * order (the wasm kernel's output order).
 */
export function attributeLayout(
    target: EmitterRenderTarget,
): readonly RenderAttributeSpec[] {
    if (target.kind === 'points') return target.shader ? POINTS_SHADER : POINTS
    return target.shader ? INSTANCED_SHADER : INSTANCED
}

/** Allocates a zeroed buffer set for `capacity` particles. */
export function allocateRenderBuffers(
    target: EmitterRenderTarget,
    capacity: number,
    create: (length: number) => Float32Array = (length) =>
        new Float32Array(length),
): RenderBuffers {
    const out: RenderBuffers = {}
    for (const { name, itemSize } of attributeLayout(target))
        out[name] = create(capacity * itemSize)
    return out
}
