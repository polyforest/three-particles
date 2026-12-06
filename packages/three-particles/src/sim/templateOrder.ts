import {
    type ParticleEffectModel,
    type ParticleEmitterModel,
    subEmitterTemplateIds,
} from '../model'

/**
 * The effect's sub-emitter templates, parent before child (the order their
 * pools update in).
 */
export function orderTemplates(
    model: ParticleEffectModel,
): ParticleEmitterModel[] {
    const templates = subEmitterTemplateIds(model.emitters)
    const depth = new Map<string, number>()
    const byId = new Map(model.emitters.map((e) => [e.uuid, e]))
    const roots = model.emitters.filter((e) => !templates.has(e.uuid))
    const walk = (id: string, d: number) => {
        for (const sub of byId.get(id)?.subEmitters ?? []) {
            if ((depth.get(sub.emitter) ?? 0) < d + 1) {
                depth.set(sub.emitter, d + 1)
                walk(sub.emitter, d + 1)
            }
        }
    }
    for (const root of roots) walk(root.uuid, 0)
    return model.emitters
        .filter((e) => templates.has(e.uuid))
        .sort((a, b) => (depth.get(a.uuid) ?? 0) - (depth.get(b.uuid) ?? 0))
}
