import { useCallback, useEffect, useRef, useState } from 'react'
import { StudyPage } from './pages/StudyPage'
import { HistoryPage } from './pages/HistoryPage'
import { StatsPage } from './pages/StatsPage'
import { SettingsPage } from './pages/SettingsPage'
import { CodePage } from './pages/CodePage'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useLive, useNow, fmtDuration, elapsedOf } from './lib/hooks'

type Page = 'study' | 'code' | 'history' | 'stats' | 'settings'

export default function App() {
  const [page, setPage] = useState<Page>('study')
  const [sessionId, setSessionId] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [active] = useLive(() => window.api.getActiveSession(), [], null)
  const now = useNow(1000, !!active)

  // Show the running session by default.
  useEffect(() => {
    if (sessionId === null && active) setSessionId(active.id)
  }, [active, sessionId])

  // With no timer running, open the most recent session instead of an empty form, so the app never
  // looks like it lost your work. Only at startup: "+ New" afterwards still shows the empty form.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    Promise.all([window.api.getActiveSession(), window.api.listSessions('')]).then(([running, all]) => {
      if (!running && all.length) setSessionId((cur) => cur ?? all[0].id)
    }).catch(() => {})
  }, [])

  const showError = (e: unknown): void => {
    const msg = String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    setToast(msg)
    setTimeout(() => setToast(null), 6000)
  }

  const addFiles = useCallback(async (inputs: { path?: string; bytes?: Uint8Array; name?: string }[]) => {
    for (const input of inputs) {
      try {
        const r = await window.api.addFile({ sessionId, ...input })
        setSessionId(r.sessionId)
        setPage('study')
      } catch (e) {
        showError(e)
      }
    }
  }, [sessionId])

  // Paste a screenshot anywhere (Ctrl+V with an image on the clipboard).
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent): Promise<void> => {
      const files = [...(e.clipboardData?.items ?? [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean) as File[]
      const usable = files.filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf')
      if (!usable.length) return
      e.preventDefault()
      const inputs = await Promise.all(usable.map(async (f) => {
        const path = window.api.pathForFile(f)
        if (path) return { path }
        const ext = f.type === 'application/pdf' ? 'pdf' : f.type.split('/')[1] || 'png'
        return { bytes: new Uint8Array(await f.arrayBuffer()), name: `screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}` }
      }))
      addFiles(inputs)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addFiles])

  // Drag & drop files anywhere in the window.
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
    const enter = (e: DragEvent): void => { if (hasFiles(e)) { depth++; setDragging(true) } }
    const leave = (e: DragEvent): void => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDragging(false) } }
    const over = (e: DragEvent): void => { if (hasFiles(e)) e.preventDefault() }
    const drop = async (e: DragEvent): Promise<void> => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      const files = [...(e.dataTransfer?.files ?? [])]
      const inputs = await Promise.all(files.map(async (f) => {
        const path = window.api.pathForFile(f)
        return path ? { path } : { bytes: new Uint8Array(await f.arrayBuffer()), name: f.name }
      }))
      addFiles(inputs)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [addFiles])

  const pick = async (): Promise<void> => {
    const paths = await window.api.pickFiles()
    addFiles(paths.map((path) => ({ path })))
  }

  const nav: [Page, string][] = [['study', 'Study'], ['code', 'Code'], ['history', 'Sessions'], ['stats', 'Stats'], ['settings', 'Settings']]

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">Study</div>
        {nav.map(([p, label]) => (
          <button key={p} className={`nav ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{label}</button>
        ))}
        <div className="grow" />
        {active && (
          <button className="running-pill" onClick={() => { setSessionId(active.id); setPage('study') }} title="Running session">
            <span className="dot" /> {active.subject_name ?? 'Session'} · {fmtDuration(elapsedOf(active, now))}
          </button>
        )}
      </aside>
      <main className="main">
        <ErrorBoundary resetKey={`${page}-${sessionId}`}>
          {page === 'study' && <StudyPage sessionId={sessionId} setSessionId={setSessionId} onPick={pick} onError={showError} />}
          {page === 'history' && <HistoryPage open={(id) => { setSessionId(id); setPage('study') }} onError={showError} />}
          {page === 'stats' && <StatsPage />}
          {page === 'code' && <CodePage />}
          {page === 'settings' && <SettingsPage />}
        </ErrorBoundary>
      </main>
      {dragging && <div className="drop-overlay"><div>Drop PDFs or images to add them to the session</div></div>}
      {toast && <div className="toast" onClick={() => setToast(null)}>{toast}</div>}
    </div>
  )
}
