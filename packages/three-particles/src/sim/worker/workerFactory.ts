/**
 * Spawns the library's bundled simulation worker (dist/simulationWorker.js,
 * next to dist/index.js). Bundlers that understand
 * `new Worker(new URL(..., import.meta.url))` (Vite, webpack 5, Parcel)
 * pick the worker up from here; otherwise pass `createWorker` to
 * `ParticleSimulationWorker`.
 *
 * When the library itself is loaded from another origin (a CDN such as
 * unpkg through an import map), browsers refuse a cross-origin worker
 * script. The worker is then started from a same-origin blob module that
 * imports the script (CDNs serve it with CORS headers).
 *
 * Jest maps this module to a stub (no `import.meta` under CommonJS).
 */
export function createDefaultSimulationWorker(): Worker {
    try {
        return new Worker(
            // @ts-expect-error -- import.meta needs ESM output; the library ships as ESM.
            new URL('./simulationWorker.js', import.meta.url),
            { type: 'module' },
        )
    } catch (error) {
        // Kept out of the pattern above so bundlers don't emit the file twice.
        // @ts-expect-error -- import.meta needs ESM output; the library ships as ESM.
        const base: string = import.meta.url
        const url = new URL('./simulationWorker.js', base)
        if (url.origin === location.origin) throw error
        const source = `import ${JSON.stringify(url.href)}`
        const blob = new Blob([source], { type: 'text/javascript' })
        return new Worker(URL.createObjectURL(blob), { type: 'module' })
    }
}
