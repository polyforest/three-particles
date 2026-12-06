import {
    AdditiveBlending,
    AmbientLight,
    BoxGeometry,
    Color,
    DirectionalLight,
    MeshLambertMaterial,
    Object3D,
    PerspectiveCamera,
    PointsMaterial,
    Scene,
    Timer,
    WebGLRenderer,
} from 'three'
import {
    getDefaultRadial,
    ParticleEffect,
    ParticleEffectLoader,
} from 'three-particles'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import {
    createStressEffectJson,
    STRESS_GEOMETRY_ID,
    STRESS_MATERIAL_IDS,
    StressRenderPath,
} from './stressEffect'

// ---------------------------------------------------------------------------
// Settings (URL params override defaults)

const params = new URLSearchParams(location.search)
const settings = {
    particles: Number(params.get('particles') ?? 128000),
    emitters: Number(params.get('emitters') ?? 64),
    render: (params.get('render') ?? 'points') as StressRenderPath,
}

// ---------------------------------------------------------------------------
// Scene

const canvas = document.querySelector('#mainCanvas') as HTMLCanvasElement
const renderer = new WebGLRenderer({ canvas, antialias: false })
renderer.setClearColor(0x111111)
const scene = new Scene()
scene.background = new Color(0x111111)
const camera = new PerspectiveCamera(50, 1, 0.1, 200)
scene.add(new AmbientLight(0xffffff, 0.6))
const light = new DirectionalLight(0xffffff, 1.5)
light.position.set(3, 6, 2)
scene.add(light)
const controls = new OrbitControls(camera, renderer.domElement)

function onResize() {
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
}
window.addEventListener('resize', onResize)
onResize()

const loader = new ParticleEffectLoader()
loader.setMaterials({
    [STRESS_MATERIAL_IDS.points]: new PointsMaterial({
        size: 0.07,
        map: getDefaultRadial(),
        vertexColors: true,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
    }),
    [STRESS_MATERIAL_IDS.mesh]: new MeshLambertMaterial(),
})
loader.setGeometries({
    [STRESS_GEOMETRY_ID]: new BoxGeometry(0.04, 0.04, 0.04),
})

let effect: ParticleEffect | null = null
let buildId = 0

async function rebuild(): Promise<void> {
    const id = ++buildId
    const perEmitter = Math.max(
        1,
        Math.round(settings.particles / settings.emitters),
    )
    const model = await loader.parseAsync(
        createStressEffectJson({
            emitters: settings.emitters,
            particlesPerEmitter: perEmitter,
            render: settings.render,
        }),
    )
    if (id !== buildId) return
    if (effect) {
        scene.remove(effect)
        effect.dispose()
    }
    effect = new ParticleEffect(model)
    scene.add(effect)
    workerFramesAtStart = 0
    simRateStart = performance.now()
    const side = Math.ceil(Math.sqrt(settings.emitters)) * 1.4
    camera.position.set(0, side * 0.9, side * 1.25)
    controls.target.set(0, 0.6, 0)
    controls.update()
}

function liveParticles(): number {
    let n = 0
    effect?.traverse((o: Object3D) => {
        const e = o as any
        if (!e.isParticleEmitterObject) return
        n += e.isInstancedMesh ? e.count : e.geometry.drawRange.count
    })
    // Before the first frame arrives the draw range is unbounded.
    return Number.isFinite(n) ? n : 0
}

// ---------------------------------------------------------------------------
// Stats

class Rolling {
    private readonly values: number[] = []
    constructor(private readonly size = 60) {}
    push(v: number) {
        this.values.push(v)
        if (this.values.length > this.size) this.values.shift()
    }
    get mean(): number {
        if (this.values.length === 0) return 0
        return this.values.reduce((a, b) => a + b, 0) / this.values.length
    }
}

const updateStat = new Rolling()
const frameStat = new Rolling()
const workerStat = new Rolling()
let fps = 0
let fpsFrames = 0
let fpsStart = performance.now()
/** Simulation steps per second: frames the worker delivered. */
let simRate = 0
let workerFramesAtStart = 0
let simRateStart = performance.now()
let failure: string | null = null

const statsEl = document.querySelector('#stats') as HTMLDivElement
let statsTick = 0

function bar(ms: number): string {
    const pct = Math.min(100, (ms / 16.7) * 100)
    const color = ms < 8 ? '#48bb78' : ms < 16.7 ? '#ecc94b' : '#f56565'
    return `<div class="bar"><div style="width:${pct}%;background:${color}"></div></div>`
}

function row(label: string, value: string): string {
    return `<table><tr><td>${label}</td><td>${value}</td></tr></table>`
}

function drawStats(now: number) {
    if (failure) {
        statsEl.innerHTML = `<div style="color:#f56565">${failure}</div>`
        return
    }
    if (!effect) return
    const stats = effect.simulationStats
    if (now - simRateStart >= 1000) {
        simRate =
            ((stats.frames - workerFramesAtStart) * 1000) / (now - simRateStart)
        workerFramesAtStart = stats.frames
        simRateStart = now
    }
    workerStat.push(stats.stepMs)
    if (++statsTick % 10 !== 0) return
    statsEl.innerHTML = `
        <div class="big">${fps.toFixed(0)} FPS</div>
        ${row('particles', liveParticles().toLocaleString())}
        ${row('sim updates / s', simRate.toFixed(0))}
        ${row('sim in worker', `${workerStat.mean.toFixed(2)} ms`)}${bar(workerStat.mean)}
        ${row('main thread: update()', `${updateStat.mean.toFixed(2)} ms`)}${bar(updateStat.mean)}
        ${row('main thread: frame', `${frameStat.mean.toFixed(2)} ms`)}${bar(frameStat.mean)}
        <div class="note">${stats.sharedMemory ? 'SharedArrayBuffer frames' : 'transferred frames'}
        · main-thread frame = update() + render()</div>
    `
}

// ---------------------------------------------------------------------------
// Controls

const particlesEl = document.querySelector('#particles') as HTMLInputElement
const particlesLabel = document.querySelector(
    '#particlesLabel',
) as HTMLSpanElement
particlesEl.value = String(settings.particles)
particlesLabel.textContent = settings.particles.toLocaleString()
particlesEl.addEventListener('input', () => {
    particlesLabel.textContent = Number(particlesEl.value).toLocaleString()
})
particlesEl.addEventListener('change', () => {
    settings.particles = Number(particlesEl.value)
    void rebuild()
})

const emittersEl = document.querySelector('#emitters') as HTMLSelectElement
emittersEl.value = String(settings.emitters)
emittersEl.addEventListener('change', () => {
    settings.emitters = Number(emittersEl.value)
    void rebuild()
})

const renderEl = document.querySelector('#render') as HTMLSelectElement
renderEl.value = settings.render
renderEl.addEventListener('change', () => {
    settings.render = renderEl.value as StressRenderPath
    void rebuild()
})

const envEl = document.querySelector('#env') as HTMLDivElement
envEl.textContent = `crossOriginIsolated: ${String(
    (globalThis as any).crossOriginIsolated ?? false,
)}`

// Handle for debugging from the console.
;(window as any).__stress = {
    get effect() {
        return effect
    },
    settings,
}

// ---------------------------------------------------------------------------
// Loop

const timer = new Timer()
function render(time: DOMHighResTimeStamp) {
    timer.update(time)
    const dT = Math.min(timer.getDelta(), 0.1)
    controls.update()
    const t0 = performance.now()
    try {
        effect?.update(dT)
    } catch (error) {
        // No fallback: show why the simulation can't run.
        failure = String(error)
        renderer.setAnimationLoop(null)
        drawStats(t0)
        return
    }
    const t1 = performance.now()
    renderer.render(scene, camera)
    const t2 = performance.now()

    updateStat.push(t1 - t0)
    frameStat.push(t2 - t0)
    fpsFrames++
    if (t2 - fpsStart >= 1000) {
        fps = (fpsFrames * 1000) / (t2 - fpsStart)
        fpsFrames = 0
        fpsStart = t2
    }
    drawStats(t2)
}

void rebuild().then(() => renderer.setAnimationLoop(render))
