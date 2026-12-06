# three-particles example

A Vite app demonstrating the `three-particles` library in a complete scene. It is also the [live demo](https://polyforest.github.io/three-particles/demo/) deployed to GitHub Pages; the demo page links to the stress test (`stress.html`).

## What it shows

| Effect                          | Render path                                                                                         |
| ------------------------------- | --------------------------------------------------------------------------------------------------- |
| `resources/fire.json`           | `PointsMaterial` → GPU point sprites with per-particle color, alpha, and sprite rotation            |
| `resources/mesh.json`           | geometry + lit material → instanced mesh cubes with per-instance transforms and shadows             |
| `resources/shader.json`         | a fragment-mode particle `ShaderMaterial` on point sprites                                          |
| `resources/firework-chain.json` | sub-emitters: a rocket bursts into sparks, some of which crackle into smaller bursts (three levels) |
| `resources/waterfall.json`      | sub-emitters: drops splash and mist where they cross y < 0 (a position trigger with `killParticle`) |

All effects load through `ParticleEffectLoader` and are added to the scene as `ParticleEffect` groups (a `THREE.Group` subclass), positioned like any other scene object. The render loop advances them with `update(delta)`, clamping the frame delta to avoid jumps after tab switches.

## Playback controls

| Key | Action                                                          |
| --- | --------------------------------------------------------------- |
| `P` | Pause / resume — stops calling `update()` while paused          |
| `R` | `rewind()` — all emitters return to their start                 |
| `S` | `stop(true)` — stop emitting; live particles finish their lives |
| `X` | `reset()` — immediate reset to the initial state                |

## Stress test: `stress.html`

A grid of emitters (64 by default) with a configurable total particle count, to see how the library's [worker + WebAssembly simulation](../../docs/USAGE.md#how-particles-are-simulated-a-web-worker-running-webassembly) holds up:

- **Particles slider** (10k–1M), **emitter count**, and **render path** (point sprites or instanced cubes).
- **Stats panel**: FPS; simulation updates per second (frames delivered by the worker, which can be lower than FPS when a step takes longer than a frame); the worker's step time; the main thread's `update()` time and whole frame time (`update()` + `render()`); and whether frames travel through SharedArrayBuffer or as transferred buffers. If the simulation can't run (no Worker or WebAssembly), the panel shows the error.

URL parameters set the initial state: `?particles=512000&emitters=64&render=mesh`.

The dev and preview servers send COOP/COEP headers, so the page is cross-origin isolated and frames use SharedArrayBuffer. On hosts without those headers (GitHub Pages) frames are transferred instead.

## Running it

From the repo root:

```bash
npm ci
npm run build   # the example aliases three-particles to ../three-particles/dist
```

Then, for hot reload during development:

```bash
cd packages/example
npx vite --host
```

Open <http://localhost:5173> (or <http://localhost:5173/stress.html> for the stress test). The dev server parses the Vite startup output for the actual port if 5173 is taken.

`npm run build` in this package emits to `packages/example/dist`. The GitHub Pages site is the repo-root `www/` folder: a hand-maintained landing page plus this app, copied into `www/demo/` by `npm run www` (the release workflow does the same before deploying). The demo is served at <https://polyforest.github.io/three-particles/demo/> and the stress test at <https://polyforest.github.io/three-particles/demo/stress.html>. To preview the site locally: `npm run www && npm run serve` from the repo root. The old `example.html` redirects to `demo/`.

See [docs/USAGE.md](../../docs/USAGE.md) for the full usage guide, including the effect JSON format.
