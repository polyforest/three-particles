# three-particles usage guide

A particle engine for [THREE.js](https://threejs.org). An effect is a JSON document describing emitters — points or instanced meshes — with their textures, materials, geometries, zones, and timelines. You load the JSON, wrap it in a `ParticleEffect`, add it to your scene, and advance it once per frame.

The library is ESM-only and expects `three` `>=0.186.1 <0.187.0` as a peer dependency. Everything below reflects the public API exported from `src/index.ts`.

- Installation
- Quick start
- Loading effects
- The `ParticleEffect` runtime
- How particles are simulated: a Web Worker running WebAssembly
- Effect JSON reference
- Textures in practice
- Materials and rendering paths
- Custom shaders
- Cleanup and lifetimes
- Known limitations
- The example app

## Installation

```bash
npm install three-particles
```

Peer range: `three >=0.186.1 <0.187.0`. Pin your `three` version inside that window — the library is tested against it, and the peer requirement is strict (note the upper bound is exclusive).

## Quick start

```ts
import { ParticleEffect, ParticleEffectLoader } from 'three-particles'

const loader = new ParticleEffectLoader()
const model = await loader.loadAsync('./fire.json')

const effect = new ParticleEffect(model)
scene.add(effect)

// Once per frame, with the frame delta in seconds:
effect.update(delta)
```

`ParticleEffect` extends `THREE.Group`, so it has a position, rotation, and scale like any other scene object. Moving the group moves the whole effect.

`fire.json` in the example app ([`packages/example/resources/fire.json`](../packages/example/resources/fire.json)) is a complete serialized effect and the reference file for the JSON format.

## Loading effects

`ParticleEffectLoader` is a standard `THREE.Loader`. The primary entry point is:

```ts
const model = await loader.loadAsync(url)
```

`loadAsync` fetches the JSON, parses it, and resolves with a `ParticleEffectModel`. Malformed JSON rejects the promise. Loading is async end to end: string-form textures, materials, and geometries referenced by URL are awaited before the promise resolves, so remote assets referenced by URL are guaranteed present at first render.

### Registries: materials, textures, geometries

An effect references assets by **id**, never inline. The loader resolves ids against merged registries, built in this order:

1. **External** registries you set on the loader — `setMaterials()`, `setTextures()`, `setGeometries()`.
2. **Bundled** registries inside the effect JSON's top-level `materials` / `textures` / `geometries` objects.

Bundled entries win over external ones on key collision. Each registry entry takes either a **blob** (a JSON description) or a **string** (a URL, fetched and awaited before load resolves). See the JSON reference below for the blob shapes.

The loader is pre-seeded with one default texture: a `radial` key holding a small canvas-generated radial gradient. Effects that reference `"radial"` (or use a `PointsMaterial` whose `map` is unset) work with zero setup.

### `setPath` and data URIs

`loader.setPath('./effects/')` prefixes every asset URL — including `data:` URIs, which it silently corrupts. If your effects bundle textures as data URIs, do not use `setPath`, or handle path joining yourself.

### Error behavior

- Corrupt values **throw at parse time**: unknown ease ids, timeline arrays with the wrong stride or non-increasing times, and emitters with more than one material.
- A material id an emitter references but that no registry defines resolves to `null` **silently**; the emitter renders untextured/unmaterialized.
- A texture id a material references but that no registry defines logs a `MaterialLoader: Undefined texture` warning and renders without the map.
- An unknown `propertyTimelines` property name warns once and does nothing.

## The `ParticleEffect` runtime

```ts
const effect = new ParticleEffect(model)
```

The particles are simulated in a Web Worker by a WebAssembly kernel; see [How particles are simulated](#how-particles-are-simulated-a-web-worker-running-webassembly) for what that requires.

| Member                  | Description                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `update(deltaSeconds)`  | Advances all emitters. Call once per frame with the real frame delta. Posts a step to the simulation worker and returns without waiting.                      |
| `rewind()`              | Rewinds all emitters to their start.                                                                                                                          |
| `stop(allowCompletion)` | Stops emission; with `true`, live particles finish their lives before the effect goes quiet.                                                                  |
| `reset()`               | Immediately resets all emitters and particles to their initial state.                                                                                         |
| `clone()`               | Returns a new `ParticleEffect` sharing the same model (and options) — cheap way to place a second copy of an effect.                                          |
| `dispose()`             | Releases the emitters' buffers and detaches the effect from its worker. The effect rebuilds them if updated again.                                            |
| `model`                 | The `ParticleEffectModel` this effect renders (readonly).                                                                                                     |
| `emittersNeedUpdate`    | Set `true` after changing the model — adding, removing **or editing** emitters (the worker simulates a copy); the change is picked up on the next `update()`. |
| `options`               | The `ParticleEffectOptions` passed to the constructor (readonly): `{ worker?: ParticleSimulationWorker }`.                                                    |
| `simulationStats`       | `{ stepMs, frames, sharedMemory }`: the worker's time for the last step, frames received so far, and whether frames arrive through SharedArrayBuffer.         |

Both render paths enable shadow casting/receiving by default and disable frustum culling, since particles can spread beyond any static bounding volume.

## How particles are simulated: a Web Worker running WebAssembly

Every `ParticleEffect` is simulated off the main thread: a module Web Worker runs the per-particle work (property timelines, integration, and writing the render buffers) in a small WebAssembly kernel and hands each frame back to the effect's emitter objects. The main thread only posts steps and uploads the finished buffers. There is no main-thread or JavaScript-only mode.

**Requirements.** Web Workers (module workers) and WebAssembly. There is no fallback: if either is unavailable, or the worker script fails to load, `effect.update()` throws an error saying what is missing. Rendering on the server (SSR) or in tests without a `Worker` global therefore needs a worker supplied through `createWorker` (see below), or no `update()` calls. A Content-Security-Policy must allow `'wasm-unsafe-eval'`.

**Loading the worker.** The worker is `simulationWorker.js`, a self-contained file shipped next to the library's `index.js`. The library starts it with `new Worker(new URL('./simulationWorker.js', import.meta.url), { type: 'module' })`, a pattern that Vite, webpack 5 and Parcel recognize and emit as a worker chunk. Loading the library from a CDN through an import map also works: browsers refuse cross-origin worker scripts, so the library then starts the worker from a same-origin `blob:` module that imports the CDN's `simulationWorker.js` (the CDN must send CORS headers, as unpkg and jsDelivr do; a CSP must allow `blob:` workers). Without such a bundler (or if your setup moves the file), create the worker yourself:

```ts
import { ParticleEffect, ParticleSimulationWorker } from 'three-particles'

const worker = new ParticleSimulationWorker({
    createWorker: () =>
        new Worker('/assets/simulationWorker.js', { type: 'module' }),
})
const effect = new ParticleEffect(model, { worker })
```

By default all effects share one worker, `ParticleSimulationWorker.shared`. Pass separate `ParticleSimulationWorker` instances to spread effects over several cores. `worker.terminate()` stops a worker; effects on it then throw on `update()`.

**One frame of latency.** `update(dT)` posts a step and returns immediately; the result is applied when the worker replies, so what is drawn trails the simulation by one update. Each effect keeps one step in flight: if the previous step is still running, `dT` accumulates into the next one, so simulated time keeps up with real time and the main thread never waits. If a step takes longer than a frame, rendering continues at full rate showing the latest finished step; `effect.simulationStats` shows the worker's step time and how many frames it has delivered.

**Cross-origin isolation is optional.** Frames normally come back as transferred (zero-copy) buffers that are handed back to the worker for reuse. On a [cross-origin isolated](https://developer.mozilla.org/docs/Web/API/Window/crossOriginIsolated) page — served with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` — the worker writes into double-buffered `SharedArrayBuffer`s instead. Both behave and perform alike; `simulationStats.sharedMemory` says which is in use, and `new ParticleSimulationWorker({ sharedMemory: false })` forces transfers.

**Editing a model.** The worker receives a copy of the model's simulation data (materials, textures and geometries stay on the main thread). After changing the model — not only adding or removing emitters, but editing their properties too — set `effect.emittersNeedUpdate = true` so the effect rebuilds on the next `update()`.

**Sub-emitters** run inside the worker too. Emitters with `subEmitters`, and the templates they spawn, use the library's JavaScript emitter simulation there (their triggers call back per particle into the sub-emitter system); all other emitters use the WebAssembly kernel. Both produce identical particles.

For measured speed-ups, see [PERFORMANCE.md](PERFORMANCE.md).

## Effect JSON reference

Top level — all fields optional:

| Field        | Shape                       | Notes                                                                                                                                                                                           |
| ------------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`    | `string`                    | Defaults `'1.0'`. Currently decorative — parsed but not validated.                                                                                                                              |
| `emitters`   | array                       | One entry per emitter.                                                                                                                                                                          |
| `materials`  | id → blob or URL            | Blobs are [three.js `MaterialLoader` JSON](https://threejs.org/docs/#api/en/loaders/MaterialLoader) (`type` + material properties). Texture slots reference texture ids, e.g. `"map": "spark"`. |
| `textures`   | id → blob, URL, or data URI | See [Textures in practice](#textures-in-practice).                                                                                                                                              |
| `geometries` | id → blob or URL            | Blobs are three.js `BufferGeometry` JSON (what `BufferGeometryLoader` parses).                                                                                                                  |

### Emitter

| Field                    | Type         | Default         | Description                                                                                                                       |
| ------------------------ | ------------ | --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `count`                  | number       | `100`           | Particle capacity.                                                                                                                |
| `enabled`                | boolean      | `true`          | Disabled emitters construct but render nothing.                                                                                   |
| `loops`                  | boolean      | `true`          | Whether the emitter restarts after completing.                                                                                    |
| `duration`               | object       | 10 s            | `{ duration, delayBefore, delayAfter }`, each a `RangeModel` in seconds: emission window, lead-in delay, and pause between loops. |
| `emissionRate`           | timeline     | 10/s            | Particles spawned per second. Timed against the emitter's duration by default.                                                    |
| `particleLifeExpectancy` | timeline     | —               | Per-particle lifetime in seconds, sampled when the particle spawns.                                                               |
| `spawn`                  | zone         | point at origin | Where particles appear.                                                                                                           |
| `rotateToOrientation`    | boolean      | `false`         | Adds the particle's orientation to its rendered rotation.                                                                         |
| `propertyTimelines`      | array        | `[]`            | Per-property animation curves — the heart of an effect.                                                                           |
| `geometry`               | id or `null` | `null`          | Key into the geometries registry. Only used by the mesh render path.                                                              |
| `material`               | id or array  | `null`          | Key (or keys) into the materials registry. Exactly one material is used; more than one throws at parse time.                      |
| `subEmitters`            | array        | `[]`            | Emitters to start at this emitter's particles when a trigger fires. See [Sub-emitters](#sub-emitters-chained-effects).            |
| `subEmitterMaxInstances` | number       | `32`            | For a sub-emitter template: the most instances that may run at once.                                                              |

### Ranges

`RangeModel` — `{ min, max, ease }`, all optional. Values are sampled between `min` and `max`; `ease` shapes the distribution and must be a valid [ease id](#easing-ids) (unknown ids throw at parse time). Omitting `max` pins the value to `min`.

### Timelines

A `TimelineModel` drives one property:

| Field                | Type               | Default   | Description                                                                                                                                                    |
| -------------------- | ------------------ | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `property`           | string             | `''`      | One of the [property ids](#property-ids), or `color`.                                                                                                          |
| `timeline`           | number[]           | `[]`      | Flat keyframes. Times are normalized 0–1 (clamped at both ends), strictly increasing.                                                                          |
| `useEmitterDuration` | boolean            | `false`   | `true` drives the curve over the emitter's duration; `false` over each particle's own lifespan. `emissionRate` and `particleLifeExpectancy` default to `true`. |
| `low`, `high`        | `RangeModel`       | see below | The value band the curve maps onto. `high` defaults to `low` when omitted.                                                                                     |
| `relative`           | boolean            | `false`   | `true` treats `high` as an offset from `low` instead of an absolute value.                                                                                     |
| `mode`               | `'set'` \| `'add'` | `'set'`   | `'add'` layers this timeline on top of the property's other timelines instead of replacing them. Only the velocity and heading-rate ids accept `'add'`.        |

Float properties use stride-2 keyframes — `[time, value, time, value, …]`. The resolved value each frame is:

```
value = curve(alpha) × (high − low) + low
```

where `alpha` is the normalized emitter or particle progress and `curve` is the piecewise-linear interpolation of the keyframes.

Multiple timelines may target the same property. With the default `mode: "set"` the last non-empty timeline wins each frame. A timeline with `mode: "add"` instead contributes its resolved value on top: the property receives the SET timeline's value (if any) plus the sum of every additive timeline's value at the same instant. Additive timelines track their curve — they never accumulate an integral across frames — and each keeps its own `low`/`high` draw. Supported ids: `xVel`, `yVel`, `zVel`, `orientationXVel`, `orientationYVel`, `orientationZVel`; any other property with `mode: "add"` throws at parse time.

A SET timeline with a single keyframe (`[time, value]`, or `[time, r, g, b]` for `color`) is constant, so it initializes its property instead of driving it: the particle samples it once, when it spawns, and never again. For a property nothing else changes this is the same as applying it every frame; for a property that velocity integration also moves, the property starts from that value and then evolves freely, e.g. a start heading on `orientationZ` that keeps turning under `orientationZVel` timelines. Per-frame `mode: "add"` timelines on the same property ride on top of the spawn value. A single-keyframe `mode: "add"` timeline is a constant contribution and still applies every frame. Timelines with two or more keyframes, and the emitter-level `emissionRate` and `particleLifeExpectancy`, always apply every frame.

The special `color` property uses stride-4 keyframes — `[time, r, g, b, …]` — with raw 0–1 channel values (not mapped through `low`/`high`). Control alpha with a separate `colorA` timeline. Wrong strides and non-increasing times throw at parse time.

### Property ids

Every id except `color` maps to one component of the particle's state:

| Ids                                                     | Drives                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------- |
| `x`, `y`, `z`                                           | Position (world units).                                                     |
| `xVel`, `yVel`, `zVel`                                  | Velocity, integrated into position every frame (units/s).                   |
| `scale`, `scaleX`, `scaleY`, `scaleZ`                   | Size (1 = original geometry/point size).                                    |
| `rotationX`, `rotationY`, `rotationZ`                   | Rotation (radians).                                                         |
| `rotationXVel`, `rotationYVel`, `rotationZVel`          | Angular velocity (rad/s).                                                   |
| `orientationX`, `orientationY`, `orientationZ`          | Facing direction (radians); used by `forwardVel` and `rotateToOrientation`. |
| `orientationXVel`, `orientationYVel`, `orientationZVel` | Orientation angular velocity (rad/s).                                       |
| `forwardVel`                                            | Speed along the particle's current facing direction (units/s).              |
| `colorR`, `colorG`, `colorB`, `colorA`                  | Tint channels (0–1).                                                        |
| `color`                                                 | RGB curve, stride-4 keyframes (see above).                                  |

Unknown ids warn once and no-op.

### Spawn zones

`spawn` — `{ type: 'point' | 'box' | 'ellipsoid', x, y, z, w, h, d, ease }`, all optional:

- `point` — all particles spawn at `(x, y, z)`.
- `box` — uniform in an axis-aligned box centered at `(x, y, z)` with full width/height/depth `(w, h, d)`.
- `ellipsoid` — uniform by volume in an ellipsoid centered at `(x, y, z)` with half-extents `(w/2, h/2, d/2)`.

`ease` shapes the distribution from the center toward the edge.

### Easing ids

`linear`, `quad`, `cubic`, `quart`, `quint`, `sine`, `circ`, `back`, `bounce` — each also available with an `In` / `Out` / `InOut` suffix (`cubicOut`, `sineInOut`, …). The plain name and its `In` variant behave identically.

`circleInverse` (no suffixes): steep at both ends and flat in the middle, so random values sampled through it bunch toward the middle of their range.

## Textures in practice

Three ways to get a texture into an effect:

```jsonc
{
    "textures": {
        // 1. External — set on the loader, referenced by key here:
        //    loader.setTextures({ spark: myTexture })
        //    (the external map is pre-seeded with "radial")

        // 2. String — URL or data URI, fetched and awaited:
        "spark": "./spark.png",
        "smoke": "data:image/png;base64,iVBORw0KGgo…",

        // 3. Blob — inline TextureJSON (three.js TextureLoader format):
        "ember": {
            "image": "data:image/png;base64,…",
            "colorSpace": "srgb",
            "wrapS": 1000,
            "wrapT": 1000,
        },
    },
}
```

Blob entries without an `image` field produce a blank texture. Do **not** paste `THREE.Texture.toJSON()` output — its `image` field is a uuid cross-reference, which this format would treat as a URL. The blob format is a deliberate subset: inline image strings only.

Practical notes:

- **Set `colorSpace` explicitly on color textures** (e.g. `"colorSpace": "srgb"`). There is no library-level default; without it, color textures are sampled as linear data and render washed out.
- **Data URIs work natively** and make an effect fully self-contained — but see the `setPath` caveat above.
- **Point sprites ignore texture transforms.** The `Points` render path patches the point-sprite shader for per-particle rotation and in doing so drops `map`'s uv transform and `alphaMap` support: `repeat`/`offset` on the texture and `alphaMap` on the material are inert for point sprites. The instanced-mesh path handles both normally.

## Materials and rendering paths

The renderer is chosen per emitter from the first material in its `material` id list:

- A `ShaderMaterial` with a `userData.particleShader` block uses the renderer its `render` field names (see [Custom shaders](#custom-shaders)).
- A `PointsMaterial` renders the emitter as `THREE.Points` — GPU point sprites with per-particle color (including alpha) and Z-axis sprite rotation via a patched shader.
- Anything else renders as an instanced mesh — per-instance matrices and RGB colors, real geometry and lighting, and stock three.js material behavior (including `alphaMap` and uv transforms).

Materials are plain three.js `MaterialLoader` JSON blobs. `fire.json` shows a textured additive-blended `PointsMaterial`; `mesh.json` shows a lit instanced mesh with a `cube` geometry.

### Batch point emitters

Use `ParticlePointBatch` when many effects share a model with standard
`PointsMaterial` emitters. Each combination of material object, render order
and layer mask takes one draw. Reuse the same parsed model across instances.
Separate parses keep their own materials, even when they share a JSON UUID.

```ts
import { Group } from 'three'
import { ParticleEffect, ParticlePointBatch } from 'three-particles'

const sources = new Group()
const fires = positions.map((position) => {
    const fire = new ParticleEffect(model)
    fire.position.copy(position)
    sources.add(fire)
    return fire
})
const batch = new ParticlePointBatch(sources)
scene.add(batch)

function update(dt: number) {
    sources.updateMatrixWorld()
    for (const fire of fires) fire.update(dt)
    batch.update(camera)
}
```

Keep the sources outside the rendered scene or hide the source root to avoid
drawing twice. Child visibility still applies. Call `batch.update(camera)`
after advancing the effects and before rendering. To fade a single emitter,
pass a second argument such as `points => opacityByEmitter.get(points) ?? 1`.
The batch follows additions, removals, transforms and worker buffer swaps.

This trades CPU copying for fewer draws. Translucent emitters are sorted by
origin within a batch. Use separate render orders for smoke and additive
flames. Use the regular path for objects that require interleaved transparency
with other scene objects, indexed geometry, custom shaders, meshes or shadows.
Dispose each effect as usual. `batch.dispose()` releases its own geometry and
leaves source materials and effects with their owners.

## Custom shaders

A `ShaderMaterial` whose JSON has a `userData.particleShader` block is a particle shader. The library feeds it per-particle data and a few uniforms, so a shader can react to each particle's color, age, and a stable random seed.

```json
"materials": {
    "glow": {
        "type": "ShaderMaterial",
        "uniforms": {
            "uHot": { "type": "c", "value": 16765578 },
            "uNoise": { "type": "t", "value": "noiseTex" }
        },
        "fragmentShader": "uniform vec3 uHot;\nuniform sampler2D uNoise;\nvoid main() {\n    float d = length(vUv - 0.5) * 2.0;\n    if (d > 1.0) discard;\n    gl_FragColor = vec4(uHot * vColor.rgb, (1.0 - d) * vColor.a * (1.0 - vAge));\n}\n",
        "userData": {
            "particleShader": { "mode": "fragment", "render": "points", "size": 0.35 }
        }
    }
}
```

`userData.particleShader` fields:

| Field     | Values                 | Default      | Meaning                                                                                                                  |
| --------- | ---------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `mode`    | `"fragment"`, `"full"` | `"fragment"` | Fragment mode: the library supplies the vertex shader and you write only the fragment shader. Full mode: you write both. |
| `render`  | `"points"`, `"mesh"`   | `"points"`   | Point sprites, or an instanced mesh using the emitter's `geometry`.                                                      |
| `size`    | number                 | `1`          | Points only: world-space point size at `scaleX = 1`.                                                                     |
| `library` | `{ id, revision }`     | none         | Provenance for editors that keep a shader library. Ignored at runtime.                                                   |

Unless the material JSON sets them, particle shaders default to `transparent: true`, additive blending, and `depthWrite: false`. Uniforms use three's `ShaderMaterial` JSON format (`c` color, `v2`/`v3`/`v4` vectors, `t` texture, plain numbers), and a `t` uniform's value is a key into the effect's `textures`. A `ShaderMaterial` without a `particleShader` block keeps the older behavior: rendered as an instanced mesh, with its shaders used as written.

### The contract

| Name                                | Kind      | Type    | Paths        | Fragment mode                      | Full mode       |
| ----------------------------------- | --------- | ------- | ------------ | ---------------------------------- | --------------- |
| `particleColor`                     | attribute | `vec4`  | points, mesh | as `vColor`                        | declare it      |
| `particleAge`                       | attribute | `float` | points, mesh | as `vAge`                          | declare it      |
| `particleLife`                      | attribute | `float` | points, mesh | as `vLife`                         | declare it      |
| `particleSeed`                      | attribute | `float` | points, mesh | as `vSeed`                         | declare it      |
| `particleSize`                      | attribute | `float` | points       | used by the supplied vertex shader | declare it      |
| `particleRotation`                  | attribute | `float` | points       | rotates `vUv`                      | declare it      |
| `uTime`                             | uniform   | `float` | points, mesh | declared for you                   | declare it      |
| `uEmitterAlpha`                     | uniform   | `float` | points, mesh | declared for you                   | declare it      |
| `uResolution`                       | uniform   | `vec2`  | points, mesh | declared for you                   | declare it      |
| `vUv`                               | varying   | `vec2`  | points, mesh | declared for you                   | n/a             |
| `PARTICLE_POINTS` / `PARTICLE_MESH` | define    |         | per path     | defined for you                    | defined for you |

- `particleColor` is the tint and alpha from the color timelines. On meshes this is the only way to get per-particle alpha; standard mesh materials still ignore it.
- `particleAge` is life / life expectancy (0 at spawn, 1 at death); `particleLife` is seconds since spawn.
- `particleSeed` is a value in `[0, 1)`, stable for a particle's life and different on each spawn.
- `uTime` is seconds the emitter has been updated since it was created or reset; `uEmitterAlpha` is the emitter's progress through its duration (0–1); `uResolution` is the drawing buffer size in device pixels.
- On points, `vUv` is the sprite coordinate rotated by the particle's rotation, matching how `PointsMaterial` sprites rotate. On meshes it is the geometry's `uv`.

In fragment mode, don't redeclare the names the library declares for you (`vUv`, `vColor`, `vAge`, `vLife`, `vSeed`, `uTime`, `uEmitterAlpha`, `uResolution`); declare your own uniforms as usual. Three's usual shader prelude (`#include` chunks, `modelViewMatrix`, `projectionMatrix`, `position`, `uv`) is available in both modes.

In full mode the library only adds the render define: declare the attributes and uniforms you use, and on the mesh path apply `instanceMatrix` yourself (`modelViewMatrix * instanceMatrix * vec4(position, 1.0)`). For points, the supplied fragment-mode vertex shader sets `gl_PointSize = particleSize * (uResolution.y * 0.5) / -mvPosition.z`, like `PointsMaterial` with size attenuation.

`buildParticleShaderSources(settings, { vertexShader, fragmentShader })` returns the exact sources the library compiles, for editors that compile-check shaders; `particleFragmentPrefixLines(settings)` says how many lines precede the authored fragment source, for mapping compile-error line numbers back. `PARTICLE_SHADER_CONTRACT` lists every name above.

The example app's `shader.json` is a fragment-mode points shader.

## Sub-emitters (chained effects)

An emitter can start other emitters of the same effect at its particles: a firework whose sparks each burst again, or waterfall drops that turn into splash and mist at the bottom. There is no collision; triggers are based on time or position.

```json
"subEmitters": [
    {
        "emitter": "splash",
        "trigger": { "type": "position", "axis": "y", "op": "<", "value": 0 },
        "probability": 0.5,
        "inheritVelocity": 0,
        "inheritColor": false,
        "killParticle": true
    }
]
```

| Trigger                                                      | Fires                                                                                                                                                                 |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ "type": "birth" }`                                        | When the parent particle spawns.                                                                                                                                      |
| `{ "type": "death" }`                                        | When the parent reaches the end of its life. A particle removed by `killParticle` does not also fire its death triggers.                                              |
| `{ "type": "age", "at": 0.5, "unit": "fraction" }`           | Once, when the parent's age reaches `at`: a fraction of its life (default) or, with `"unit": "seconds"`, seconds.                                                     |
| `{ "type": "position", "axis": "y", "op": "<", "value": 0 }` | Once, when the parent's position on `axis` is past `value`. `"space": "local"` (default) is the effect's local space; `"world"` applies the effect's world transform. |

| Field             | Default | Description                                                                                         |
| ----------------- | ------- | --------------------------------------------------------------------------------------------------- |
| `emitter`         | —       | The uuid of the template emitter.                                                                   |
| `probability`     | `1`     | Chance, 0–1, that a firing trigger spawns.                                                          |
| `inheritVelocity` | `0`     | Fraction, 0–1, of the parent's motion (velocity plus forward motion) added to every child particle. |
| `inheritColor`    | `false` | Multiply the children's color and alpha by the parent's at trigger time.                            |
| `killParticle`    | `false` | Age and position triggers only: remove the parent once its triggers have fired this frame.          |

How it runs:

- **Templates.** An emitter referenced by any `subEmitters` entry is a template. It never emits on its own; it runs only as instances started at a parent particle. Each instance plays the template's duration, emission rate and timelines once, on its own clock, even if the template has `loops: true`, and then returns to the pool. A disabled template disables its chain.
- **Several triggers in one frame.** Every trigger a particle crosses in a frame fires, so one line can spawn both a splash and a mist; `killParticle` removes the particle after they have all fired.
- **Chains.** Templates can have their own `subEmitters`, up to three levels (root → child → grandchild → great-grandchild). Unknown uuids, self-references, cycles and deeper chains throw at parse time.
- **Limits.** Each template keeps at most `subEmitterMaxInstances` instances alive; spawns past that are dropped (running instances always finish). Across the effect, live instances may reserve at most `MAX_SUB_EMITTER_PARTICLES` (20,000) particles, counting each instance at its template's `count`.
- **Rendering.** All instances of a template render through one `Points` or `InstancedMesh` with capacity `count × subEmitterMaxInstances`, so a chain costs one draw call per template regardless of how many instances are live. Custom particle shaders work on template emitters too; `uEmitterAlpha` there is the newest instance's emission progress.
- **Determinism.** Only a `probability` below 1 draws a random number, and effects without `subEmitters` run exactly as before.

A firework in three stages (abridged; `firework-chain.json` in the example app is complete):

```json
{
    "emitters": [
        {
            "uuid": "rocket",
            "count": 1,
            "subEmitters": [
                {
                    "emitter": "burst",
                    "trigger": { "type": "death" },
                    "inheritVelocity": 0.2
                }
            ]
        },
        {
            "uuid": "burst",
            "count": 60,
            "subEmitterMaxInstances": 4,
            "subEmitters": [
                {
                    "emitter": "crackle",
                    "trigger": { "type": "death" },
                    "probability": 0.3
                }
            ]
        },
        { "uuid": "crackle", "count": 10, "subEmitterMaxInstances": 64 }
    ]
}
```

A waterfall whose drops splash and mist at `y < 0` (`waterfall.json`):

```json
{
    "uuid": "drops",
    "subEmitters": [
        {
            "emitter": "splash",
            "trigger": {
                "type": "position",
                "axis": "y",
                "op": "<",
                "value": 0
            },
            "probability": 0.5,
            "killParticle": true
        },
        {
            "emitter": "mist",
            "trigger": {
                "type": "position",
                "axis": "y",
                "op": "<",
                "value": 0
            },
            "probability": 0.15
        }
    ]
}
```

For a burst, give the template a short `duration` (e.g. 0.15 s) with an `emissionRate` high enough to fill its `count` on the first frame. A random heading per particle comes from one-keyframe `orientationX`/`orientationZ` timelines with a wide `low` range, which are sampled once at spawn, pushed along by `forwardVel`.

## Cleanup and lifetimes

`ParticleEffect.dispose()` releases only what each effect owns: its emitters' own buffers and its sub-emitter pools. The library does not dispose textures, materials or shared geometries, because it cannot know which are shared between effects. When you discard an effect permanently, dispose what you know you own:

```ts
for (const texture of Object.values(model.textures)) texture.dispose()
for (const material of Object.values(model.materials)) material.dispose()
for (const geometry of Object.values(model.geometries)) geometry.dispose()
```

Textures, materials, and geometries created by the loader are fresh instances per parse (shared geometries are cloned per emitter where sharing would corrupt buffers), so disposing a loaded model's registries will not affect unrelated effects — but will affect other `ParticleEffect`s created from the _same_ model, including `clone()`s.

## Known limitations

- **No serializer.** Effects are loaded, not written; author them in [polyforest/particles-editor](https://github.com/polyforest/particles-editor) or by hand. `version` is not validated.
- **Blob textures are not awaited.** String-form textures block `loadAsync` until decoded; blob-form textures attach their image asynchronously, so a self-contained effect can render a frame before its texture decodes.
- **Point-sprite texture transforms** (`repeat`/`offset`/`alphaMap`) are inert, as described above.
- **No per-particle texture arrays or flipbooks** — one map per material.
- **`setPath` breaks `data:` URIs.**

## The example app

[`packages/example`](../packages/example) is a Vite app demonstrating the full runtime: a `Points`-path fire, a fragment-mode particle shader, an instanced-mesh emitter, and two sub-emitter effects (a chained firework and a waterfall that splashes) side by side, with keyboard playback controls (`P` pause, `R` rewind, `S` stop, `X` reset). Its second page, `stress.html`, is a stress test with a particle-count slider, emitter and render-path choices, and live timing stats. See its [README](../packages/example/README.md) for run instructions.
