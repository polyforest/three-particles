import {
    BufferAttribute,
    BufferGeometry,
    Camera,
    DynamicDrawUsage,
    Group,
    Matrix4,
    NormalBlending,
    Object3D,
    Points,
    PointsMaterial,
} from 'three'
import { ParticleEmitterPoints } from './ParticleEmitterPoints'
import { isParticleEmitterObject } from './ParticleEmitterObject'

type Entry = { points: Points; depth: number; opacity: number }
type Layer = {
    mesh: Points<BufferGeometry, PointsMaterial>
    entries: Entry[]
    capacity: number
    used: number
}

function allocate(count: number) {
    const geometry = new BufferGeometry()
    for (const [name, width] of [
        ['position', 3],
        ['color', 4],
        ['rotation', 1],
    ] as const) {
        geometry.setAttribute(
            name,
            new BufferAttribute(
                new Float32Array(count * width),
                width,
            ).setUsage(DynamicDrawUsage),
        )
    }
    geometry.setDrawRange(0, 0)
    return geometry
}

/**
 * Render standard point emitters with one draw per material, order and layer mask.
 * Keep the source group separate from the displayed scene. Update its effects
 * normally, then call update(camera) before rendering this group. Materials and
 * worker buffers remain owned by the sources. Membership can change at any time.
 *
 * Use for effects with independent transparency layers. Instanced meshes, custom
 * shaders, indexed geometry and particle shadows need the normal render path.
 */
export class ParticlePointBatch extends Group {
    private readonly layersByKey = new Map<string, Layer>()
    private readonly ids = new WeakMap<PointsMaterial, number>()
    private nextId = 0
    private readonly inverse = new Matrix4()
    private readonly transform = new Matrix4()

    constructor(readonly source: Group) {
        super()
    }

    /**
     * Pack the latest live ranges. An optional per-emitter opacity multiplier
     * allows independently fading instances that share a material.
     */
    update(camera: Camera, opacity?: (points: Points) => number) {
        this.updateWorldMatrix(true, false)
        this.inverse.copy(this.matrixWorld).invert()
        camera.updateWorldMatrix(true, false)
        const view = camera.matrixWorldInverse.elements
        this.source.updateWorldMatrix(true, true)
        for (const layer of this.layersByKey.values()) layer.used = 0

        const include = (o: Object3D) => {
            if (!isParticleEmitterObject(o)) return
            if (
                !(o instanceof ParticleEmitterPoints) ||
                !(o.material instanceof PointsMaterial) ||
                o.geometry.index ||
                !o.geometry.hasAttribute('rotation') ||
                o.geometry.getAttribute('color').itemSize !== 4
            ) {
                throw new TypeError(
                    'ParticlePointBatch requires non-indexed PointsMaterial emitters',
                )
            }
            const count = o.geometry.drawRange.count
            // Until the first worker frame the default draw range is infinite.
            if (!Number.isFinite(count) || !count || !o.material.visible) return
            const alpha = opacity ? opacity(o) : 1
            if (!(alpha > 0)) return
            // Separate parses may reuse the same JSON uuid for different materials.
            let id = this.ids.get(o.material)
            if (id === undefined) this.ids.set(o.material, (id = this.nextId++))
            const key = id + '/' + o.renderOrder + '/' + o.layers.mask
            let layer = this.layersByKey.get(key)
            if (!layer) {
                const mesh = new Points(new BufferGeometry(), o.material)
                mesh.renderOrder = o.renderOrder
                mesh.layers.mask = o.layers.mask
                mesh.frustumCulled = false
                layer = { mesh, entries: [], capacity: 0, used: 0 }
                this.layersByKey.set(key, layer)
                this.add(mesh)
            }
            const m = o.matrixWorld.elements
            const depth = view[2] * m[12] + view[6] * m[13] + view[10] * m[14]
            const entry = (layer.entries[layer.used] ??= {
                points: o,
                depth,
                opacity: alpha,
            })
            entry.points = o
            entry.depth = depth
            entry.opacity = alpha
            layer.used++
        }
        // A hidden source root is useful for effects already attached to a scene.
        for (const child of this.source.children) child.traverseVisible(include)

        for (const [key, layer] of this.layersByKey) {
            const { mesh, entries, used } = layer
            entries.length = used
            if (!used) {
                this.release(layer)
                this.layersByKey.delete(key)
                continue
            }
            if (mesh.material.blending === NormalBlending) {
                entries.sort(
                    (a, b) => a.depth - b.depth || a.points.id - b.points.id,
                )
            }
            let required = 0
            for (const { points } of entries)
                required += points.geometry.drawRange.count
            if (required > layer.capacity) {
                layer.capacity = Math.max(
                    32,
                    2 ** Math.ceil(Math.log2(required)),
                )
                mesh.geometry.dispose()
                mesh.geometry = allocate(layer.capacity)
            }
            const geometry = mesh.geometry
            const positions = geometry.getAttribute(
                'position',
            ) as BufferAttribute
            const colors = geometry.getAttribute('color') as BufferAttribute
            const rotations = geometry.getAttribute(
                'rotation',
            ) as BufferAttribute
            let cursor = 0
            for (const entry of entries) {
                const { points } = entry
                const g = points.geometry
                const { start, count } = g.drawRange
                const m = this.transform.multiplyMatrices(
                    this.inverse,
                    points.matrixWorld,
                ).elements
                // The worker swaps arrays on completed frames. Never retain a view.
                const xyz = g.getAttribute('position').array
                const rgba = g.getAttribute('color').array
                const rotation = g.getAttribute('rotation').array
                for (let i = start; i < start + count; i++, cursor++) {
                    const x = xyz[3 * i],
                        y = xyz[3 * i + 1],
                        z = xyz[3 * i + 2]
                    positions.setXYZ(
                        cursor,
                        m[0] * x + m[4] * y + m[8] * z + m[12],
                        m[1] * x + m[5] * y + m[9] * z + m[13],
                        m[2] * x + m[6] * y + m[10] * z + m[14],
                    )
                    colors.setXYZW(
                        cursor,
                        rgba[4 * i],
                        rgba[4 * i + 1],
                        rgba[4 * i + 2],
                        rgba[4 * i + 3] * entry.opacity,
                    )
                    rotations.setX(cursor, rotation[i])
                }
            }
            geometry.setDrawRange(0, cursor)
            for (const attribute of [positions, colors, rotations]) {
                attribute.clearUpdateRanges()
                attribute.addUpdateRange(0, cursor * attribute.itemSize)
                attribute.needsUpdate = true
            }
        }
    }

    private release(layer: Layer) {
        layer.mesh.removeFromParent()
        layer.mesh.geometry.dispose()
        layer.mesh.dispose()
    }

    override dispose() {
        for (const layer of this.layersByKey.values()) this.release(layer)
        this.layersByKey.clear()
        super.dispose()
    }
}
