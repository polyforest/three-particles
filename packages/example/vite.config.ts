import { defineConfig } from 'vite'
import { resolve } from 'path'

// Cross-origin isolation lets the stress demo's worker modes share particle
// buffers through SharedArrayBuffer. Static hosts that can't send these
// headers (e.g. GitHub Pages) still work: the library falls back to
// transferring buffers between the worker and the main thread.
const crossOriginIsolation = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
    root: './resources',
    publicDir: '.',
    base: './',
    build: {
        outDir: '../dist',
        // outDir is outside the Vite root, so it isn't emptied by default;
        // stale hashed assets would otherwise pile up in the deployed demo.
        emptyOutDir: true,
        sourcemap: true,
        minify: true,
        rollupOptions: {
            input: {
                main: resolve(import.meta.dirname, 'resources/index.html'),
                stress: resolve(import.meta.dirname, 'resources/stress.html'),
            },
        },
    },
    resolve: {
        alias: {
            'three-particles': resolve(
                import.meta.dirname,
                '../three-particles/dist',
            ),
            '/src': resolve(import.meta.dirname, 'src'),
        },
    },
    server: {
        open: true,
        headers: crossOriginIsolation,
    },
    preview: {
        headers: crossOriginIsolation,
    },
})
