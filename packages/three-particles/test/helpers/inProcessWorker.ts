import { SimulationHost } from '../../src/sim/worker/SimulationHost'

export interface FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null
    onerror:
        ((event: { message: string; preventDefault(): void }) => void) | null
    onmessageerror: (() => void) | null
    postMessage(message: unknown, transfer?: Transferable[]): void
    terminate(): void
    /** Delivers queued messages (async mode). */
    flush(): void
    terminated: boolean
    /** Messages the main thread posted, by type. */
    posted: string[]
}

/**
 * A Worker stand-in that runs a SimulationHost in-process. Messages go
 * through structuredClone with their transfer lists, so transferred buffers
 * are detached exactly as with a real worker. With `sync`, each message is
 * handled inside postMessage (frames arrive within `effect.update()`);
 * otherwise messages queue until `flush()`.
 */
export function inProcessWorker(options: { sync?: boolean } = {}): {
    worker: FakeWorker
    createWorker: () => Worker
    host: SimulationHost
} {
    const sync = options.sync ?? true
    const queue: (() => void)[] = []
    const deliver = (fn: () => void) => (sync ? fn() : queue.push(fn))

    const worker: FakeWorker = {
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        terminated: false,
        posted: [],
        postMessage(message, transfer = []) {
            if (worker.terminated) return
            worker.posted.push((message as { type: string }).type)
            const copy = structuredClone(message, { transfer })
            deliver(() => host.handle(copy as never))
        },
        terminate() {
            worker.terminated = true
        },
        flush() {
            while (queue.length) queue.shift()!()
        },
    }
    const host = new SimulationHost((message, transfer) => {
        const copy = structuredClone(message, { transfer })
        deliver(() => worker.onmessage?.({ data: copy }))
    })
    return { worker, createWorker: () => worker as unknown as Worker, host }
}
