# three-particles

[![Build Status](https://github.com/polyforest/three-particles/workflows/CI/badge.svg)](https://github.com/polyforest/three-particles/actions)
[![NPM Package](https://img.shields.io/npm/v/three-particles)](https://www.npmjs.com/package/three-particles)
[![NPM Downloads](https://img.shields.io/npm/dw/three-particles)](https://www.npmtrends.com/three-particles)

A particle engine for [THREE.js](https://threejs.org). An effect is a JSON document describing emitters — points or instanced meshes — with their textures, zones, and timelines. Load one, add it to your scene as a `Group`, and call `update()` once per frame.

- **Docs and live demo:** <https://polyforest.github.io/three-particles/>
- **Author effects visually** in <https://particles.polyforest.com>, the companion editor for this library.

## Installation

```bash
npm install three-particles
```

The library is ESM-only and expects `three` `>=0.186.1 <0.187.0` as a peer dependency.

Particles are simulated off the main thread, in a Web Worker running a WebAssembly kernel, so the library needs module Web Workers and WebAssembly (there is no fallback). The worker file, `simulationWorker.js`, ships next to `index.js` and is picked up automatically by Vite, webpack 5 and Parcel; other setups pass `createWorker` to a `ParticleSimulationWorker`. Cross-origin isolation is optional (it lets frames use SharedArrayBuffer). See [How particles are simulated](https://github.com/polyforest/three-particles/blob/main/docs/USAGE.md#how-particles-are-simulated-a-web-worker-running-webassembly) and [PERFORMANCE.md](https://github.com/polyforest/three-particles/blob/main/docs/PERFORMANCE.md).

## Usage

```ts
import { ParticleEffect, ParticleEffectLoader } from 'three-particles'

const loader = new ParticleEffectLoader()
const model = await loader.loadAsync('./fire.json')

const effect = new ParticleEffect(model)
scene.add(effect)

// Once per frame, with the frame delta in seconds:
effect.update(delta)
```

`fire.json` is a serialized `ParticleEffectModel`. The example app in `packages/example` shows a complete scene with both render paths and playback controls, also deployed as the [live demo](https://polyforest.github.io/three-particles/).

## Documentation

- **[Usage guide](https://github.com/polyforest/three-particles/blob/main/docs/USAGE.md)** — installation, the effect JSON format (emitters, timelines, zones, eases), textures, materials and render paths, cleanup, and known limitations.
- **[Live demo](https://polyforest.github.io/three-particles/)** — the example app deployed to GitHub Pages; its [README](https://github.com/polyforest/three-particles/blob/main/packages/example/README.md) documents the playback controls.

## API overview

- `ParticleEffectLoader` — a standard `THREE.Loader` that fetches and parses an effect JSON file into a `ParticleEffectModel`.
- `ParticleEffect` — a `THREE.Group` wrapping the loaded model; add it to your scene and drive it with `update(deltaSeconds)`.
- `ParticleSimulationWorker` — the Web Worker that simulates effects; create one to choose how the worker script is loaded (see below).
- `model` — the `ParticleEffectModel` schema with `parse*` helpers and defaults, for building or modifying effects in code.
- `materialDefaults` — `createCircleGradientTexture()` and `getDefaultRadial()` for stock particle textures.

Type declarations ship with the package and are referenced by its `types` field.

## Development

The repo is a Lerna monorepo with two workspaces: the `three-particles` library and a private Vite example app.

| Command            | What it does                                      |
| ------------------ | ------------------------------------------------- |
| `npm ci`           | Install dependencies                              |
| `npm run build`    | Build both workspaces                             |
| `npm test`         | Jest unit tests for the library                   |
| `npm run lint`     | Prettier check + ESLint                           |
| `npm run validate` | build + lint + test — the same checks CI runs     |
| `npm run www`      | Build, then copy the example app into `www/demo/` |
| `npm run serve`    | Serve `www/` (the GitHub Pages site) locally      |

To hack on the example app with hot reload: `cd packages/example && npx vite --host`, then open <http://localhost:5173>.

## License

[Apache-2.0](LICENSE)
