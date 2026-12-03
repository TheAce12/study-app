/**
 * Local speech-to-text (OpenAI Whisper via transformers.js, ONNX Runtime WebAssembly), off the UI thread.
 * The model is downloaded once from huggingface.co (only after the student agreed in the UI) and kept in
 * the app's cache; everything else runs on this computer. The ONNX runtime files ship with the app.
 *
 * Messages in:  {type: 'load', model} | {type: 'run', audio: Float32Array (16 kHz mono), language}
 * Messages out: {type: 'progress', ...} while downloading/loading, {type: 'ready'},
 *               {type: 'partial', done (0..1), text}, {type: 'done', text}, {type: 'error', message}
 */
import { env, pipeline } from '@huggingface/transformers'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'

env.allowLocalModels = false
env.useBrowserCache = true
const onnx = env.backends.onnx as unknown as { wasm: { wasmPaths: unknown; numThreads: number } }
onnx.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(mjsUrl, self.location.href).href }
onnx.wasm.numThreads = 1 // no SharedArrayBuffer in this window

type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string } | { text: string }[]>
let asr: Asr | null = null
let loaded = ''

const post = (m: unknown): void => (self as unknown as { postMessage(m: unknown): void }).postMessage(m)

self.onmessage = async (e: MessageEvent): Promise<void> => {
  const msg = e.data as { type: 'load'; model: string } | { type: 'run'; audio: Float32Array; language: string | null }
  try {
    if (msg.type === 'load') {
      if (!asr || loaded !== msg.model) {
        asr = (await pipeline('automatic-speech-recognition', msg.model, {
          dtype: 'q8',
          device: 'wasm',
          progress_callback: (p: unknown) => post({ type: 'progress', ...(p as object) })
        })) as unknown as Asr
        loaded = msg.model
      }
      post({ type: 'ready' })
      return
    }
    if (!asr) throw new Error('The speech model is not loaded')
    const audio = msg.audio
    const segment = 16000 * 300 // 5-minute pieces, so progress can be shown
    let text = ''
    for (let start = 0; start < audio.length; start += segment) {
      const piece = audio.subarray(start, Math.min(audio.length, start + segment))
      const out = await asr(piece, { language: msg.language, task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 })
      text += (Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text).trim() + '\n'
      post({ type: 'partial', done: Math.min(1, (start + segment) / audio.length), text })
    }
    post({ type: 'done', text: text.trim() })
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err) })
  }
}
