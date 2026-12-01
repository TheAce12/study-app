import { useState } from 'react'
import { useLive, useNow, fmtDuration, elapsedOf } from '@/lib/hooks'

export function HistoryPage({ open, onError }: { open: (id: number) => void; onError: (e: unknown) => void }) {
  const [search, setSearch] = useState('')
  const [sessions] = useLive(() => window.api.listSessions(search), [search], [])
  const now = useNow(1000, sessions.some((s) => s.running_since))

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
      </div>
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
