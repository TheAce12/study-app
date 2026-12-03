import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { Icon } from './Icon'

const MODELS = [
  { id: 'onnx-community/whisper-small', name: 'Small', size: 'about 250 MB', note: 'better for Romanian (recommended)' },
  { id: 'onnx-community/whisper-base', name: 'Base', size: 'about 80 MB', note: 'faster, less accurate' }
]

type Stage = 'pick' | 'consent' | 'loading' | 'transcribing' | 'saving' | 'error'

/** Decodes any audio Chromium can play to 16 kHz mono (what Whisper expects). */
async function decode(file: File): Promise<Float32Array> {
  const ctx = new AudioContext({ sampleRate: 16000 })
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer())
    if (buf.numberOfChannels === 1) return buf.getChannelData(0).slice()
    const out = new Float32Array(buf.length)
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch)
      for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels
    }
    return out
  } finally {
    void ctx.close()
  }
}

const mb = (b: number): string => `${Math.round(b / 1048576)} MB`

/**
 * Lecture audio -> transcript (local Whisper, after a one-time model download the student agrees to)
 * -> summary and study cards (AI) in the running session.
 */
export function LectureAudio({ onClose, onError }: { onClose: () => void; onError: (e: unknown) => void }) {
  const [stage, setStage] = useState<Stage>('pick')
  const [file, setFile] = useState<File | null>(null)
  const [audio, setAudio] = useState<Float32Array | null>(null)
  const [model, setModel] = useState<string>('')
  const [language, setLanguage] = useState('romanian')
  const [download, setDownload] = useState<{ loaded: number; total: number }>({ loaded: 0, total: 0 })
  const [done, setDone] = useState(0)
  const [preview, setPreview] = useState('')
  const [message, setMessage] = useState('')
  const worker = useRef<Worker | null>(null)
  const files = useRef(new Map<string, { loaded: number; total: number }>())

  useEffect(() => {
    window.api.getSettings().then((s) => setModel(s.whisperModel ?? ''))
    return () => worker.current?.terminate()
  }, [])

  const pickFile = async (f: File | undefined): Promise<void> => {
    if (!f) return
    setFile(f)
    setMessage('Reading the audio…')
    try {
      const a = await decode(f)
      if (a.length > 16000 * 3 * 3600) throw new Error('The recording is longer than 3 hours; split it first.')
      setAudio(a)
      setMessage('')
      setStage(model ? 'loading' : 'consent')
      if (model) start(model, a)
    } catch (e) {
      setMessage('')
      onError(e instanceof Error && /decode/i.test(e.message) ? new Error('This audio format cannot be read. Use MP3, M4A, WAV, OGG or WEBM.') : e)
    }
  }

  const start = (m: string, a: Float32Array): void => {
    setStage('loading')
    files.current.clear()
    const w = new Worker(new URL('../workers/whisper.worker.ts', import.meta.url), { type: 'module' })
    worker.current = w
    w.onmessage = async (e: MessageEvent): Promise<void> => {
      const d = e.data as { type: string; file?: string; loaded?: number; total?: number; status?: string; done?: number; text?: string; message?: string }
      if (d.type === 'progress' && d.file && d.total) {
        files.current.set(d.file, { loaded: d.loaded ?? 0, total: d.total })
        const all = [...files.current.values()]
        setDownload({ loaded: all.reduce((s, x) => s + x.loaded, 0), total: all.reduce((s, x) => s + x.total, 0) })
      } else if (d.type === 'ready') {
        if (!model) { await window.api.setSetting('whisperModel', m); setModel(m) }
        setStage('transcribing')
        w.postMessage({ type: 'run', audio: a, language: language === 'auto' ? null : language }, [a.buffer])
      } else if (d.type === 'partial') {
        setDone(d.done ?? 0)
        setPreview(d.text ?? '')
      } else if (d.type === 'done') {
        setStage('saving')
        try {
          await api.lecture(file?.name ?? 'lecture', d.text ?? '')
          w.terminate()
          onClose()
        } catch (err) {
          onError(err)
          setStage('error')
        }
      } else if (d.type === 'error') {
        setMessage(d.message ?? 'Unknown error')
        setStage('error')
        w.terminate()
      }
    }
    w.onerror = (ev) => { setMessage(ev.message || 'The speech worker failed to start'); setStage('error') }
    w.postMessage({ type: 'load', model: m })
  }

  const seconds = audio ? audio.length / 16000 : 0
  const length = seconds < 60 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && (stage === 'pick' || stage === 'consent' || stage === 'error') && onClose()}>
      <div className="modal lecture-modal">
        <div className="modal-head">
          <span className="kind material">Lecture</span>
          <h3>Lecture audio to study cards</h3>
          <div className="grow" />
          <button className="btn icon-btn" onClick={() => { worker.current?.terminate(); onClose() }} title="Close"><Icon name="close" size={16} /></button>
        </div>
        <div className="lecture-body">
          {stage === 'pick' && (
            <>
              <p className="muted">Pick a recording (MP3, M4A, WAV, OGG, WEBM). It is transcribed on this computer, then the AI turns the transcript into a summary and study cards in the running session.</p>
              <div className="row">
                <label className="btn primary file-btn">Choose recording…<input type="file" accept="audio/*,video/mp4,video/webm" onChange={(e) => pickFile(e.target.files?.[0])} /></label>
                <label className="inline-label">Language
                  <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                    <option value="romanian">Romanian</option><option value="english">English</option><option value="auto">Detect</option>
                  </select>
                </label>
              </div>
              {message && <div className="muted small"><span className="spinner" /> {message}</div>}
            </>
          )}
          {stage === 'consent' && (
            <>
              <p><b>{file?.name}</b> · {length}</p>
              <div className="status">
                <div><b>One-time download needed</b></div>
                <div className="small">Transcription uses OpenAI's Whisper speech model, running entirely on this computer. The model has to be downloaded once from <b>huggingface.co</b> and is then kept by the app. Nothing you record is uploaded; only the transcript text goes to Claude afterwards to make the cards.</div>
              </div>
              <div className="model-choice">
                {MODELS.map((m) => (
                  <button key={m.id} className="btn model-btn" onClick={() => audio && start(m.id, audio)}>
                    <b>Download {m.name}</b><span className="small muted">{m.size} · {m.note}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          {stage === 'loading' && (
            <>
              <p>{download.total && download.loaded < download.total ? <>Downloading the speech model… {mb(download.loaded)} of {mb(download.total)}</> : 'Loading the speech model…'}</p>
              <div className="progress"><div style={{ width: `${download.total ? (download.loaded / download.total) * 100 : 5}%` }} /></div>
            </>
          )}
          {stage === 'transcribing' && (
            <>
              <p>Transcribing {length} of audio… {Math.round(done * 100)}% <span className="muted small">(about real time or faster; keep the app open)</span></p>
              <div className="progress"><div style={{ width: `${Math.max(3, done * 100)}%` }} /></div>
              {preview && <pre className="transcript-preview">{preview.slice(-1200)}</pre>}
            </>
          )}
          {stage === 'saving' && <p><span className="spinner" /> Transcript ready. Sending it to the AI to make the summary and cards…</p>}
          {stage === 'error' && <div className="status bad small">Transcription failed: {message}</div>}
        </div>
      </div>
    </div>
  )
}
