/**
 * Seeds Math.random with a deterministic LCG so benchmark runs spawn the
 * same particles. Import this before any library module (Zone.ts captures
 * `Math.random` at module load).
 */
let seed = 1234

Math.random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
}

export function reseed(next = 1234): void {
    seed = next
}
