import '../helpers/lcgRandom'
import { BufferAttribute, PointsMaterial } from 'three'
import {
    parseParticleEffect,
    type ParticleEffectModelJson,
} from '../../src/model/ParticleEffectModel'
import { ParticleEffect } from '../../src/object/ParticleEffect'
import { ParticleSimulationWorker } from '../../src/sim/worker/ParticleSimulationWorker'
import { WasmEmitterSim } from '../../src/sim/WasmEmitterSim'
import * as simCore from '../../src/wasm/simCore'
import { workerEffect } from '../helpers/workerEffect'

const fixed = (v: number) => ({ min: v, max: v })

/**
 * Every range is degenerate and every zone a point, so the particles don't
 * depend on Math.random: both buffer hand-offs must render exactly the same buffers no
 * matter in which order (or thread) the random draws happen.
 */
function deterministicJson(): ParticleEffectModelJson {
    const emitter = (
        uuid: string,
        extra: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
        uuid,
        count: 60,
        duration: { duration: fixed(1.5) },
        emissionRate: {
            property: 'emissionRate',
            useEmitterDuration: true,
            timeline: [0, 0.5, 1, 1],
            low: fixed(20),
            high: fixed(80),
        },
        particleLifeExpectancy: {
            property: 'particleLifeExpectancy',
            useEmitterDuration: true,
            low: fixed(0.7),
            high: fixed(0.7),
        },
        spawn: { type: 'point', x: 0.5, y: 0, z: -0.5 },
        propertyTimelines: [
            {
                property: 'orientationZ',
                timeline: [0, 0, 1, 1],
                high: fixed(2),
            },
            {
                property: 'forwardVel',
                timeline: [0, 1, 1, 0.2],
                high: fixed(1.5),
            },
            {
                property: 'yVel',
                mode: 'add',
                timeline: [0, 1],
                low: fixed(0.3),
            },
            {
                property: 'scale',
                timeline: [0, 0.2, 0.5, 1, 1, 0],
                high: fixed(1),
            },
            { property: 'color', timeline: [0, 1, 0.5, 0, 1, 0, 0.5, 1] },
            {
                property: 'rotationZVel',
                timeline: [0, 1],
                low: fixed(2),
                high: fixed(2),
            },
        ],
        material: 'points',
        ...extra,
    })
    return {
        emitters: [
            emitter('points'),
            emitter('mesh', { material: null, rotateToOrientation: true }),
            // A sub-emitter chain: sparks start at every 'parent' particle.
            emitter('parent', {
                count: 10,
                subEmitters: [
                    {
                        emitter: 'spark',
                        trigger: { type: 'birth' },
                        inheritVelocity: 0.5,
                        inheritColor: true,
                    },
                ],
            }),
            emitter('spark', {
                count: 8,
                loops: false,
                duration: { duration: fixed(0.3) },
                subEmitterMaxInstances: 12,
            }),
        ],
    }
}

function model() {
    return parseParticleEffect({
        effectJson: deterministicJson(),
        bundledMaterials: {},
        externalMaterials: { points: new PointsMaterial() },
        bundledTextures: {},
        bundledGeometries: {},
        externalGeometries: {},
    })
}

/** What each emitter object would draw: count plus its live buffer prefix. */
function snapshot(effect: ParticleEffect) {
    return effect.children.map((child: any) => {
        const instanced = child.isInstancedMesh === true
        const count = instanced ? child.count : child.geometry.drawRange.count
        const attrs: Record<string, BufferAttribute> = instanced
            ? {
                  instanceMatrix: child.instanceMatrix,
                  instanceColor: child.instanceColor,
              }
            : {
                  position: child.geometry.attributes.position,
                  color: child.geometry.attributes.color,
                  rotation: child.geometry.attributes.rotation,
              }
        const buffers: Record<string, number[]> = {}
        for (const [name, attr] of Object.entries(attrs))
            buffers[name] = Array.from(
                (attr.array as Float32Array).slice(0, count * attr.itemSize),
            )
        return { count, buffers }
    })
}

const DTS = [1 / 60, 1 / 30, 0.004, 1 / 60, 0.05]

function runEffect(effect: ParticleEffect, frames: number) {
    const out = []
    for (let i = 0; i < frames; i++) {
        effect.update(DTS[i % DTS.length])
        out.push(snapshot(effect))
    }
    return out
}

describe('worker simulation', () => {
    const run = (sharedMemory: boolean) => {
        const { effect, host, worker } = workerEffect(model(), { sharedMemory })
        expect(worker.sharedMemory).toBe(sharedMemory)
        const frames = runEffect(effect, 150)
        return { effect, host, frames }
    }

    it('renders every emitter, sub-emitter templates included', () => {
        const { effect, frames } = run(false)
        const last = frames[frames.length - 1]
        expect(last.map((e) => e.count > 0)).toEqual([true, true, true, true])
        expect(effect.simulationStats.frames).toBe(150)
        expect(effect.simulationStats.stepMs).toBeGreaterThanOrEqual(0)
    })

    it('runs plain emitters on the wasm kernel, sub-emitter chains on JS', () => {
        const { host } = run(false)
        const [hosted] = host.effects.values()
        expect(hosted.sims.map((s) => s instanceof WasmEmitterSim)).toEqual([
            true,
            true,
            false,
            false,
        ])
    })

    it('renders the same through SharedArrayBuffer as through transfers', () => {
        const shared = run(true)
        expect(shared.effect.simulationStats.sharedMemory).toBe(true)
        expect(shared.frames).toEqual(run(false).frames)
    })

    it('forwards stop, rewind, reset and dispose', () => {
        const { effect, fake } = workerEffect(model())
        runEffect(effect, 30)
        effect.stop(false)
        effect.update(1 / 60)
        expect(snapshot(effect).every((e) => e.count === 0)).toBe(true)
        effect.rewind()
        runEffect(effect, 30)
        expect(snapshot(effect)[0].count).toBeGreaterThan(0)
        effect.reset()
        effect.dispose()
        expect(fake.posted).toEqual(
            expect.arrayContaining(['init', 'step', 'control', 'dispose']),
        )
    })

    it('clones onto the same worker', () => {
        const { effect, host } = workerEffect(model())
        const copy = effect.clone()
        copy.update(1 / 60)
        effect.update(1 / 60)
        expect(host.effects.size).toBe(2)
    })

    it('keeps one step in flight and accumulates the frame time', () => {
        const { effect, fake } = workerEffect(model(), { sync: false })
        effect.update(0.01)
        effect.update(0.02)
        effect.update(0.03)
        expect(fake.posted.filter((t) => t === 'step')).toHaveLength(1)
        // Nothing has come back yet: the main thread never waits.
        expect(effect.simulationStats.frames).toBe(0)
        fake.flush()
        expect(effect.simulationStats.frames).toBe(1)

        const steps: number[] = []
        const post = fake.postMessage.bind(fake)
        fake.postMessage = (message: any, transfer) => {
            if (message.type === 'step') steps.push(message.dt)
            post(message, transfer)
        }
        effect.update(0.04)
        // The 0.05 s accumulated while the first step was in flight, plus
        // this frame's 0.04 s.
        expect(steps).toHaveLength(1)
        expect(steps[0]).toBeCloseTo(0.09, 10)
        fake.flush()
    })

    describe('errors (there is no fallback)', () => {
        beforeEach(() => {
            jest.spyOn(console, 'error').mockImplementation()
        })

        it('throws without Web Worker support', () => {
            // Jest's node environment has no Worker global.
            const effect = new ParticleEffect(model(), {
                worker: new ParticleSimulationWorker(),
            })
            expect(() => effect.update(1 / 60)).toThrow(/Web Worker/)
        })

        it('throws when the worker cannot be created', () => {
            const worker = new ParticleSimulationWorker({
                createWorker: () => {
                    throw new Error('blocked by CSP')
                },
            })
            const effect = new ParticleEffect(model(), { worker })
            expect(() => effect.update(1 / 60)).toThrow(/blocked by CSP/)
        })

        it('throws once the worker fails, for every effect on it', () => {
            const { effect, fake, worker } = workerEffect(model())
            runEffect(effect, 5)
            fake.onerror?.({ message: 'boom', preventDefault() {} })
            expect(fake.terminated).toBe(true)
            expect(() => effect.update(1 / 60)).toThrow(/boom/)
            const other = new ParticleEffect(model(), { worker })
            expect(() => other.update(1 / 60)).toThrow(/boom/)
        })

        it('throws when WebAssembly is unavailable in the worker', () => {
            jest.spyOn(simCore, 'getSimCore').mockImplementation(() => {
                throw new Error('three-particles requires WebAssembly')
            })
            const { effect } = workerEffect(model())
            // The worker reports the failure in its reply to init; the next
            // update throws it.
            expect(() => {
                effect.update(1 / 60)
                effect.update(1 / 60)
            }).toThrow(/requires WebAssembly/)
        })
    })
})
