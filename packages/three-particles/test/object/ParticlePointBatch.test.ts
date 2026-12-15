import {
    Group,
    PerspectiveCamera,
    Points,
    PointsMaterial,
    ShaderMaterial,
} from 'three'
import { parseEmitter } from '../../src/model/ParticleEmitterModel'
import { ParticleEmitterPoints } from '../../src/object/ParticleEmitterPoints'
import { ParticlePointBatch } from '../../src/object/ParticlePointBatch'
import { effectModel, workerEffect } from '../helpers/workerEffect'

const camera = new PerspectiveCamera()
function model(points: PointsMaterial, uuid = 'spark') {
    return parseEmitter({
        emitterJson: {
            uuid,
            name: uuid,
            count: 2,
            material: 'points',
            duration: { duration: { min: 1 } },
            emissionRate: { property: 'emissionRate', low: { min: 10 } },
            particleLifeExpectancy: {
                property: 'particleLifeExpectancy',
                low: { min: 1 },
            },
        },
        materials: { points },
    })
}
function emitter(material: PointsMaterial, z: number) {
    const p = new ParticleEmitterPoints(model(material))
    p.position.z = z
    p.applyFrame(1, 0.5, {
        position: Float32Array.of(1, 2, 3, 0, 0, 0),
        color: Float32Array.of(1, 0.5, 0, 0.8, 0, 0, 0, 0),
        rotation: Float32Array.of(0.3, 0),
    })
    return p
}
it('packs worker frames by material, order and layer, keeping hidden and retired effects out', () => {
    const source = new Group()
    const shared = new PointsMaterial()
    const other = new PointsMaterial()
    Object.defineProperty(other, 'uuid', { value: shared.uuid })
    const { effect } = workerEffect(
        effectModel(model(shared), model(shared, 'ash')),
    )
    const batch = new ParticlePointBatch(source)
    source.add(effect)
    effect.update(0.5)
    batch.update(camera)
    expect(batch.children).toHaveLength(1)
    expect((batch.children[0] as Points).geometry.drawRange.count).toBe(4)
    source.add(emitter(other, 0))
    effect.children[0].renderOrder = 1
    const layer = emitter(shared, 0)
    layer.layers.set(3)
    source.add(layer)
    batch.update(camera)
    expect(batch.children).toHaveLength(4)
    effect.visible = false
    batch.update(camera)
    expect(batch.children).toHaveLength(2)
    source.clear()
    batch.update(camera)
    expect(batch.children).toHaveLength(0)
    batch.dispose()
    effect.dispose()
})
it('tracks transforms, emitter depth, alpha and swapped buffers without mutating source data', () => {
    const source = new Group()
    const shared = new PointsMaterial()
    const near = emitter(shared, -4)
    const far = emitter(shared, -10)
    source.add(near, far)
    source.position.x = 4
    const batch = new ParticlePointBatch(source)
    batch.position.x = 3
    const eye = new PerspectiveCamera()
    batch.update(eye, (p) => (p === far ? 0.5 : 1))
    const draw = batch.children[0] as Points
    const pos = draw.geometry.getAttribute('position')
    expect(pos.getX(0)).toBe(2)
    expect(pos.getZ(0)).toBe(-7)
    expect(draw.geometry.getAttribute('color').getW(0)).toBeCloseTo(0.4)
    expect(far.geometry.getAttribute('color').getW(0)).toBeCloseTo(0.8)
    expect(draw.geometry.getAttribute('rotation').getX(0)).toBeCloseTo(0.3)
    eye.rotateY(Math.PI)
    batch.update(eye)
    expect(pos.getZ(0)).toBe(-1)
    far.applyFrame(1, 0.4, {
        position: Float32Array.of(12, 3, 4),
        color: Float32Array.of(1, 1, 1, 1),
        rotation: Float32Array.of(0),
    })
    batch.update(eye, (p) => (p === near ? 0 : 1))
    expect(draw.geometry.drawRange.count).toBe(1)
    expect(pos.getX(0)).toBe(13)
    const dispose = jest.spyOn(shared, 'dispose')
    batch.dispose()
    expect(batch.children).toHaveLength(0)
    expect(dispose).not.toHaveBeenCalled()
})
it('ignores empty ranges and rejects unsupported renderers', () => {
    const source = new Group()
    const p = emitter(new PointsMaterial(), 0)
    p.geometry.setDrawRange(0, 0)
    source.add(p)
    const batch = new ParticlePointBatch(source)
    batch.update(camera)
    expect(batch.children).toHaveLength(0)
    p.material = new ShaderMaterial()
    expect(() => batch.update(camera)).toThrow('PointsMaterial')
})
