import type { ParticleEffectModel } from '../../model'
import type { EmitterRenderTarget, RenderBuffers } from '../renderTarget'

/** Main thread → worker. */
export type ToWorkerMessage =
    | {
          type: 'init'
          id: number
          /** The effect model without materials, geometries or textures. */
          model: ParticleEffectModel
          /** Per planned emitter (see planEmitters). */
          targets: EmitterRenderTarget[]
          capacities: number[]
          /**
           * Shared-memory mode: per emitter, two buffer sets backed by
           * SharedArrayBuffer; frame N is written to set N % 2.
           */
          shared: RenderBuffers[][] | null
      }
    | {
          type: 'step'
          id: number
          dt: number
          /** The effect's matrixWorld (world-space sub-emitter triggers). */
          matrixWorld: number[]
          /** Transfer mode: buffer sets the main thread is done with. */
          returned: (RenderBuffers | null)[] | null
      }
    | {
          type: 'control'
          id: number
          op: 'rewind' | 'stop' | 'reset'
          allowCompletion: boolean
      }
    | { type: 'dispose'; id: number }

/** Worker → main thread. */
export type FromWorkerMessage =
    | {
          type: 'frame'
          id: number
          /** Particles written per emitter; -1 = disabled, buffers untouched. */
          counts: number[]
          alphas: number[]
          /** Transfer mode: the filled buffers (null for count -1). */
          buffers: (RenderBuffers | null)[] | null
          /** Shared-memory mode: which buffer set holds this frame. */
          slot: number
          /** Worker time spent simulating this step. */
          stepMs: number
      }
    | { type: 'error'; id: number | null; message: string }

/** Collects the ArrayBuffers of buffer sets for a postMessage transfer list. */
export function transferablesOf(
    sets: readonly (RenderBuffers | null)[],
): ArrayBuffer[] {
    const out: ArrayBuffer[] = []
    for (const set of sets) {
        if (!set) continue
        for (const array of Object.values(set)) {
            const buffer = array.buffer
            if (buffer instanceof ArrayBuffer && buffer.byteLength > 0)
                out.push(buffer)
        }
    }
    return out
}
