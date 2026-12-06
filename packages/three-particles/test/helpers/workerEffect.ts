import type { ParticleEffectModel, ParticleEmitterModel } from '../../src/model'
import { ParticleEffect } from '../../src/object/ParticleEffect'
import type { SubEmitterSystem } from '../../src/object/SubEmitterSystem'
import { ParticleSimulationWorker } from '../../src/sim/worker/ParticleSimulationWorker'
import type {
    HostedEffect,
    SimulationHost,
} from '../../src/sim/worker/SimulationHost'
import { type FakeWorker, inProcessWorker } from './inProcessWorker'

export interface WorkerEffect {
    effect: ParticleEffect
    /** The in-process worker's host (simulation state, sub-emitter pools). */
    host: SimulationHost
    fake: FakeWorker
    worker: ParticleSimulationWorker
}

/**
 * A ParticleEffect simulated by its own in-process worker. With the default
 * synchronous delivery, each `effect.update()` applies its own frame before
 * returning, so tests can read the emitter objects right after updating.
 */
export function workerEffect(
    model: ParticleEffectModel,
    options: { sync?: boolean; sharedMemory?: boolean } = {},
): WorkerEffect {
    const {
        worker: fake,
        createWorker,
        host,
    } = inProcessWorker({
        sync: options.sync,
    })
    const worker = new ParticleSimulationWorker({
        createWorker,
        sharedMemory: options.sharedMemory ?? false,
    })
    return {
        effect: new ParticleEffect(model, { worker }),
        host,
        fake,
        worker,
    }
}

/** Wraps emitter models in an effect model. */
export function effectModel(
    ...emitters: ParticleEmitterModel[]
): ParticleEffectModel {
    return {
        version: '1',
        emitters,
        materials: {},
        textures: {},
        geometries: {},
    }
}

/** The worker-side sub-emitter system of the host's (only) effect. */
export function hostedSubEmitters(host: SimulationHost): SubEmitterSystem {
    const [hosted] = host.effects.values() as Iterable<HostedEffect | undefined>
    if (!hosted?.system) throw new Error('No hosted sub-emitter system')
    return hosted.system
}
