# Performance

Since the worker + WebAssembly release, particles are simulated in a Web Worker by a WebAssembly kernel (see [USAGE.md](USAGE.md#how-particles-are-simulated-a-web-worker-running-webassembly)). This note compares it with the previous release, v0.22.0, which simulated in JavaScript on the main thread.

**Setup:** Apple M4 Max, macOS, Chrome 158 (headless, ANGLE Metal GPU), Node 24.4, measured 2026-12-06. The scene is the example's stress test: 64 point-sprite emitters, each particle carrying heading curves that drive `forwardVel`, plus velocity, scale, alpha, color and spin timelines (`packages/example/src/stress/stressEffect.ts`).

## Summary

The kernel computes the same particles as the old JavaScript simulation; the test suite checks this value for value. The speed-up comes from two changes:

- **The simulation is roughly 3–5× faster.** In Chrome a worker step takes about 2.8–3.5× less time than v0.22.0's main-thread `update()`. Measured alone in Node, it is 3.8–4.8× faster: about 55 ns per particle per frame, down from about 250 ns.
- **The main thread does almost no particle work.** It spends about 0.2–0.4 ms per frame on particles, at any particle count.

| Browser, 60 Hz display          | v0.22.0: FPS | v0.22.0: main thread ms/frame | Now: FPS | Now: main thread ms/frame | Now: worker ms/step | Now: sim steps/s |
| ------------------------------- | -----------: | ----------------------------: | -------: | ------------------------: | ------------------: | ---------------: |
| 32k particles, points           |           60 |                           6.4 |       60 |                      0.35 |                 3.8 |               60 |
| 128k particles, points          |           46 |                          21.5 |       60 |                      0.35 |                 7.6 |               60 |
| 128k particles, instanced cubes |           39 |                          25.8 |       60 |                      0.37 |                 9.0 |               60 |
| 512k particles, points          |           11 |                          93.7 |       60 |                      0.31 |                26.5 |               30 |

At 512k particles a worker step takes longer than a 60 Hz frame. Rendering stays at 60 FPS and shows the latest finished step, so the simulation itself updates 30 times a second.

| Node, simulation only (ms/frame) | v0.22.0 (JS) | Now (worker step) | Speed-up |
| -------------------------------- | -----------: | ----------------: | -------: |
| 28k live particles, points       |         7.00 |              1.58 |     4.4× |
| 113k live particles, points      |        28.42 |              6.23 |     4.6× |
| ~440k live particles, points     |       115.80 |             24.24 |     4.8× |
| 113k live particles, cubes       |        34.96 |              9.17 |     3.8× |

## Reproducing

```bash
npm ci && npm run build

# Worker step time in Node (the worker's code runs in-process)
cd packages/three-particles
npm run bench -- --emitters 64 --particles 2000          # also --render mesh, --frames, --warmup, --json

# In the browser
cd ../example
npx vite --port 5173                # open http://localhost:5173/stress.html?particles=128000
```

To get the v0.22.0 numbers, check out the `three-particles@0.22.0` tag and time `ParticleEffect.update()` on the same scene.
