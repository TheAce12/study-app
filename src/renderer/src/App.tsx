import { useCallback, useEffect, useRef, useState } from 'react'
import { StudyPage } from './pages/StudyPage'
import { HistoryPage } from './pages/HistoryPage'
import { StatsPage } from './pages/StatsPage'
import { SettingsPage } from './pages/SettingsPage'
import { CodePage } from './pages/CodePage'
import { MistakesPage } from './pages/MistakesPage'
import { ReviewPage } from './pages/ReviewPage'
import { PlannerPage } from './pages/PlannerPage'
import { MockPage } from './pages/MockPage'
import { FormulasPage } from './pages/FormulasPage'
import { AlgorithmsPage } from './pages/AlgorithmsPage'
import { LibraryPage } from './pages/LibraryPage'
import { api } from './lib/api'
import { CardDetail } from './components/CardDetail'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Icon } from './components/Icon'
import appIcon from '../../../build/icon.png'
import { useLive, useNow, fmtDuration, elapsedOf } from './lib/hooks'

type Page = 'study' | 'review' | 'planner' | 'mock' | 'library' | 'code' | 'algos' | 'history' | 'mistakes' | 'formulas' | 'stats' | 'settings'

export default function App() {
  const [page, setPage] = useState<Page>('study')
  const [sessionId, setSessionId] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [active] = useLive(() => window.api.getActiveSession(), [], null)
  const [due] = useLive(() => api.review.dueCount(), [], 0)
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
      const inputs: { path?: string; bytes?: Uint8Array; name?: string }[] = []
      for (const f of files) {
        const path = window.api.pathForFile(f)
        if (path && await window.api.call<boolean>('isDirectory', path)) {
          // A folder: queue all its PDFs and images (Sessions page shows the progress).
          try { await api.batch.import(path); setPage('history') } catch (err) { showError(err) }
          continue
        }
        inputs.push(path ? { path } : { bytes: new Uint8Array(await f.arrayBuffer()), name: f.name })
      }
      if (inputs.length) addFiles(inputs)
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

  // Any page can open a card's sheet (mistakes, search, review...): openCard() in lib/api.
  const [sheet, setSheet] = useState<number | null>(null)
  useEffect(() => {
    const open = (e: Event): void => setSheet((e as CustomEvent<{ cardId: number }>).detail.cardId)
    window.addEventListener('open-card', open)
    return () => window.removeEventListener('open-card', open)
  }, [])
  // Quick capture (global hotkey) added a file: show its session.
  useEffect(() => window.api.on<number>('capture-added', (id) => { setSessionId(id); setPage('study') }), [])

  const nav: [Page, string, string][] = [
    ['study', 'Study', 'study'], ['review', 'Review', 'review'], ['planner', 'Planner', 'planner'], ['mock', 'Mock test', 'mock'], ['library', 'Past papers', 'library'],
    ['code', 'Code', 'code'], ['algos', 'Algorithms', 'algos'], ['history', 'Sessions', 'history'], ['mistakes', 'Mistakes', 'mistakes'], ['formulas', 'Formulas', 'formulas'],
    ['stats', 'Stats', 'stats'], ['settings', 'Settings', 'settings']
  ]

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-top drag">
          <img className="brand-icon" src={appIcon} alt="" />
          <span className="brand-name">Study</span>
        </div>
        <nav className="nav-list">
          {nav.map(([p, label, icon]) => (
            <button key={p} className={`nav ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>
              <Icon name={icon} size={18} />
              <span>{label}</span>
              {p === 'review' && due > 0 && <span className="nav-badge">{due}</span>}
            </button>
          ))}
        </nav>
        <div className="grow" />
        {active && (
          <button className="running-pill" onClick={() => { setSessionId(active.id); setPage('study') }} title="Running session">
            <span className="dot" />
            <span className="running-name">{active.subject_name ?? 'Session'}</span>
            <span className="running-time">{fmtDuration(elapsedOf(active, now))}</span>
          </button>
        )}
      </aside>
      <main className="main">
        <div className="titlebar drag" />
        <div className="main-scroll" key={page}>
        <ErrorBoundary resetKey={`${page}-${sessionId}`}>
          {page === 'study' && <StudyPage sessionId={sessionId} setSessionId={setSessionId} onPick={pick} onError={showError} />}
          {page === 'history' && <HistoryPage open={(id) => { setSessionId(id); setPage('study') }} onError={showError} />}
          {page === 'stats' && <StatsPage />}
          {page === 'code' && <CodePage />}
          {page === 'algos' && <AlgorithmsPage onError={showError} />}
          {page === 'library' && <LibraryPage onError={showError} open={(id) => { setSessionId(id); setPage('study') }} />}
          {page === 'settings' && <SettingsPage />}
          {page === 'mistakes' && <MistakesPage onError={showError} />}
          {page === 'review' && <ReviewPage onError={showError} />}
          {page === 'planner' && <PlannerPage onError={showError} go={setPage} />}
          {page === 'mock' && <MockPage onError={showError} />}
          {page === 'formulas' && <FormulasPage onError={showError} />}
        </ErrorBoundary>
        </div>
      </main>
      {sheet !== null && <CardDetail cardId={sheet} onClose={() => setSheet(null)} onError={showError} />}
      {dragging && (
        <div className="drop-overlay">
          <div className="drop-card"><Icon name="upload" size={40} /><span>Drop PDFs or images to add them to the session</span></div>
        </div>
      )}
      {toast && <div className="toast" onClick={() => setToast(null)}><Icon name="warning" size={18} /><span>{toast}</span></div>}
    </div>
  )
}
