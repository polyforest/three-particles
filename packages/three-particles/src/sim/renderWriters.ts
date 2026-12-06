import { Matrix4, Quaternion, Vector3 } from 'three'
import type { ParticleEmitterState } from '../state'
import type { EmitterRenderTarget, RenderBuffers } from './renderTarget'

/**
 * Writes the active particles of `states` into points buffers (packed from
 * index 0) and returns how many were written. Shared by
 * `ParticleEmitterPoints` and the simulation worker.
 */
export function writePointsBuffers(
    states: readonly ParticleEmitterState[],
    out: RenderBuffers,
    target: EmitterRenderTarget,
): number {
    const posArr = out.position
    const colorArr = out.color
    const rotationArr = out.rotation
    const shader = target.shader
    const capacity = posArr.length / 3
    let i = 0
    outer: for (const state of states) {
        const offset = state.offset
        const mul = state.tintMultiplier
        for (const particle of state.particles) {
            if (!particle.active) continue
            if (i >= capacity) break outer
            const position = particle.position
            const j = i * 3
            posArr[j] = position.x + offset.x
            posArr[j + 1] = position.y + offset.y
            posArr[j + 2] = position.z + offset.z

            const tint = particle.tint
            const k = i * 4
            colorArr[k] = mul ? tint.r * mul.r : tint.r
            colorArr[k + 1] = mul ? tint.g * mul.g : tint.g
            colorArr[k + 2] = mul ? tint.b * mul.b : tint.b
            colorArr[k + 3] = mul ? tint.a * mul.a : tint.a

            // Use the particle's Z Euler rotation to rotate the point sprite.
            // rotationFinal includes orientation when enabled on the emitter.
            rotationArr[i] = particle.rotationFinal.z
            if (shader) {
                // Same (possibly inherited-multiplied) tint as `color`.
                const color = out.particleColor
                color[k] = colorArr[k]
                color[k + 1] = colorArr[k + 1]
                color[k + 2] = colorArr[k + 2]
                color[k + 3] = colorArr[k + 3]
                const expectancy = particle.lifeExpectancy
                out.particleAge[i] =
                    expectancy > 0 ? Math.min(particle.life / expectancy, 1) : 0
                out.particleLife[i] = particle.life
                out.particleSeed[i] = particle.seed
                out.particleSize[i] = particle.scale.x * target.shaderSize
                out.particleRotation[i] = particle.rotationFinal.z
            }
            i++
        }
    }
    return i
}

const tmpPosition = new Vector3()
const tmpQuaternion = new Quaternion()
const tmpMatrix = new Matrix4()

/**
 * Writes the active particles of `states` into instanced-mesh buffers
 * (`instanceMatrix`, `instanceColor`, plus the shader contract attributes)
 * and returns how many were written. The matrix is what `Object3D` composes
 * from position, the `rotationFinal` Euler and scale.
 */
export function writeInstancedBuffers(
    states: readonly ParticleEmitterState[],
    out: RenderBuffers,
    target: EmitterRenderTarget,
): number {
    const matrices = out.instanceMatrix
    const colors = out.instanceColor
    const shader = target.shader
    const capacity = matrices.length / 16
    let index = 0
    outer: for (const state of states) {
        const offset = state.offset
        const mul = state.tintMultiplier
        for (const p of state.particles) {
            if (!p.active) continue
            if (index >= capacity) break outer

            tmpPosition.copy(p.position).add(offset)
            tmpQuaternion.setFromEuler(p.rotationFinal, false)
            tmpMatrix.compose(tmpPosition, tmpQuaternion, p.scale)
            tmpMatrix.toArray(matrices, index * 16)

            // Instance color (RGB). Alpha is not supported per-instance on
            // standard materials.
            const t = p.tint
            const c = index * 3
            colors[c] = mul ? t.r * mul.r : t.r
            colors[c + 1] = mul ? t.g * mul.g : t.g
            colors[c + 2] = mul ? t.b * mul.b : t.b

            if (shader) {
                const color = out.particleColor
                const k = index * 4
                color[k] = mul ? t.r * mul.r : t.r
                color[k + 1] = mul ? t.g * mul.g : t.g
                color[k + 2] = mul ? t.b * mul.b : t.b
                color[k + 3] = mul ? t.a * mul.a : t.a
                const expectancy = p.lifeExpectancy
                out.particleAge[index] =
                    expectancy > 0 ? Math.min(p.life / expectancy, 1) : 0
                out.particleLife[index] = p.life
                out.particleSeed[index] = p.seed
            }
            index++
        }
    }
    return index
}
