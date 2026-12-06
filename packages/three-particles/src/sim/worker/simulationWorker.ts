/**
 * Entry point of the simulation worker (built to dist/simulationWorker.js,
 * self-contained: three's math classes are bundled in). Spawned by
 * `ParticleSimulationWorker`.
 */
import { SimulationHost } from './SimulationHost'
import type { ToWorkerMessage } from './protocol'

const scope = self as unknown as {
    postMessage(message: unknown, transfer: Transferable[]): void
    onmessage: ((event: MessageEvent<ToWorkerMessage>) => void) | null
}

const host = new SimulationHost((message, transfer) =>
    scope.postMessage(message, transfer),
)
scope.onmessage = (event) => host.handle(event.data)
