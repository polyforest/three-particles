import { SIM_CORE_WASM_BASE64 } from './simCoreWasm.generated'

interface KernelExports {
    readonly memory: WebAssembly.Memory
    readonly __heap_base: WebAssembly.Global
    tp_update(
        records: number,
        alive: number,
        firstFree: number,
        count: number,
        stride: number,
        program: number,
        programLength: number,
        timelines: number,
        flags: number,
        outputs: number,
        shaderSize: number,
        dT: number,
        emitterAlpha: number,
    ): number
}

const PAGE = 65536

/**
 * One instance of the WebAssembly simulation kernel and its linear memory.
 * The JS side owns allocation (a first-fit free list above `__heap_base`);
 * the kernel only reads and writes through the pointers it is given.
 *
 * Typed-array views are recreated whenever the memory grows (growth
 * detaches the old buffer), so read them through the getters each time.
 */
export class SimCore {
    private readonly kernel: KernelExports
    private buffer: ArrayBuffer | null = null
    private _f64!: Float64Array
    private _f32!: Float32Array
    private _i32!: Int32Array
    private _u32!: Uint32Array
    private _u8!: Uint8Array
    private top: number
    /** Free blocks, sorted by address. */
    private readonly freeBlocks: { ptr: number; size: number }[] = []

    constructor(module: WebAssembly.Module) {
        const instance = new WebAssembly.Instance(module, {
            env: { js_sin: Math.sin, js_cos: Math.cos },
        })
        this.kernel = instance.exports as unknown as KernelExports
        this.top = align(this.kernel.__heap_base.value as number)
    }

    private refresh(): void {
        const buffer = this.kernel.memory.buffer
        if (buffer === this.buffer) return
        this.buffer = buffer
        this._f64 = new Float64Array(buffer)
        this._f32 = new Float32Array(buffer)
        this._i32 = new Int32Array(buffer)
        this._u32 = new Uint32Array(buffer)
        this._u8 = new Uint8Array(buffer)
    }

    get f64(): Float64Array {
        this.refresh()
        return this._f64
    }

    get f32(): Float32Array {
        this.refresh()
        return this._f32
    }

    get i32(): Int32Array {
        this.refresh()
        return this._i32
    }

    get u32(): Uint32Array {
        this.refresh()
        return this._u32
    }

    get u8(): Uint8Array {
        this.refresh()
        return this._u8
    }

    /** Allocates `bytes` (8-byte aligned, zero-filled); returns the address. */
    alloc(bytes: number): number {
        const size = align(Math.max(bytes, 8))
        let ptr = -1
        for (let i = 0; i < this.freeBlocks.length; i++) {
            const block = this.freeBlocks[i]
            if (block.size < size) continue
            ptr = block.ptr
            if (block.size === size) this.freeBlocks.splice(i, 1)
            else {
                block.ptr += size
                block.size -= size
            }
            break
        }
        if (ptr < 0) {
            ptr = this.top
            this.top += size
            const needed = this.top - this.kernel.memory.buffer.byteLength
            if (needed > 0) this.kernel.memory.grow(Math.ceil(needed / PAGE))
        }
        new Uint8Array(this.kernel.memory.buffer, ptr, size).fill(0)
        return ptr
    }

    /** Returns a block from {@link alloc} (same `bytes`). */
    free(ptr: number, bytes: number): void {
        const size = align(Math.max(bytes, 8))
        const blocks = this.freeBlocks
        let i = 0
        while (i < blocks.length && blocks[i].ptr < ptr) i++
        blocks.splice(i, 0, { ptr, size })
        // Merge with the next, then the previous neighbor.
        if (i + 1 < blocks.length && ptr + size === blocks[i + 1].ptr) {
            blocks[i].size += blocks[i + 1].size
            blocks.splice(i + 1, 1)
        }
        if (i > 0 && blocks[i - 1].ptr + blocks[i - 1].size === ptr) {
            blocks[i - 1].size += blocks[i].size
            blocks.splice(i, 1)
        }
        // A free block at the top just lowers the top.
        const last = blocks[blocks.length - 1]
        if (last.ptr + last.size === this.top) {
            this.top = last.ptr
            blocks.pop()
        }
    }

    update(
        records: number,
        alive: number,
        firstFree: number,
        count: number,
        stride: number,
        program: number,
        programLength: number,
        timelines: number,
        flags: number,
        outputs: number,
        shaderSize: number,
        dT: number,
        emitterAlpha: number,
    ): number {
        return this.kernel.tp_update(
            records,
            alive,
            firstFree,
            count,
            stride,
            program,
            programLength,
            timelines,
            flags,
            outputs,
            shaderSize,
            dT,
            emitterAlpha,
        )
    }
}

function align(bytes: number): number {
    return Math.ceil(bytes / 8) * 8
}

function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
}

let core: SimCore | undefined

/**
 * The kernel instance for this thread, compiled on first use. The module is
 * a few kilobytes, so it is compiled synchronously. Throws when WebAssembly
 * is unavailable or blocked (e.g. by a Content-Security-Policy without
 * `'wasm-unsafe-eval'`): the library has no non-wasm simulation.
 */
export function getSimCore(): SimCore {
    if (core) return core
    if (typeof WebAssembly !== 'object')
        throw new Error(
            'three-particles requires WebAssembly, which is not available here.',
        )
    try {
        core = new SimCore(
            new WebAssembly.Module(decodeBase64(SIM_CORE_WASM_BASE64)),
        )
    } catch (error) {
        // eslint-disable-next-line preserve-caught-error -- the ES2019 lib has no ErrorOptions; the message carries the cause.
        throw new Error(
            `three-particles could not compile its WebAssembly simulation (${String(error)}). A Content-Security-Policy must allow 'wasm-unsafe-eval'.`,
        )
    }
    return core
}
