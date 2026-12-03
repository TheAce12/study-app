import { useState } from 'react'
import { useLive, useNow, fmtDuration, elapsedOf } from '@/lib/hooks'
import { api } from '@/lib/api'
import type { ImportBatch } from '@shared/types'

export function HistoryPage({ open, onError }: { open: (id: number) => void; onError: (e: unknown) => void }) {
  const [search, setSearch] = useState('')
  const [sessions] = useLive(() => window.api.listSessions(search), [search], [])
  const now = useNow(1000, sessions.some((s) => s.running_since))

  const importFolder = async (): Promise<void> => {
    const folder = await api.pickFolder('Choose a folder of PDFs and images to import')
    if (!folder) return
    try {
      await api.batch.import(folder)
    } catch (e) {
      onError(e)
    }
  }

  const remove = async (id: number): Promise<void> => {
    if (!confirm('Delete this session with its files, cards, attempts and chats? This cannot be undone.')) return
    try {
      await window.api.deleteSession(id)
    } catch (e) {
      onError(e)
    }
  }

  return (
    <div className="page">
      <div className="row">
        <h2>Sessions</h2>
        <div className="grow" />
        <input className="search" placeholder="Search subject, topic, notes, cards…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn small" onClick={importFolder} title="Queue every PDF and image in a folder; each becomes a session filed by subject">Import a folder…</button>
      </div>
      <ImportBatches />
      <table className="table">
        <thead>
          <tr><th>Date</th><th>Subject</th><th>Topic</th><th>Duration</th><th>Cards</th><th /></tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id} onClick={() => open(s.id)} className="clickable">
              <td>{new Date(s.started_at).toLocaleDateString()} <span className="muted small">{new Date(s.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></td>
              <td>{s.subject_name ? <span className="subject-chip" style={{ borderColor: s.subject_color ?? undefined }}>{s.subject_name}</span> : <span className="muted">-</span>}</td>
              <td>{s.topic || <span className="muted">-</span>}</td>
              <td className="mono">{fmtDuration(elapsedOf(s, now))}{s.running_since && <span className="dot inline" />}</td>
              <td>{s.card_count}</td>
              <td><button className="btn small ghost" onClick={(e) => { e.stopPropagation(); remove(s.id) }}>Delete</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {sessions.length === 0 && <div className="muted center-text">{search ? 'No sessions match.' : 'No sessions yet.'}</div>}
    </div>
  )
}

/** Batch imports still running (and finished ones of the last day): progress per folder. */
function ImportBatches() {
  const [batches] = useLive(() => api.batch.list(), [], [] as ImportBatch[])
  const recent = batches.filter((b) => b.processing > 0 || Date.now() - Date.parse(b.created_at) < 86400000)
  if (!recent.length) return null
  return (
    <section className="panel batches">
      {recent.map((b) => {
        const finished = b.done + b.failed + b.duplicate
        return (
          <details key={b.id} className="batch" open={b.processing > 0}>
            <summary>
              <b>{b.folder.split(/[\\/]/).pop()}</b>
              <span className="muted small"> · {finished} of {b.total} done{b.failed ? ` · ${b.failed} failed` : ''}{b.duplicate ? ` · ${b.duplicate} already done before` : ''}</span>
              {b.processing > 0 && <span className="spinner" />}
              <div className="progress"><div style={{ width: `${(finished / b.total) * 100}%` }} /></div>
            </summary>
            <div className="batch-files">
              {b.files.map((f) => (
                <div key={f.id} className="batch-file">
                  <span className={`pill ${f.status === 'done' ? 'ok' : f.status === 'error' ? 'bad' : f.status === 'duplicate' ? 'warn' : ''}`}>{f.status === 'duplicate' ? 'done before' : f.status}</span>
                  <span className="batch-name">{f.name}</span>
                  <span className="muted small">{f.subject ?? ''}</span>
                  {f.error && <span className="small bad-text">{f.error}</span>}
                </div>
              ))}
            </div>
          </details>
        )
      })}
    </section>
  )
}
