import clamp from 'lodash/clamp'
import { Vector3 } from 'three'
import {
    isSpawnTimeline,
    type ParticleEmitterModel,
    randomFromZone,
    type TimelineModel,
    valueFromRange,
} from '../model'
import { getParticlePropertyUpdater, PropertyValue } from '../state'
import { allocateParticleSlots, hashToUnit } from '../state/particleSeed'
import { getTimelineValue, getTimelineValues } from '../util/interpolation'
import {
    F,
    FLAG_INSTANCED,
    FLAG_POINTS,
    FLAG_ROTATE_TO_ORIENTATION,
    FLAG_SHADER,
    KIND_ADD,
    KIND_SET,
    KIND_SPAWN,
    OP_ADDITIVE,
    OP_COLOR,
    OP_FLOAT,
    PROPERTY_TARGETS,
    TARGET_NONE,
    TARGET_SCALE,
} from '../wasm/layout'
import type { SimCore } from '../wasm/simCore'
import type { EmitterSim } from './EmitterSim'
import {
    attributeLayout,
    type EmitterRenderTarget,
    type RenderBuffers,
} from './renderTarget'

// ---------------------------------------------------------------------------
// Program compilation

interface TimelineRef {
    readonly timeline: TimelineModel
    /** Offset (in f32) of the keyframes in the timeline blob. */
    readonly offset: number
    readonly length: number
    readonly spawnOnly: boolean
}

interface FloatSpec extends TimelineRef {
    readonly kind: 'float'
    readonly target: number
    readonly slot: number
}

interface AdditiveEntry extends TimelineRef {
    readonly slot: number
    readonly isAdd: boolean
}

interface AdditiveSpec {
    readonly kind: 'additive'
    readonly target: number
    readonly entries: readonly AdditiveEntry[]
    readonly spawnOnly: boolean
    readonly hasSpawnOnlyEntries: boolean
}

interface ColorSpec extends TimelineRef {
    readonly kind: 'color'
}

type PropertySpec = FloatSpec | AdditiveSpec | ColorSpec

/** An emitter's property timelines, compiled for the kernel. */
export interface CompiledEmitter {
    /** Property states in `ParticleState` order (spawn draws follow it). */
    readonly specs: readonly PropertySpec[]
    /** `PropertyValue`s per particle: each owns a `[low, diff, current]` slot. */
    readonly slots: number
    /** The kernel's per-frame op stream. */
    readonly program: Int32Array
    /** Every timeline's keyframes, concatenated. */
    readonly timelines: Float32Array
}

function targetOf(property: string): number {
    // Same lookup (and unknown-property warning) as the JS path.
    getParticlePropertyUpdater(property)
    return Object.prototype.hasOwnProperty.call(PROPERTY_TARGETS, property)
        ? PROPERTY_TARGETS[property]
        : TARGET_NONE
}

/**
 * Compiles an emitter's property timelines into the kernel program. The
 * state list mirrors `createPropertyStates` in ParticleState.ts exactly:
 * one state per SET timeline in author order, and one additive state per
 * property with `mode: "add"` timelines, placed at its first occurrence.
 */
export function compileEmitter(model: ParticleEmitterModel): CompiledEmitter {
    const timelines = model.propertyTimelines
    const blob: number[] = []
    const ref = (timeline: TimelineModel): TimelineRef => {
        const offset = blob.length
        for (const v of timeline.timeline) blob.push(v)
        return {
            timeline,
            offset,
            length: timeline.timeline.length,
            spawnOnly: isSpawnTimeline(timeline),
        }
    }

    const additive = new Set(
        timelines.filter((t) => t.mode === 'add').map((t) => t.property),
    )
    const started = new Set<string>()
    const specs: PropertySpec[] = []
    let slots = 0
    for (const timeline of timelines) {
        if (additive.has(timeline.property)) {
            if (started.has(timeline.property)) continue
            started.add(timeline.property)
            const entries = timelines
                .filter((t) => t.property === timeline.property)
                .map((t) => ({
                    ...ref(t),
                    slot: slots++,
                    isAdd: t.mode === 'add',
                }))
            specs.push({
                kind: 'additive',
                target: targetOf(timeline.property),
                entries,
                spawnOnly: entries.every((e) => e.spawnOnly),
                hasSpawnOnlyEntries: entries.some((e) => e.spawnOnly),
            })
        } else if (timeline.property === 'color') {
            specs.push({ kind: 'color', ...ref(timeline) })
        } else {
            specs.push({
                kind: 'float',
                ...ref(timeline),
                target: targetOf(timeline.property),
                slot: slots++,
            })
        }
    }

    const program: number[] = []
    for (const spec of specs) {
        // Spawn-only states were applied at spawn; the per-frame pass skips
        // them, and empty float/color timelines never write.
        if (spec.spawnOnly) continue
        if (spec.kind === 'float') {
            if (spec.length === 0) continue
            program.push(
                OP_FLOAT,
                spec.target,
                spec.offset,
                spec.length,
                spec.timeline.useEmitterDuration ? 1 : 0,
                spec.slot,
            )
        } else if (spec.kind === 'color') {
            if (spec.length === 0) continue
            program.push(
                OP_COLOR,
                spec.offset,
                spec.length,
                spec.timeline.useEmitterDuration ? 1 : 0,
            )
        } else {
            // Empty entries contribute nothing (and never win the base).
            const entries = spec.entries.filter((e) => e.length > 0)
            program.push(OP_ADDITIVE, spec.target, entries.length)
            for (const e of entries) {
                program.push(
                    e.offset,
                    e.length,
                    e.timeline.useEmitterDuration ? 1 : 0,
                    e.slot,
                    e.spawnOnly ? KIND_SPAWN : e.isAdd ? KIND_ADD : KIND_SET,
                )
            }
        }
    }

    return {
        specs,
        slots,
        program: Int32Array.from(program),
        timelines: Float32Array.from(blob),
    }
}

/**
 * True when the WebAssembly simulation can run this emitter. Sub-emitter
 * parents and templates (pools) stay on the JS simulation: their triggers
 * need per-particle callbacks into the effect.
 */
export function isWasmCompatible(
    model: ParticleEmitterModel,
    isTemplate: boolean,
): boolean {
    return !isTemplate && model.subEmitters.length === 0
}

// ---------------------------------------------------------------------------
// Simulation

const tmpPosition = new Vector3()
const tmpColor = new Float32Array(3)

/**
 * Simulates one emitter with the WebAssembly kernel. Particles live as
 * structure-of-arrays records in wasm memory. Emission and spawning run here
 * in JS — mirroring `ParticleEmitterState` and `ParticleState.reset()`
 * statement for statement, so `Math.random` is consumed in the same order —
 * and the per-particle update plus render-buffer writes run in the kernel.
 */
export class WasmEmitterSim implements EmitterSim {
    private readonly compiled: CompiledEmitter
    private readonly count: number
    private readonly stride: number
    private readonly slotBase: number
    private readonly spawns: Uint32Array
    private readonly flags: number
    private readonly outputs: readonly {
        name: string
        itemSize: number
        ptr: number
    }[]
    private readonly allocations: [ptr: number, bytes: number][] = []
    private readonly recordsPtr: number
    private readonly alivePtr: number
    private readonly firstFreePtr: number
    private readonly programPtr: number
    private readonly timelinesPtr: number
    private readonly outputsPtr: number
    /** Every slot below this index is active (the kernel's hint). */
    private firstFree = 0
    private disposed = false

    // Emitter clock: the same fields as ParticleEmitterState.
    private _activeCount = 0
    private delayBefore = 0
    private delayAfter = 0
    private time = 0
    private duration = 0
    private durationInv = 0
    private endTime = 0
    private _isComplete = false
    private loops = false
    private accumulator = 0
    private _alpha = 0
    private readonly emissionRateValue: PropertyValue
    private readonly particleLifeExpectancyValue: PropertyValue

    constructor(
        readonly model: ParticleEmitterModel,
        private readonly target: EmitterRenderTarget,
        private readonly core: SimCore,
    ) {
        const compiled = (this.compiled = compileEmitter(model))
        const count = (this.count = model.count)
        this.stride = F.PARAMS + 3 * compiled.slots
        this.slotBase = allocateParticleSlots(count)
        this.spawns = new Uint32Array(count)

        // The JS path builds `count` ParticleStates up front, and each
        // PropertyValue draws its low/high once on construction. Make the
        // same draws so both paths see the same random sequence afterwards.
        for (let i = 0; i < count; i++) {
            for (const spec of compiled.specs) {
                if (spec.kind === 'float') drawRange(spec.timeline)
                else if (spec.kind === 'additive')
                    for (const e of spec.entries) drawRange(e.timeline)
            }
        }
        this.emissionRateValue = new PropertyValue(model.emissionRate)
        this.particleLifeExpectancyValue = new PropertyValue(
            model.particleLifeExpectancy,
        )

        this.flags =
            (target.kind === 'points' ? FLAG_POINTS : FLAG_INSTANCED) |
            (target.shader ? FLAG_SHADER : 0) |
            (model.rotateToOrientation ? FLAG_ROTATE_TO_ORIENTATION : 0)

        this.recordsPtr = this.alloc(count * this.stride * 8)
        this.alivePtr = this.alloc(count)
        this.firstFreePtr = this.alloc(4)
        this.programPtr = this.alloc(compiled.program.length * 4)
        this.timelinesPtr = this.alloc(compiled.timelines.length * 4)
        const layout = attributeLayout(target)
        this.outputs = layout.map(({ name, itemSize }) => ({
            name,
            itemSize,
            ptr: this.alloc(count * itemSize * 4),
        }))
        this.outputsPtr = this.alloc(layout.length * 4)

        core.i32.set(compiled.program, this.programPtr >> 2)
        core.f32.set(compiled.timelines, this.timelinesPtr >> 2)
        core.u32.set(
            this.outputs.map((o) => o.ptr),
            this.outputsPtr >> 2,
        )

        this.rewind()
    }

    private alloc(bytes: number): number {
        const ptr = this.core.alloc(bytes)
        this.allocations.push([ptr, bytes])
        return ptr
    }

    get alpha(): number {
        return this._alpha
    }

    step(dT: number, out: RenderBuffers): number {
        if (!this.model.enabled) return -1
        const n = this.advance(dT)
        const f32 = this.core.f32
        for (const { name, itemSize, ptr } of this.outputs) {
            const start = ptr >> 2
            out[name].set(f32.subarray(start, start + n * itemSize))
        }
        return n
    }

    /** `ParticleEmitterState.update`, with the particle loop in the kernel. */
    private advance(dT: number): number {
        if (this._isComplete) return 0

        this.time += dT

        if (this.time >= this.endTime) {
            if (this.loops) {
                const remainder = this.time - this.endTime
                this.rewind()
                this.time += remainder
            } else if (this._activeCount === 0) {
                this._isComplete = true
                this.accumulator = 0
                return 0
            }
        }

        const emitterAlpha = this.time * this.durationInv
        const alphaClamped = clamp(emitterAlpha, 0, 1)
        this._alpha = alphaClamped
        this.emissionRateValue.setTime(emitterAlpha)
        this.particleLifeExpectancyValue.setTime(emitterAlpha)

        if (this.time < this.duration && this.time > 0) {
            const accumRate = this.emissionRateValue.current
            this.accumulator += accumRate * dT
            const accumRateInv = 1 / accumRate

            if (this.accumulator > 1) {
                const count = this.count
                // Slots below firstFree are all active: in the JS loop they
                // only zero the accumulator when the pool is full.
                if (this._activeCount >= count) this.accumulator = 0
                else {
                    let timeOffset = 0
                    const alive = this.alivePtr
                    for (let i = this.firstFree; i < count; i++) {
                        if (this.core.u8[alive + i] === 0) {
                            this.spawn(i, alphaClamped)
                            const f64 = this.core.f64
                            const r = (this.recordsPtr >> 3) + i * this.stride
                            f64[r + F.LIFE] += timeOffset
                            timeOffset -= accumRateInv
                            this.core.u8[alive + i] = 1
                            const life =
                                this.particleLifeExpectancyValue.current
                            f64[r + F.LIFE_EXP] = life
                            f64[r + F.LIFE_INV] = 1 / life
                            this._activeCount++
                            this.accumulator--
                        }
                        if (this._activeCount >= count) this.accumulator = 0
                        if (this.accumulator < 1) break
                    }
                }
            }
        }

        const core = this.core
        const n = core.update(
            this.recordsPtr,
            this.alivePtr,
            this.firstFreePtr,
            this.count,
            this.stride,
            this.programPtr,
            this.compiled.program.length,
            this.timelinesPtr,
            this.flags,
            this.outputsPtr,
            this.target.shaderSize,
            dT,
            alphaClamped,
        )
        this.firstFree = core.u32[this.firstFreePtr >> 2]
        this._activeCount = n
        return n
    }

    /** `ParticleState.reset(emitterAlpha)` for slot `i`. */
    private spawn(i: number, emitterAlpha: number): void {
        randomFromZone(this.model.spawn, tmpPosition)
        const f64 = this.core.f64
        const r = (this.recordsPtr >> 3) + i * this.stride
        f64[r + F.LIFE] = 0
        f64[r + F.LIFE_EXP] = 0
        f64[r + F.LIFE_INV] = 0
        f64[r + F.PX] = tmpPosition.x
        f64[r + F.PY] = tmpPosition.y
        f64[r + F.PZ] = tmpPosition.z
        f64.fill(0, r + F.VX, r + F.SX)
        f64[r + F.SX] = 1
        f64[r + F.SY] = 1
        f64[r + F.SZ] = 1
        f64.fill(0, r + F.RX, r + F.TR)
        f64[r + F.TR] = 1
        f64[r + F.TG] = 1
        f64[r + F.TB] = 1
        f64[r + F.TA] = 1
        f64[r + F.SEED] = hashToUnit(this.slotBase + i, ++this.spawns[i])
        f64[r + F.ORIGIN_X] = 0.5
        f64[r + F.ORIGIN_Y] = 0.5
        f64[r + F.ORIGIN_Z] = 0.5

        for (const spec of this.compiled.specs) {
            if (spec.kind === 'float') {
                const p = r + F.PARAMS + 3 * spec.slot
                drawInto(f64, p, spec.timeline)
                if (spec.spawnOnly) {
                    const t = spec.timeline.useEmitterDuration
                        ? emitterAlpha
                        : 0
                    const v =
                        getTimelineValue(spec.timeline.timeline, t) *
                            f64[p + 1] +
                        f64[p]
                    f64[p + 2] = v
                    setTarget(f64, r, spec.target, v)
                }
            } else if (spec.kind === 'additive') {
                for (const e of spec.entries)
                    drawInto(f64, r + F.PARAMS + 3 * e.slot, e.timeline)
                if (!spec.hasSpawnOnlyEntries) continue
                let base: number | null = null
                for (const e of spec.entries) {
                    if (!e.spawnOnly) continue
                    const p = r + F.PARAMS + 3 * e.slot
                    const t = e.timeline.useEmitterDuration ? emitterAlpha : 0
                    const v =
                        getTimelineValue(e.timeline.timeline, t) * f64[p + 1] +
                        f64[p]
                    f64[p + 2] = v
                    base = v
                }
                if (base !== null) setTarget(f64, r, spec.target, base)
            } else if (spec.spawnOnly && spec.length > 0) {
                const t = spec.timeline.useEmitterDuration ? emitterAlpha : 0
                getTimelineValues(spec.timeline.timeline, 3, t, tmpColor)
                f64[r + F.TR] = tmpColor[0]
                f64[r + F.TG] = tmpColor[1]
                f64[r + F.TB] = tmpColor[2]
            }
        }
    }

    clearParticles(): void {
        this.core.u8.fill(0, this.alivePtr, this.alivePtr + this.count)
        this.firstFree = 0
        this._activeCount = 0
        this.accumulator = 0
    }

    reset(): void {
        this.clearParticles()
        this.rewind()
    }

    stop(allowCompletion: boolean = true): void {
        this.loops = false
        this.time = this.endTime
        if (!allowCompletion) {
            this.clearParticles()
            this._isComplete = true
        }
    }

    rewind(): void {
        const e = this.model
        this._isComplete = false
        this.loops = e.loops
        this.delayBefore = valueFromRange(e.duration.delayBefore)
        this.delayAfter = valueFromRange(e.duration.delayAfter)
        this.time = -this.delayBefore
        this.duration = valueFromRange(e.duration.duration)
        this.durationInv = 1 / this.duration
        this.endTime = this.duration + this.delayAfter

        this.emissionRateValue.reset()
        this.particleLifeExpectancyValue.reset()
    }

    setSubEmitterSink(): void {
        // Emitters with sub-emitters use the JS simulation.
    }

    /** Returns this emitter's wasm memory to the allocator. */
    dispose(): void {
        if (this.disposed) return
        this.disposed = true
        for (const [ptr, bytes] of this.allocations) this.core.free(ptr, bytes)
        this.allocations.length = 0
    }
}

/** `PropertyValue.reset()`'s draws, discarded. */
function drawRange(timeline: TimelineModel): void {
    valueFromRange(timeline.low)
    valueFromRange(timeline.high)
}

/** `PropertyValue.reset()` into a `[low, diff, current]` slot. */
function drawInto(f64: Float64Array, p: number, timeline: TimelineModel): void {
    const low = valueFromRange(timeline.low)
    let high = valueFromRange(timeline.high)
    if (timeline.relative) high += low
    f64[p] = low
    f64[p + 1] = high - low
    f64[p + 2] = low
}

function setTarget(
    f64: Float64Array,
    r: number,
    target: number,
    value: number,
): void {
    if (target >= 0) f64[r + target] = value
    else if (target === TARGET_SCALE) {
        f64[r + F.SX] = value
        f64[r + F.SY] = value
        f64[r + F.SZ] = value
    }
}
