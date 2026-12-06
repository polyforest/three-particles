/**
 * Particle seed identity (internal; not exported from the package).
 *
 * Every particle slot gets an id, and each spawn bumps a per-slot counter,
 * so seeds differ per life without drawing from Math.random (tests pin the
 * random sequence). Shared by ParticleState and the wasm emitter so both
 * produce the same `particleSeed`.
 */
let nextParticleSlot = 0

/** Reserves `count` consecutive particle slot ids; returns the first. */
export function allocateParticleSlots(count: number): number {
    const base = nextParticleSlot
    nextParticleSlot += count
    return base
}

/** Deterministic hash of two integers (slot id, spawn count) to [0, 1). */
export function hashToUnit(a: number, b: number): number {
    let h =
        Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^
        Math.imul(b + 0x632be5ab, 0xc2b2ae35)
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
}
