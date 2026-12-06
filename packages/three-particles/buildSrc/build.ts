import { build, BuildOptions, context } from 'esbuild'

const watch = process.argv.includes('-w')
const release = !watch

const libraryOptions = {
    entryPoints: ['src/index.ts'],
    bundle: true,
    format: 'esm',
    outdir: 'dist',
    minify: release,
    sourcemap: true,
    external: ['three'],
} as const satisfies BuildOptions

// The simulation worker is self-contained (three's math classes bundled
// in): module workers can't rely on the page's import map to resolve a bare
// `three` import. index.js loads it from next to itself. Resolving three
// through its per-file sources lets the bundle keep only the math and
// Object3D classes the simulation uses (the `three` entry drags the
// renderer along).
const workerOptions = {
    entryPoints: ['src/sim/worker/simulationWorker.ts'],
    bundle: true,
    format: 'esm',
    outfile: 'dist/simulationWorker.js',
    minify: release,
    sourcemap: true,
    alias: { three: 'three/src/Three.Core.js' },
} as const satisfies BuildOptions

async function runBuild() {
    if (watch) {
        await (await context(libraryOptions)).watch()
        await (await context(workerOptions)).watch()
    } else {
        await Promise.all([build(libraryOptions), build(workerOptions)])
        console.log('Build succeeded.')
    }
}
runBuild().catch((error) => {
    console.error('Build failed:', error)
    process.exit(1) // Ensure the script signals a failed build in CI
})
