import { useEffect, useMemo, useState } from 'react'
import type { LibraryPaper, LibraryState } from '@shared/types'
import { useLive } from '@/lib/hooks'
import { api, fmtWhen } from '@/lib/api'
import { Icon } from '@/components/Icon'

type Subject = LibraryPaper['subject']
type Profile = LibraryPaper['profile']
type Session = LibraryPaper['session']

const PROFILES: [Profile, string][] = [['mate-info', 'Mate-Info'], ['st-nat', 'Științe ale naturii'], ['tehnologic', 'Tehnologic'], ['pedagogic', 'Pedagogic']]
const SESSIONS: [Session, string][] = [
  ['sesiunea_iunie_iulie', 'June–July'], ['rezerva', 'Reserve'], ['sesiunea_august', 'August'], ['sesiunea_speciala', 'Special'],
  ['simulare', 'Simulation'], ['model', 'Model'], ['test_antrenament', 'Training test']
]
const SESSION_RO: Record<Session, string> = {
  sesiunea_iunie_iulie: 'Sesiunea iunie–iulie', rezerva: 'Rezervă', sesiunea_august: 'Sesiunea august', sesiunea_speciala: 'Sesiunea specială',
  simulare: 'Simulare', model: 'Model', test_antrenament: 'Teste de antrenament'
}
const SITE: Record<string, string> = { 'pro-matematica': 'pro-matematica.ro', subiectebac: 'subiectebac.ro', pbinfo: 'pbinfo.ro' }

function paperName(p: LibraryPaper): string {
  if (p.session === 'simulare') return `Simulare clasa a ${p.detail || 'XII'}-a`
  if (p.session === 'model') return 'Modelul de subiect'
  const v = `Varianta ${p.variant}`
  return p.session === 'rezerva' && p.detail ? `${v} · rezerva sesiunii din ${p.detail}` : p.session === 'test_antrenament' ? `Testul ${p.variant}` : v
}

/** Past BAC papers from the web: pick one, and it is downloaded with its barem into a new session. */
export function LibraryPage({ onError, open }: { onError: (e: unknown) => void; open: (sessionId: number) => void }) {
  const [state, reload] = useLive(() => api.library.state(), [], null as LibraryState | null)
  const [subject, setSubject] = useState<Subject>('matematica')
  const [profile, setProfile] = useState<Profile>('mate-info')
  const [year, setYear] = useState<number | 0>(0)
  const [sessions, setSessions] = useState<Session[]>([])
  const [todo, setTodo] = useState(false)
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [refreshing, setRefreshing] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  useEffect(() => {
    window.api.getSettings().then((s) => {
      if (s.library_subject === 'matematica' || s.library_subject === 'informatica') setSubject(s.library_subject)
      if (PROFILES.some(([p]) => p === s.library_profile)) setProfile(s.library_profile as Profile)
    })
  }, [])
  useEffect(() => window.api.on<{ done: number; total: number }>('library-progress', setProgress), [])
  const remember = (key: string, v: string): void => { window.api.setSetting(key, v) }

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    setProgress(null)
    try {
      const r = await api.library.refresh()
      if (r.failed) onError(`${r.failed} of ${r.pages} pages could not be read; the catalog kept what it had for them. Try again later.`)
    } catch (e) {
      onError(e)
    } finally {
      setRefreshing(false)
      reload()
    }
  }

  const take = async (p: LibraryPaper, force = false): Promise<void> => {
    setBusy((b) => new Set(b).add(p.key))
    try {
      const r = await api.library.import(p.key, force)
      open(r.sessionId)
    } catch (e) {
      onError(e)
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(p.key); return n })
    }
  }

  const papers = state?.papers ?? []
  const mine = useMemo(() => papers.filter((p) => p.subject === subject && p.profile === profile), [papers, subject, profile])
  const years = useMemo(() => [...new Set(mine.map((p) => p.year))].sort((a, b) => b - a), [mine])
  const shown = useMemo(() => mine.filter((p) => (!year || p.year === year) && (!sessions.length || sessions.includes(p.session)) && (!todo || p.status === 'new')), [mine, year, sessions, todo])
  const groups = useMemo(() => {
    const out: { year: number; session: Session; papers: LibraryPaper[] }[] = []
    for (const p of shown) {
      const last = out[out.length - 1]
      if (last && last.year === p.year && last.session === p.session) last.papers.push(p)
      else out.push({ year: p.year, session: p.session, papers: [p] })
    }
    return out
  }, [shown])
  const doneCount = mine.filter((p) => p.status === 'done').length
  const exams = mine.filter((p) => !['simulare', 'model', 'test_antrenament'].includes(p.session))

  const loading = refreshing || state?.refreshing
  const bar = loading && (
    <div className="lib-progress">
      <span className="spinner" /> Reading the sites{progress?.total ? ` · ${Math.round((100 * progress.done) / progress.total)}%` : "…"}
      {progress?.total ? <div className="lib-progress-bar"><div style={{ width: `${(100 * progress.done) / progress.total}%` }} /></div> : null}
    </div>
  )

  if (state && !papers.length) {
    return (
      <div className="page">
        <h2>Past papers</h2>
        <div className="panel lib-empty">
          <Icon name="library" size={34} />
          <h3>Every BAC paper since 2010, with its barem</h3>
          <p className="muted">
            The catalog is read from <b>pro-matematica.ro</b> (Matematică) and <b>subiectebac.ro</b> (Matematică and Informatică).
            A paper listed on both sites appears once. Reading every year page takes about a minute.
          </p>
          {bar || <button className="btn primary" onClick={refresh}><Icon name="download" size={15} /> Load the catalog</button>}
        </div>
      </div>
    )
  }

  return (
    <div className="page">
      <div className="row">
        <h2>Past papers</h2>
        <div className="seg">
          {(['matematica', 'informatica'] as Subject[]).map((s) => (
            <button key={s} className={subject === s ? 'on' : ''} onClick={() => { setSubject(s); setYear(0); remember('library_subject', s) }}>{s === 'matematica' ? 'Matematică' : 'Informatică'}</button>
          ))}
        </div>
        <select className="small-input" value={profile} onChange={(e) => { setProfile(e.target.value as Profile); setYear(0); remember('library_profile', e.target.value) }}>
          {PROFILES.filter(([p]) => subject === 'matematica' || p === 'mate-info' || p === 'st-nat').map(([p, label]) => <option key={p} value={p}>{label}</option>)}
        </select>
        <div className="grow" />
        {bar || (
          <button className="btn small" onClick={refresh} title="Read the sites again for new papers">
            <Icon name="refresh" size={13} /> Update{state?.updated_at ? <span className="muted"> · {fmtWhen(state.updated_at)}</span> : null}
          </button>
        )}
      </div>
      <p className="muted page-sub">
        {mine.length} papers · {doneCount} done · {exams.filter((p) => p.status !== 'new').length} of {exams.length} exam variants studied.
        {subject === 'informatica' && ' C++ versions (Pascal skipped).'}
        {subject === 'informatica' && state?.down.includes('subiectebac/informatica') && mine.length > 0 && ' subiectebac.ro was unreachable at the last update, so these are the papers pbinfo.ro has.'}
      </p>

      <div className="chips">
        <select className="small-input lib-year-select" value={year} onChange={(e) => setYear(Number(e.target.value))}>
          <option value={0}>All years</option>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        {SESSIONS.filter(([s]) => sessions.includes(s) || mine.some((p) => p.session === s && (!year || p.year === year))).map(([s, label]) => (
          <button key={s} className={`chip ${sessions.includes(s) ? 'on' : ''}`} onClick={() => setSessions((cur) => cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s])}>
            {label} <span className="chip-count">{mine.filter((p) => p.session === s && (!year || p.year === year)).length}</span>
          </button>
        ))}
        <div className="grow" />
        <button className={`chip ${todo ? 'on' : ''}`} onClick={() => setTodo((t) => !t)}>Not done yet</button>
      </div>

      {!mine.length && state?.down.some((d) => d.endsWith(`/${subject}`)) ? (
        <div className="panel lib-empty">
          <Icon name="warning" size={28} />
          <h3>No {subject === 'informatica' ? 'Informatică' : 'Matematică'} papers yet</h3>
          <p className="muted">
            {state.down.filter((d) => d.endsWith(`/${subject}`)).map((d) => d.split('/')[0] === 'subiectebac' ? 'subiectebac.ro' : 'pro-matematica.ro').join(' and ')} could
            not be reached at the last update{state.updated_at ? ` (${fmtWhen(state.updated_at)})` : ''}, and {subject === 'informatica' ? 'Informatică papers only come from there' : 'no papers came from it'}.
            Press <b>Update</b> later; the papers you already have are kept.
          </p>
        </div>
      ) : !groups.length && <div className="empty muted">No papers match these filters.</div>}
      {groups.map((g) => (
        <section key={`${g.year}-${g.session}`} className="lib-group">
          <div className="lib-group-head">
            <span className="lib-year">{g.year}</span>
            <span>{SESSION_RO[g.session]}</span>
            <span className="muted small">{g.papers.filter((p) => p.status === 'done').length}/{g.papers.length} done</span>
          </div>
          <div className="lib-list">
            {g.papers.map((p) => (
              <div key={p.key} className={`lib-row ${p.status}`}>
                <span className={`lib-dot ${p.status}`} />
                <div className="lib-name">
                  <span>{paperName(p)}</span>
                  <span className="muted small">
                    {p.baremUrls.length ? 'with barem' : 'no barem'} · {p.sites.map((s) => SITE[s] ?? s).join(' + ')}
                    {p.done_at && p.status !== 'new' ? ` · ${p.status === 'done' ? 'done' : 'added'} ${fmtWhen(p.done_at)}` : ''}
                  </span>
                </div>
                {p.status === 'done' && <span className="pill ok">Done</span>}
                {p.status === 'processing' && <span className="pill warn">Reading…</span>}
                {p.status === 'duplicate' && <span className="pill">Already done</span>}
                {p.status === 'error' && <span className="pill bad">Failed</span>}
                {p.session_id !== null && <button className="btn small ghost" onClick={() => open(p.session_id!)}>Open</button>}
                {busy.has(p.key) ? (
                  <button className="btn small" disabled><span className="spinner" /> Downloading…</button>
                ) : p.status === 'new' ? (
                  <button className="btn small primary" onClick={() => take(p)}><Icon name="download" size={13} /> Study it</button>
                ) : p.status !== 'processing' && (
                  <button className="btn small" onClick={() => take(p, true)} title="Download it again into a new session and solve it from scratch">Again</button>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
