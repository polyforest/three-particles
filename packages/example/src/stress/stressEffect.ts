/**
 * Builds the stress-test effect JSON: `emitters` emitters laid out on a grid,
 * each with `particlesPerEmitter` particles and enough emission to keep its
 * pool nearly full. Every emitter carries a representative mix of timelines
 * (heading curves driving forward motion, velocity, scale, alpha, a color
 * gradient, and a spawn-time spin) so the per-particle work resembles a real
 * effect rather than a trivial one.
 *
 * Dependency-free on purpose: the library's Node benchmark
 * (packages/three-particles/bench) builds the exact same scene from it.
 */

export type StressRenderPath = 'points' | 'mesh'

export interface StressEffectOptions {
    emitters: number
    particlesPerEmitter: number
    /** `points` (PointsMaterial point sprites) or `mesh` (instanced cubes). */
    render: StressRenderPath
    /** Distance between neighboring emitters on the grid. */
    spacing?: number
}

/** Mean particle life, in seconds. */
const LIFE = 2

/** Material / geometry ids the JSON references; supply them as externals. */
export const STRESS_MATERIAL_IDS = {
    points: 'stressPoints',
    mesh: 'stressMesh',
} as const
export const STRESS_GEOMETRY_ID = 'stressCube'

const palettes: readonly (readonly number[])[] = [
    // [time, r, g, b, ...]
    [0, 1, 0.85, 0.3, 0.5, 1, 0.35, 0.05, 1, 0.45, 0.08, 0.5],
    [0, 0.4, 0.9, 1, 0.5, 0.2, 0.4, 1, 1, 0.6, 0.1, 0.8],
    [0, 0.6, 1, 0.5, 0.5, 0.1, 0.8, 0.4, 1, 0.05, 0.3, 0.6],
    [0, 1, 0.5, 0.8, 0.5, 0.9, 0.2, 0.4, 1, 0.3, 0.05, 0.3],
]

export function createStressEffectJson(options: StressEffectOptions) {
    const { emitters, particlesPerEmitter, render } = options
    const spacing = options.spacing ?? 1.4
    const side = Math.ceil(Math.sqrt(emitters))
    const half = ((side - 1) * spacing) / 2
    const rate = particlesPerEmitter / LIFE

    const emitterJson = []
    for (let i = 0; i < emitters; i++) {
        const gx = (i % side) * spacing - half
        const gz = Math.floor(i / side) * spacing - half
        emitterJson.push({
            uuid: `stress-${i}`,
            name: `stress-${i}`,
            count: particlesPerEmitter,
            loops: true,
            duration: { duration: { min: 4, max: 4 } },
            emissionRate: {
                property: 'emissionRate',
                useEmitterDuration: true,
                low: { min: rate, max: rate },
                high: { min: rate, max: rate },
            },
            particleLifeExpectancy: {
                property: 'particleLifeExpectancy',
                useEmitterDuration: true,
                low: { min: LIFE * 0.75, max: LIFE },
                high: { min: LIFE * 0.75, max: LIFE },
            },
            spawn: {
                type: 'ellipsoid' as const,
                x: gx,
                y: 0.1,
                z: gz,
                w: 0.5,
                h: 0.2,
                d: 0.5,
            },
            propertyTimelines: [
                {
                    property: 'orientationZ',
                    timeline: [0, 0, 0.4, 0.7, 1, 1],
                    low: { min: -0.5, max: 0.5 },
                    high: { min: -1.2, max: 1.2 },
                },
                {
                    property: 'orientationX',
                    timeline: [0, 0, 1, 1],
                    low: { min: -0.6, max: 0.6 },
                    high: { min: -0.6, max: 0.6 },
                },
                {
                    property: 'forwardVel',
                    timeline: [0, 1, 1, 0.3],
                    low: { min: 0 },
                    high: { min: 0.4, max: 0.9 },
                },
                {
                    property: 'yVel',
                    timeline: [0, 0, 1, 1],
                    low: { min: 0 },
                    high: { min: 0.1, max: 0.4 },
                },
                {
                    property: 'scale',
                    timeline: [0, 0.3, 0.3, 1, 1, 0],
                    low: { min: 0 },
                    high: { min: 0.8, max: 1.2 },
                },
                {
                    property: 'colorA',
                    timeline: [0, 0, 0.15, 1, 0.8, 1, 1, 0],
                    high: { min: 1 },
                },
                {
                    property: 'color',
                    timeline: [...palettes[i % palettes.length]],
                },
                {
                    // Single keyframe: a spawn-time spin rate.
                    property: 'rotationZVel',
                    timeline: [0, 1],
                    low: { min: -3, max: 3 },
                    high: { min: 0 },
                    relative: true,
                },
            ],
            material: STRESS_MATERIAL_IDS[render],
            ...(render === 'mesh' ? { geometry: STRESS_GEOMETRY_ID } : {}),
        })
    }
    return { version: '0.3.0', emitters: emitterJson }
}
