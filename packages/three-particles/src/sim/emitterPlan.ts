import type { Object3D } from 'three'
import type { ParticleEffectModel, ParticleEmitterModel } from '../model'
import { subEmitterTemplateIds } from '../model'
import { SubEmitterPool, SubEmitterSystem } from '../object/SubEmitterSystem'
import { orderTemplates } from './templateOrder'

/**
 * An effect's emitter objects, in update order: root emitters first, then
 * sub-emitter template pools parent-before-child, so a trigger fired this
 * frame starts an instance that also runs this frame. Templates never emit
 * on their own.
 *
 * The main thread ({@link emitterLayout}) and the worker
 * ({@link planEmitters}) build from the same order, so their emitter lists
 * line up index for index.
 */
export interface EmitterSlot {
    readonly model: ParticleEmitterModel
    /** Particles the emitter object draws at most. */
    readonly capacity: number
}

/** Main thread: the emitter objects to create, with their capacities. */
export function emitterLayout(model: ParticleEffectModel): EmitterSlot[] {
    const templates = subEmitterTemplateIds(model.emitters)
    return [
        ...model.emitters
            .filter((e) => !templates.has(e.uuid))
            .map((e) => ({ model: e, capacity: e.count })),
        ...orderTemplates(model).map((e) => ({
            model: e,
            // Every live instance at full count (SubEmitterPool.capacity).
            capacity: e.count * e.subEmitterMaxInstances,
        })),
    ]
}

export interface PlannedEmitter {
    readonly model: ParticleEmitterModel
    /** The sub-emitter pool this emitter simulates; null for a root emitter. */
    readonly pool: SubEmitterPool | null
}

/** Worker: the emitters to simulate, and the sub-emitter system if any. */
export function planEmitters(
    model: ParticleEffectModel,
    effect: Object3D,
): { system: SubEmitterSystem | null; emitters: PlannedEmitter[] } {
    const hasSubEmitters = model.emitters.some((e) => e.subEmitters.length > 0)
    const system = hasSubEmitters ? new SubEmitterSystem(model, effect) : null
    const emitters: PlannedEmitter[] = []
    for (const emitter of model.emitters) {
        if (system?.pools.has(emitter.uuid)) continue
        emitters.push({ model: emitter, pool: null })
    }
    if (system) {
        for (const pool of system.orderedPools(model))
            emitters.push({ model: pool.template, pool })
    }
    return { system, emitters }
}
