import { useState } from 'react'
import { useLive } from '@/lib/hooks'
import { api } from '@/lib/api'
import type { WeeklyReport } from '@/lib/api'
import { Rich } from '@/components/Rich'
import { Icon } from '@/components/Icon'

const hm = (m: number): string => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`)

/** Weekly reports: one per week (made every Monday for the week before), plus "this week so far". */
export function ReportsPage({ onError }: { onError: (e: unknown) => void }) {
  const [reports] = useLive(() => api.reports.list(), [], [] as WeeklyReport[])
  const [i, setI] = useState(0)
  const [busy, setBusy] = useState(false)
  const r = reports[i] ?? null

  const build = async (): Promise<void> => {
    setBusy(true)
    try {
      const made = await api.reports.build()
      if (!made) onError('Nothing studied this week yet.')
      setI(0)
    } catch (e) {
      onError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <div className="row">
        <h2>Reports</h2>
        <div className="grow" />
        {reports.length > 1 && (
          <select value={i} onChange={(e) => setI(Number(e.target.value))}>
            {reports.map((x, k) => <option key={x.week} value={k}>{x.week} ({x.stats.from} – {x.stats.to})</option>)}
          </select>
        )}
        <button className="btn small" onClick={build} disabled={busy}>{busy ? <><span className="spinner" /> Writing…</> : <><Icon name="sparkles" size={14} /> This week so far</>}</button>
      </div>
      <p className="muted page-sub">A report is written every Monday for the week before: hours, accuracy, mistakes and what to review next.</p>
      {!r ? <div className="empty muted">No reports yet. Press “This week so far”, or wait for Monday.</div> : (
        <>
          <div className="stat-tiles">
            <div className="tile"><div className="tile-value">{hm(r.stats.minutes)}</div><div className="tile-label">Studied · goal met {r.stats.goalDays}/7 days</div></div>
            <div className="tile"><div className="tile-value">{r.stats.accuracy ?? '–'}{r.stats.accuracy !== null && <span className="unit">%</span>}</div><div className="tile-label">Accuracy · {r.stats.attempts} answers checked</div></div>
            <div className="tile"><div className="tile-value">{r.stats.cardsSolved}</div><div className="tile-label">Exercises solved · {r.stats.newCards} new cards</div></div>
            <div className="tile"><div className="tile-value">{r.stats.reviews}</div><div className="tile-label">Flashcards reviewed{r.stats.reviewRecall !== null ? ` · ${r.stats.reviewRecall}% recalled` : ''}</div></div>
          </div>
          <section className="panel report-body">
            <div className="muted small">Week {r.week} · {r.stats.from} – {r.stats.to}{r.stats.mocks.length ? ` · mock tests: ${r.stats.mocks.map((m) => `${m.pct}%`).join(', ')}` : ''}{r.stats.distractions.length ? ` · focus nudges: ${r.stats.distractions.reduce((a, d) => a + d.count, 0)}` : ''}</div>
            <Rich text={r.content} />
          </section>
        </>
      )}
    </div>
  )
}
