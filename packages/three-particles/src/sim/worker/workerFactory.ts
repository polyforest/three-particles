/**
 * Spawns the library's bundled simulation worker (dist/simulationWorker.js,
 * next to dist/index.js). Bundlers that understand
 * `new Worker(new URL(..., import.meta.url))` (Vite, webpack 5, Parcel,
 * esbuild with a plugin) pick the worker up from here; otherwise pass
 * `createWorker` to `ParticleSimulationWorker`.
 *
 * Jest maps this module to a stub (no `import.meta` under CommonJS).
 */
export function createDefaultSimulationWorker(): Worker {
    return new Worker(
        // @ts-expect-error -- import.meta needs ESM output; the library ships as ESM.
        new URL('./simulationWorker.js', import.meta.url),
        { type: 'module' },
    )
}
