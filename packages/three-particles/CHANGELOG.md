# Change Log

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

# [0.23.0](https://github.com/polyforest/three-particles/compare/three-particles%400.22.0...three-particles%400.23.0) (2026-12-06)

- feat!: simulate particles in a Web Worker with a WebAssembly kernel ([f021652](https://github.com/polyforest/three-particles/commit/f0216520f7bfaff7d7f58ee8f6e138b8fa731dc0))

### Bug Fixes

- **worker:** start the worker through a blob when loaded cross-origin ([c169088](https://github.com/polyforest/three-particles/commit/c169088e9bbca626e888591f434d6f61e8bd62fb))

### BREAKING CHANGES

- particles are simulated only in a Web Worker running
  WebAssembly, with no main-thread or JS-only fallback. update() throws
  without Workers/WebAssembly. simulationWorker.js must be served next to
  index.js, or supplied via `new ParticleSimulationWorker({ createWorker })`.
  Rendering trails the simulation by one update. Set emittersNeedUpdate
  after editing the model. ParticleEffect.subEmitterSystem is removed.
  Emitter objects no longer simulate: their constructor takes a capacity
  instead of a SubEmitterPool, and ParticleEmitterObject has only update,
  reset and dispose.

# Unreleased

### ⚠ BREAKING CHANGES

- **simulation:** particles are now simulated in a Web Worker by a WebAssembly kernel. This is the only simulation path; there is no main-thread or JavaScript-only mode, and no fallback.
    - `ParticleEffect.update()` throws if module Web Workers or WebAssembly are unavailable, if the worker script fails to load, or if a Content-Security-Policy blocks WebAssembly (it must allow `'wasm-unsafe-eval'`).
    - The worker file `dist/simulationWorker.js` must be served next to `index.js`. Vite, webpack 5 and Parcel pick it up automatically; otherwise pass `createWorker` to a `ParticleSimulationWorker` and give it to the effect: `new ParticleEffect(model, { worker })`.
    - Rendering trails the simulation by one `update()`.
    - The worker simulates a copy of the model: set `emittersNeedUpdate = true` after editing emitters, not only after adding or removing them.
    - `ParticleEffect.subEmitterSystem` is removed (the pools live in the worker).
    - Emitter objects (`ParticleEmitterPoints`, `ParticleEmitterInstancedMesh`) no longer simulate. Their second constructor argument is now a particle capacity instead of a `SubEmitterPool`. `ParticleEmitterObject` keeps only `update`, `reset` and `dispose` (`rewind`, `stop` and `setSubEmitterSink` are removed).

### Features

- **simulation:** 3–5× faster particle simulation, and almost no main-thread cost (about 0.3 ms per frame at any particle count). See `docs/PERFORMANCE.md`.
- `ParticleSimulationWorker` to configure the worker (`createWorker`, `sharedMemory`), and `ParticleEffect.simulationStats` (`stepMs`, `frames`, `sharedMemory`).
- On cross-origin isolated pages, frames are shared through SharedArrayBuffer instead of being transferred.
- Loading the library from a CDN through an import map works: the cross-origin worker script is started through a same-origin `blob:` module.

# [0.22.0](https://github.com/polyforest/three-particles/compare/three-particles%400.21.0...three-particles%400.22.0) (2026-09-27)

### Bug Fixes

- **sub-emitters:** fire every trigger crossed in a frame before a kill ([1a24abf](https://github.com/polyforest/three-particles/commit/1a24abfee8ae56c7308b7fea43d6859e754a0da6))

### Features

- **example:** chained firework and splashing waterfall effects ([431fa64](https://github.com/polyforest/three-particles/commit/431fa64870213a65c8c8c84f75255c3efacbee59))
- **model:** sub-emitter entries on emitters, validated as a graph ([ee7f378](https://github.com/polyforest/three-particles/commit/ee7f3786424b8452973d603295c7126738d07a43))
- **sub-emitters:** chain effects by starting emitters at particles ([c79807b](https://github.com/polyforest/three-particles/commit/c79807b5856dd4aa2810536c7cc89556bbac86b8))

# [0.21.0](https://github.com/polyforest/three-particles/compare/three-particles%400.20.0...three-particles%400.21.0) (2026-09-27)

### Features

- **shaders:** custom particle ShaderMaterials with a per-particle data contract ([#79](https://github.com/polyforest/three-particles/issues/79)) ([ec983e2](https://github.com/polyforest/three-particles/commit/ec983e23351377672c48230c60069611e8142a32))

# [0.20.0](https://github.com/polyforest/three-particles/compare/three-particles%400.19.0...three-particles%400.20.0) (2026-09-27)

- feat(timelines)!: single-keyframe SET timelines apply once at spawn ([edaf2c4](https://github.com/polyforest/three-particles/commit/edaf2c44cb0d7297890131ec77a8d966ffa97999))

### BREAKING CHANGES

- the applyAtSpawn timeline field is removed. A stray
  applyAtSpawn key in effect JSON is ignored; give a timeline a single
  keyframe to set a property's starting value.

# [0.19.0](https://github.com/polyforest/three-particles/compare/three-particles%400.18.0...three-particles%400.19.0) (2026-09-27)

### Features

- **timelines:** spawn-only timeline application ([#74](https://github.com/polyforest/three-particles/issues/74)) ([416cc0a](https://github.com/polyforest/three-particles/commit/416cc0a923113c5278b2325cdcb0d5832e34333a))

# [0.18.0](https://github.com/polyforest/three-particles/compare/three-particles%400.17.3...three-particles%400.18.0) (2026-09-26)

### Features

- **timelines:** additive timeline mode ([#71](https://github.com/polyforest/three-particles/issues/71)) ([fbad2c7](https://github.com/polyforest/three-particles/commit/fbad2c727e1f5087d4a5d811a7543baa81291e5f))

## [0.17.3](https://github.com/polyforest/three-particles/compare/three-particles%400.17.2...three-particles%400.17.3) (2026-09-26)

**Note:** Version bump only for package three-particles

## [0.17.2](https://github.com/polyforest/three-particles/compare/three-particles%400.17.1...three-particles%400.17.2) (2026-09-25)

**Note:** Version bump only for package three-particles

## [0.17.1](https://github.com/polyforest/three-particles/compare/three-particles@0.17.0...three-particles@0.17.1) (2026-09-24)

**Note:** Version bump only for package three-particles

# [0.17.0](https://github.com/polyforest/three-particles/compare/three-particles@0.15.2...three-particles@0.17.0) (2026-09-24)

- feat!: support three 0.186.1 and widen the published peer range (#59) ([b52cfa7](https://github.com/polyforest/three-particles/commit/b52cfa75b81ac7388a6ecf687fc00fabe81ab0f6)), closes [#59](https://github.com/polyforest/three-particles/issues/59)

### BREAKING CHANGES

- peerDependencies.three is now >=0.186.1 <0.187.0;
  consumers on three 0.181.x must upgrade.

Co-authored-by: Nicholas Bilyk <nbilyk@gmail.com>

- chore: migrate example to Timer

Clock is deprecated as of three r183; the render loop now drives Timer
per frame (update() then getDelta()) and passes the rAF timestamp
through. Behavior is unchanged, including the 0.1s delta cap.

Co-authored-by: Nicholas Bilyk <nbilyk@gmail.com>

# [0.16.0](https://github.com/polyforest/three-particles/compare/three-particles@0.15.2...three-particles@0.16.0) (2026-09-24)

- feat!: support three 0.186.1 and widen the published peer range (#59) ([b52cfa7](https://github.com/polyforest/three-particles/commit/b52cfa75b81ac7388a6ecf687fc00fabe81ab0f6)), closes [#59](https://github.com/polyforest/three-particles/issues/59)

### BREAKING CHANGES

- peerDependencies.three is now >=0.186.1 <0.187.0;
  consumers on three 0.181.x must upgrade.

Co-authored-by: Nicholas Bilyk <nbilyk@gmail.com>

- chore: migrate example to Timer

Clock is deprecated as of three r183; the render loop now drives Timer
per frame (update() then getDelta()) and passes the rAF timestamp
through. Behavior is unchanged, including the 0.1s delta cap.

Co-authored-by: Nicholas Bilyk <nbilyk@gmail.com>

## [0.15.2](https://github.com/polyforest/three-particles/compare/three-particles@0.15.1...three-particles@0.15.2) (2026-09-24)

### Bug Fixes

- emit TypeScript declarations in the published package build ([c8b7ce1](https://github.com/polyforest/three-particles/commit/c8b7ce1f7991cf71726fc4c2f76cbbbadbad560f))
- emitter geometry isolation, loader texture race, timeline validation (TP-4..TP-6) ([#49](https://github.com/polyforest/three-particles/issues/49)) ([d00c033](https://github.com/polyforest/three-particles/commit/d00c0339e2079b8279c14237c1ed0aba35a7835c))
- high-visibility rendering and loader error contract (TP-1..TP-3) ([#48](https://github.com/polyforest/three-particles/issues/48)) ([742027f](https://github.com/polyforest/three-particles/commit/742027f195286f65d8bbd344a7bdbb20f3e4dd02))
- parse-time hardening for zones, eases, and materials (TP-7..TP-12) ([#52](https://github.com/polyforest/three-particles/issues/52)) ([884a8f0](https://github.com/polyforest/three-particles/commit/884a8f001daab8029f80c2b4d50dedafaeb04d99))

## [0.15.1](https://github.com/polyforest/three-particles/compare/three-particles@0.15.0...three-particles@0.15.1) (2025-12-05)

**Note:** Version bump only for package three-particles

# [0.15.0](https://github.com/polyforest/three-particles/compare/three-particles@0.14.1...three-particles@0.15.0) (2025-12-05)

### Features

- add texture serialization ([7b4e655](https://github.com/polyforest/three-particles/commit/7b4e655f269b7de157ce3b8b5204884b2f87a207))

## [0.14.1](https://github.com/polyforest/three-particles/compare/three-particles@0.14.0...three-particles@0.14.1) (2025-12-04)

**Note:** Version bump only for package three-particles

# [0.14.0](https://github.com/polyforest/three-particles/compare/three-particles@0.13.0...three-particles@0.14.0) (2025-12-04)

### Features

- add z rotation support for emitter points ([4605702](https://github.com/polyforest/three-particles/commit/4605702f077fa5d567c1dbfc98c209b0adb1a713))

# [0.13.0](https://github.com/polyforest/three-particles/compare/three-particles@0.12.0...three-particles@0.13.0) (2025-12-01)

### Features

- **InstancedMesh:** add rotation for instanced mesh ([6000d62](https://github.com/polyforest/three-particles/commit/6000d62fae447a9846fe2b66d797e1f64370c285))

# [0.12.0](https://github.com/polyforest/three-particles/compare/three-particles@0.11.0...three-particles@0.12.0) (2025-11-09)

### Bug Fixes

- fix incorrect not zero check ([db9a743](https://github.com/polyforest/three-particles/commit/db9a7430061192c555fa7bbd3ce9b4d8d23ebb50))

### Features

- add support for bundled materials and geometries [wip] ([59b655f](https://github.com/polyforest/three-particles/commit/59b655f4a9394280ba1b932d513d1024c8982c07))
- instanced mesh wip ([2dd7052](https://github.com/polyforest/three-particles/commit/2dd705292532b1346cc023ba0d6ae4cd24873be3))

# [0.11.0](https://github.com/polyforest/three-particles/compare/three-particles@0.10.1...three-particles@0.11.0) (2025-11-08)

### Bug Fixes

- fix missing property check ([621cd11](https://github.com/polyforest/three-particles/commit/621cd1132aa9b64ec2c5f94afdc5e948fd324271))

### Features

- mesh material example ([2c1f5a1](https://github.com/polyforest/three-particles/commit/2c1f5a13be64d3b5ddd69085e852a78faa746e00))
- support bundled textures ([508c6c7](https://github.com/polyforest/three-particles/commit/508c6c7d5080f147f4b63f8307cc91e92fedd9af))

## [0.10.1](https://github.com/polyforest/three-particles/compare/three-particles@0.10.0...three-particles@0.10.1) (2025-09-30)

### Bug Fixes

- fix ellipsoid zone spawn ([c2b3842](https://github.com/polyforest/three-particles/commit/c2b384260ebef75902e26ddd3bb7d1ef87889873))
- fix toJSON in ParticleEffectModel when copied ([4fd314b](https://github.com/polyforest/three-particles/commit/4fd314bd6b5f522f9896179c63b970408248c756))

# [0.10.0](https://github.com/polyforest/three-particles/compare/three-particles@0.9.0...three-particles@0.10.0) (2025-09-29)

### Bug Fixes

- fix bounce easing ([1e99c7e](https://github.com/polyforest/three-particles/commit/1e99c7e42ff23c3e45fdad33481a11f0e8e8f4a9))

### Features

- add toJSON method on ParticleEffectModel ([7e6dd37](https://github.com/polyforest/three-particles/commit/7e6dd37bb7766d801b0a15114caa114c2d98c18d))

# [0.9.0](https://github.com/polyforest/three-particles/compare/three-particles@0.8.0...three-particles@0.9.0) (2025-09-28)

### Bug Fixes

- add uuid to ParticleEmitterModelJson ([caf2d03](https://github.com/polyforest/three-particles/commit/caf2d03e0298d8c03e10489c45c8f481dfe277d5))
- particleEffectModelToJson texture mapping ([64ce69f](https://github.com/polyforest/three-particles/commit/64ce69ff36389d3daf81ae6436756e387986e030))

### Features

- export all utils ([b190027](https://github.com/polyforest/three-particles/commit/b190027448cc5064b6f61729f133cd7eedfe7be1))

# [0.8.0](https://github.com/polyforest/three-particles/compare/three-particles@0.7.0...three-particles@0.8.0) (2025-09-24)

### Features

- export easing package ([ac4c9e7](https://github.com/polyforest/three-particles/commit/ac4c9e785891137529bf22dbcd1375830eae1d05))

# 0.7.0 (2025-09-21)

### Features

- add emitter name editing ([14b36bf](https://github.com/polyforest/three-particles/commit/14b36bf04fb75a51805e13571f7fa3342ba0dbc3))

### Reverts

- remove particle-editor ([65398f2](https://github.com/polyforest/three-particles/commit/65398f29466014aaf1fa02b2e85135a0c4525502))

# 0.6.0 (2025-09-20)

### Features

- scale particle state by tickTime ([9c13174](https://github.com/polyforest/three-particles/commit/9c131744321d498d6412c6e61e3fe21b23ca1b07))

# 0.5.0 (2025-08-30)

### Features

- \*Json types for sanitize model functions ([fc3521a](https://github.com/polyforest/three-particles/commit/fc3521aeb4d4da1da221870629764379ab83d4e2))
- `particle-editor` package with initial implementation ([68ebeeb](https://github.com/polyforest/three-particles/commit/68ebeeb6861644a3f207efecdaf6874a49c1ceab))

## 0.4.2 (2025-07-30)

## 0.4.1 (2025-04-05)

# 0.4.0 (2025-03-31)

### Features

- material loader ([9a8134d](https://github.com/polyforest/three-particles/commit/9a8134db43421c9ea6cc40d05ef33bbe875db5ce))
- **ParticleEffectLoader:** add loadParticleEffect utility ([2ae7f56](https://github.com/polyforest/three-particles/commit/2ae7f56dac326575cdfd765c144043c9b2698a52))

## 0.3.2 (2025-03-26)

# [0.6.0](https://github.com/polyforest/three-particles/compare/v0.5.0...v0.6.0) (2025-09-20)

### Features

- scale particle state by tickTime ([9c13174](https://github.com/polyforest/three-particles/commit/9c131744321d498d6412c6e61e3fe21b23ca1b07))

# [0.5.0](https://github.com/polyforest/three-particles/compare/v0.4.2...v0.5.0) (2025-08-30)

### Features

- \*Json types for sanitize model functions ([fc3521a](https://github.com/polyforest/three-particles/commit/fc3521aeb4d4da1da221870629764379ab83d4e2))
- `particle-editor` package with initial implementation ([68ebeeb](https://github.com/polyforest/three-particles/commit/68ebeeb6861644a3f207efecdaf6874a49c1ceab))

## [0.4.2](https://github.com/polyforest/three-particles/compare/v0.4.1...v0.4.2) (2025-07-30)

**Note:** Version bump only for package three-particles

## [0.4.1](https://github.com/polyforest/three-particles/compare/v0.4.0...v0.4.1) (2025-04-05)

**Note:** Version bump only for package three-particles

# [0.4.0](https://github.com/polyforest/three-particles/compare/v0.3.2...v0.4.0) (2025-03-31)

### Features

- material loader ([9a8134d](https://github.com/polyforest/three-particles/commit/9a8134db43421c9ea6cc40d05ef33bbe875db5ce))
- **ParticleEffectLoader:** add loadParticleEffect utility ([2ae7f56](https://github.com/polyforest/three-particles/commit/2ae7f56dac326575cdfd765c144043c9b2698a52))

## [0.3.2](https://github.com/polyforest/three-particles/compare/v0.1.13...v0.3.2) (2025-03-26)

**Note:** Version bump only for package three-particles

## [0.3.1](https://github.com/polyforest/three-particles/compare/v0.1.13...v0.3.1) (2025-03-26)

**Note:** Version bump only for package three-particles
