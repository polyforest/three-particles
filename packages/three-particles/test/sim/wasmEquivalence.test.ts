// Seeds Math.random before any other import (Zone.ts captures it on load).
import '../helpers/lcgRandom'
import { seedRandom } from '../helpers/lcgRandom'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { ParticleEmitterModelJson } from '../../src/model/ParticleEmitterModel'
import type { EmitterRenderTarget } from '../../src/sim/renderTarget'
import { createStressEffectJson } from '../../../example/src/stress/stressEffect'

/**
 * The WebAssembly kernel against the JS emitter simulation, as a reference:
 * for the same Math.random sequence they must produce the same particle
 * count, emitter alpha and every render-buffer value, frame after frame.
 *
 * The JS simulation isn't kept for this test: it ships, inside the worker,
 * for emitters with sub-emitters. It is the long-standing, extensively
 * tested implementation (test/state), so it is a stronger reference than
 * stored golden buffers, and it keeps both paths in lockstep.
 */

type Op = 'stop' | 'stopNow' | 'rewind' | 'reset'

interface Frame {
    count: number
    alpha: number
    buffers: Record<string, Float32Array>
}

// Varying frame times, including a long one, exercise spawn bursts.
const DTS = [1 / 60, 1 / 30, 0.005, 1 / 60, 0.1, 1 / 120]

function run(
    kind: 'js' | 'wasm',
    json: ParticleEmitterModelJson,
    target: EmitterRenderTarget,
    frames: number,
    ops: Partial<Record<number, Op>> = {},
): Frame[] {
    const out: Frame[] = []
    // Fresh module registry per run: the particle slot counter (seed
    // identity) starts from zero for both simulations.
    jest.isolateModules(() => {
        /* eslint-disable @typescript-eslint/no-require-imports */
        type Models = typeof import('../../src/model/ParticleEmitterModel')
        type Sims = typeof import('../../src/sim/EmitterSim')
        type WasmSims = typeof import('../../src/sim/WasmEmitterSim')
        type Core = typeof import('../../src/wasm/simCore')
        type Targets = typeof import('../../src/sim/renderTarget')
        const { parseEmitter } =
            require('../../src/model/ParticleEmitterModel') as Models
        const { JsEmitterSim } = require('../../src/sim/EmitterSim') as Sims
        const { WasmEmitterSim } =
            require('../../src/sim/WasmEmitterSim') as WasmSims
        const { getSimCore } = require('../../src/wasm/simCore') as Core
        const { allocateRenderBuffers, attributeLayout } =
            require('../../src/sim/renderTarget') as Targets
        /* eslint-enable @typescript-eslint/no-require-imports */
        seedRandom(1234)
        const model = parseEmitter({ emitterJson: json })
        const sim =
            kind === 'js'
                ? new JsEmitterSim(model, target)
                : new WasmEmitterSim(model, target, getSimCore())
        const buffers = allocateRenderBuffers(target, model.count)
        for (let f = 0; f < frames; f++) {
            const op = ops[f]
            if (op === 'stop') sim.stop(true)
            else if (op === 'stopNow') sim.stop(false)
            else if (op === 'rewind') sim.rewind()
            else if (op === 'reset') sim.reset()
            const count = sim.step(DTS[f % DTS.length], buffers)
            const frame: Frame = { count, alpha: sim.alpha, buffers: {} }
            for (const { name, itemSize } of attributeLayout(target))
                frame.buffers[name] = buffers[name].slice(
                    0,
                    Math.max(0, count) * itemSize,
                )
            out.push(frame)
        }
        sim.dispose()
    })
    return out
}

function expectSameFrames(js: Frame[], wasm: Frame[]): void {
    expect(wasm.length).toBe(js.length)
    let compared = 0
    for (let f = 0; f < js.length; f++) {
        const a = js[f]
        const b = wasm[f]
        if (a.count !== b.count || a.alpha !== b.alpha)
            throw new Error(
                `frame ${f}: count/alpha ${a.count}/${a.alpha} vs ${b.count}/${b.alpha}`,
            )
        for (const name of Object.keys(a.buffers)) {
            const x = a.buffers[name]
            const y = b.buffers[name]
            for (let i = 0; i < x.length; i++) {
                // === treats +0 and -0 alike (the JS path adds a zero offset).
                if (x[i] !== y[i] && !(isNaN(x[i]) && isNaN(y[i])))
                    throw new Error(
                        `frame ${f} ${name}[${i}]: js ${x[i]} vs wasm ${y[i]}`,
                    )
                compared++
            }
        }
    }
    // Guard against vacuous passes.
    expect(compared).toBeGreaterThan(1000)
}

const POINTS: EmitterRenderTarget = {
    kind: 'points',
    shader: false,
    shaderSize: 1,
}
const POINTS_SHADER: EmitterRenderTarget = {
    kind: 'points',
    shader: true,
    shaderSize: 0.25,
}
const INSTANCED: EmitterRenderTarget = {
    kind: 'instanced',
    shader: false,
    shaderSize: 1,
}
const INSTANCED_SHADER: EmitterRenderTarget = {
    kind: 'instanced',
    shader: true,
    shaderSize: 1,
}

function exampleEmitter(file: string): ParticleEmitterModelJson {
    const json = JSON.parse(
        fs.readFileSync(
            path.join(__dirname, '../../../example/resources', file),
            'utf8',
        ),
    )
    return { ...json.emitters[0], material: null, geometry: null }
}

/** Touches every kernel feature: additive, spawn-only, color, curves... */
const kitchenSink: ParticleEmitterModelJson = {
    uuid: 'kitchen-sink',
    count: 300,
    loops: true,
    rotateToOrientation: true,
    duration: {
        duration: { min: 1.5, max: 2.5 },
        delayBefore: { min: 0, max: 0.2 },
        delayAfter: { min: 0.1, max: 0.3 },
    },
    emissionRate: {
        property: 'emissionRate',
        useEmitterDuration: true,
        timeline: [0, 0.2, 0.5, 1, 1, 0.4],
        low: { min: 80, max: 120 },
        high: { min: 150, max: 250 },
    },
    particleLifeExpectancy: {
        property: 'particleLifeExpectancy',
        useEmitterDuration: true,
        timeline: [0, 0, 1, 1],
        low: { min: 0.4, max: 0.8 },
        high: { min: 1, max: 1.5 },
    },
    spawn: { type: 'box', w: 1, h: 0.5, d: 0.25, ease: 'quadIn' },
    propertyTimelines: [
        // SET + ADD on one property, plus a second ADD.
        {
            property: 'xVel',
            timeline: [0, 0, 1, 1],
            low: { min: -1, max: 1 },
            high: { min: -2, max: 2 },
        },
        {
            property: 'xVel',
            mode: 'add',
            timeline: [0, 1, 0.5, -1, 1, 0],
            high: { min: 0.5, max: 1 },
        },
        {
            property: 'yVel',
            mode: 'add',
            timeline: [0, 1],
            low: { min: 0.2, max: 0.4 },
        },
        // Spawn-only SET riding under a per-frame ADD.
        {
            property: 'orientationZVel',
            timeline: [0, 1],
            low: { min: -2, max: 2 },
            high: { min: 0 },
            relative: true,
        },
        {
            property: 'orientationZVel',
            mode: 'add',
            timeline: [0, 0, 1, 1],
            high: { min: 1, max: 3 },
        },
        { property: 'orientationX', timeline: [0, 0, 1, 1], high: { min: 1 } },
        {
            property: 'forwardVel',
            timeline: [0, 1, 0.3, 0.6, 1, 0],
            high: { min: 0.5, max: 1.5 },
        },
        {
            property: 'scale',
            timeline: [0, 0.2, 0.25, 1, 1, 0.1],
            high: { min: 0.5, max: 2 },
        },
        { property: 'scaleY', timeline: [0, 1, 1, 2], high: { min: 1 } },
        {
            property: 'rotationXVel',
            timeline: [0, 1],
            low: { min: -1, max: 1 },
        },
        { property: 'rotationY', timeline: [0, 0, 1, 3.14], high: { min: 1 } },
        { property: 'rotationZ', timeline: [0, 0, 1, 6.28], high: { min: 1 } },
        // Emitter-duration timeline and a spawn-time emitter-duration one.
        {
            property: 'colorA',
            useEmitterDuration: true,
            timeline: [0, 1, 1, 0.2],
            high: { min: 1 },
        },
        {
            property: 'z',
            useEmitterDuration: true,
            timeline: [0, 0],
            low: { min: -0.5, max: 0.5 },
        },
        {
            property: 'color',
            timeline: [0, 1, 0.5, 0, 0.5, 0.2, 1, 0.3, 1, 0, 0.1, 1],
        },
        // A spawn-only color, overridden per frame by the one above.
        { property: 'color', timeline: [0, 0.3, 0.3, 0.3] },
        { property: 'originX', timeline: [0, 0, 1, 1] },
        { property: 'colorR', timeline: [], high: { min: 1 } },
    ],
}

describe('WebAssembly simulation matches the JS simulation', () => {
    const cases: [string, ParticleEmitterModelJson, EmitterRenderTarget][] = [
        ['kitchen sink / points', kitchenSink, POINTS],
        ['kitchen sink / points + shader', kitchenSink, POINTS_SHADER],
        ['kitchen sink / instanced', kitchenSink, INSTANCED],
        ['kitchen sink / instanced + shader', kitchenSink, INSTANCED_SHADER],
        ['fire.json', exampleEmitter('fire.json'), POINTS],
        ['mesh.json', exampleEmitter('mesh.json'), INSTANCED],
        ['shader.json', exampleEmitter('shader.json'), POINTS_SHADER],
        [
            'stress emitter',
            {
                ...createStressEffectJson({
                    emitters: 1,
                    particlesPerEmitter: 400,
                    render: 'points',
                }).emitters[0],
                material: null,
            },
            POINTS,
        ],
    ]

    it.each(cases)('%s', (_name, json, target) => {
        const js = run('js', json, target, 360)
        const wasm = run('wasm', json, target, 360)
        expect(js.some((f) => f.count > 10)).toBe(true)
        expectSameFrames(js, wasm)
    })

    it('matches through stop, rewind and reset', () => {
        const ops: Partial<Record<number, Op>> = {
            60: 'stop',
            120: 'rewind',
            170: 'reset',
            200: 'stopNow',
            230: 'rewind',
        }
        for (const target of [POINTS_SHADER, INSTANCED]) {
            const js = run('js', kitchenSink, target, 300, ops)
            const wasm = run('wasm', kitchenSink, target, 300, ops)
            expectSameFrames(js, wasm)
        }
    })

    it('matches a non-looping emitter through completion', () => {
        const once: ParticleEmitterModelJson = {
            ...kitchenSink,
            loops: false,
        }
        const js = run('js', once, POINTS, 400)
        const wasm = run('wasm', once, POINTS, 400)
        expect(js[js.length - 1].count).toBe(0)
        expectSameFrames(js, wasm)
    })

    it('leaves the buffers untouched while disabled', () => {
        const off = { ...kitchenSink, enabled: false }
        const js = run('js', off, POINTS, 10)
        const wasm = run('wasm', off, POINTS, 10)
        expect(js.every((f) => f.count === -1)).toBe(true)
        expect(wasm.every((f) => f.count === -1)).toBe(true)
    })
})
