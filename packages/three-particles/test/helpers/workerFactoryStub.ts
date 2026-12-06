/**
 * Jest stand-in for src/sim/worker/workerFactory.ts, whose
 * `new URL(..., import.meta.url)` can't run under CommonJS. Tests pass their
 * own `createWorker` (see test/helpers/inProcessWorker.ts).
 */
export function createDefaultSimulationWorker(): Worker {
    throw new Error('No default simulation worker under Jest')
}
