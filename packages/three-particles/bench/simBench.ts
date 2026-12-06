/**
 * Simulation benchmark: N emitters × M particles for a fixed number of
 * frames at 1/60 s, reporting the worker's step time (simulation plus
 * writing the render buffers). Node has no Web Workers, so the worker's
 * code runs in-process; the timing is the same work a browser worker does.
 * Run from packages/three-particles:
 *
 *   npm run bench -- --emitters 64 --particles 2000 --frames 300
 *
 * Options: --render points|mesh, --warmup <frames>, --json.
 */
import './seedRandom'
import { BoxGeometry, MeshStandardMaterial, PointsMaterial } from 'three'
import { parseParticleEffect } from '../src'
import { workerEffect } from '../test/helpers/workerEffect'
import {
    createStressEffectJson,
    STRESS_GEOMETRY_ID,
    STRESS_MATERIAL_IDS,
    type StressRenderPath,
} from '../../example/src/stress/stressEffect'

function arg(name: string, fallback: string): string {
    const i = process.argv.indexOf(`--${name}`)
    return i >= 0 && i + 1 < process.argv.length
        ? process.argv[i + 1]
        : fallback
}

const emitters = Number(arg('emitters', '64'))
const particles = Number(arg('particles', '2000'))
const frames = Number(arg('frames', '300'))
const warmup = Number(arg('warmup', '240'))
const render = arg('render', 'points') as StressRenderPath
const asJson = process.argv.includes('--json')

const dt = 1 / 60

function percentile(sorted: number[], p: number): number {
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
}

const model = parseParticleEffect({
    effectJson: createStressEffectJson({
        emitters,
        particlesPerEmitter: particles,
        render,
    }),
    bundledMaterials: {},
    externalMaterials: {
        [STRESS_MATERIAL_IDS.points]: new PointsMaterial({
            vertexColors: true,
        }),
        [STRESS_MATERIAL_IDS.mesh]: new MeshStandardMaterial(),
    },
    bundledTextures: {},
    bundledGeometries: {},
    externalGeometries: {
        [STRESS_GEOMETRY_ID]: new BoxGeometry(0.05, 0.05, 0.05),
    },
})

// Synchronous in-process worker: every update() runs exactly one step.
const { effect } = workerEffect(model, { sharedMemory: true })
for (let i = 0; i < warmup; i++) effect.update(dt)

const times: number[] = []
for (let i = 0; i < frames; i++) {
    effect.update(dt)
    times.push(effect.simulationStats.stepMs)
}
const sorted = [...times].sort((a, b) => a - b)
const mean = times.reduce((a, b) => a + b, 0) / times.length
let live = 0
for (const child of effect.children as any[])
    live += child.isInstancedMesh ? child.count : child.geometry.drawRange.count

const result = {
    runtime: `node ${process.version}`,
    render,
    emitters,
    particlesPerEmitter: particles,
    liveParticles: live,
    frames,
    stepMeanMs: +mean.toFixed(3),
    stepP50Ms: +percentile(sorted, 0.5).toFixed(3),
    stepP95Ms: +percentile(sorted, 0.95).toFixed(3),
}
if (asJson) console.log(JSON.stringify(result))
else console.table(result)
