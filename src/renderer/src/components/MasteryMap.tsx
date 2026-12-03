import { useMemo } from 'react'
import type { TopicMastery } from '@shared/types'
import { useLive } from '@/lib/hooks'
import { api } from '@/lib/api'

/** Red (0) -> orange -> yellow -> green (1), Apple system colours. */
function colorFor(m: number): string {
  const stops: [number, [number, number, number]][] = [[0, [255, 69, 58]], [0.4, [255, 159, 10]], [0.65, [255, 214, 10]], [1, [48, 209, 88]]]
  for (let k = 1; k < stops.length; k++) {
    const [p1, c1] = stops[k]
    const [p0, c0] = stops[k - 1]
    if (m <= p1) {
      const t = (m - p0) / (p1 - p0)
      return `rgb(${c0.map((v, i) => Math.round(v + (c1[i] - v) * t)).join(',')})`
    }
  }
  return 'rgb(48,209,88)'
}

/**
 * Topic mastery map: one tile per topic, coloured by mastery (solved share, minus hints, wrong attempts
 * and reveals) and faded by how long ago it was last practised.
 */
export function MasteryMap() {
  const [topics] = useLive(() => api.mastery(), [], [] as TopicMastery[])
  const bySubject = useMemo(() => {
    const m = new Map<string, { color: string | null; items: TopicMastery[] }>()
    for (const t of topics) {
      const k = t.subject ?? 'Unassigned'
      const e = m.get(k) ?? { color: t.color, items: [] }
      e.items.push(t)
      m.set(k, e)
    }
    return [...m.entries()]
  }, [topics])

  return (
    <section className="panel">
      <div className="panel-title">Topic mastery <span className="muted small">(colour: how well you know it · faded: not practised lately)</span></div>
      {!topics.length ? <div className="muted">No exercises yet.</div> : bySubject.map(([subject, { color, items }]) => (
        <div key={subject} className="mastery-subject">
          <div className="mastery-subject-name"><span className="dot inline" style={{ background: color ?? '#888' }} /> {subject}</div>
          <div className="mastery-grid">
            {items.map((t) => {
              const fade = t.days_since === null ? 0.45 : Math.max(0.45, 1 - t.days_since / 60)
              return (
                <div key={t.topic} className="mastery-tile" style={{ background: colorFor(t.mastery), opacity: fade }}
                  title={`${t.topic}\nMastery ${Math.round(t.mastery * 100)}%\n${t.solved}/${t.cards} solved · ${t.wrong} wrong · ${t.hints} hints · ${t.revealed} revealed\nLast practised: ${t.days_since === null ? 'never' : t.days_since === 0 ? 'today' : `${t.days_since} days ago`}`}>
                  <div className="mastery-topic">{t.topic}</div>
                  <div className="mastery-meta">{Math.round(t.mastery * 100)}% · {t.solved}/{t.cards}{t.hints ? ` · ${t.hints}💡` : ''}</div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
      <div className="mastery-legend small muted">
        <span><i style={{ background: colorFor(0) }} /> weak</span><span><i style={{ background: colorFor(0.5) }} /> getting there</span><span><i style={{ background: colorFor(1) }} /> mastered</span>
      </div>
    </section>
  )
}
