import { useEffect, useMemo, useState } from 'react'
import type { Mistake, MistakeDigest } from '@shared/types'
import { useLive } from '@/lib/hooks'
import { api, fmtWhen, openCard } from '@/lib/api'
import { Rich } from '@/components/Rich'
import { Icon } from '@/components/Icon'

/** Mistake journal: every wrong attempt / whiteboard error with its reason and pattern tag, plus the weekly grouping. */
export function MistakesPage({ onError }: { onError: (e: unknown) => void }) {
  const [pattern, setPattern] = useState<string>('')
  const [mistakes] = useLive(() => api.mistakes.list({ pattern: pattern || undefined }), [pattern], [] as Mistake[])
  const [patterns] = useLive(() => api.mistakes.patterns(), [], [] as { pattern: string; count: number }[])
  const [digests] = useLive(() => api.mistakes.digests(), [], [] as MistakeDigest[])
  const [busy, setBusy] = useState<'' | 'digest' | 'tag'>('')
  const [weekIndex, setWeekIndex] = useState(0)

  const untagged = useMemo(() => mistakes.filter((m) => !m.pattern).length, [mistakes])
  // Older wrong attempts (from before the journal) are tagged once, in the background.
  useEffect(() => {
    if (!untagged || busy) return
    setBusy('tag')
    api.mistakes.tagUntagged().catch(onError).finally(() => setBusy(''))
  }, [untagged]) // eslint-disable-line react-hooks/exhaustive-deps

  const regroup = async (): Promise<void> => {
    setBusy('digest')
    try {
      const d = await api.mistakes.buildDigest()
      if (!d) onError('No mistakes this week yet, so there is nothing to group.')
      setWeekIndex(0)
    } catch (e) {
      onError(e)
    } finally {
      setBusy('')
    }
  }

  const digest = digests[weekIndex] ?? null
  const byId = useMemo(() => new Map(mistakes.map((m) => [m.id, m])), [mistakes])

  return (
    <div className="page">
      <h2>Mistakes</h2>
      <p className="muted page-sub">Every wrong answer and whiteboard error, tagged by the kind of mistake.</p>

      <section className="panel digest">
        <div className="row">
          <div className="panel-title">Patterns of the week {digest ? <span className="muted small">· {digest.week}</span> : null}</div>
          <div className="grow" />
          {digests.length > 1 && (
            <div className="seg small-seg">
              {digests.slice(0, 6).map((d, i) => (
                <button key={d.week} className={i === weekIndex ? 'on' : ''} onClick={() => setWeekIndex(i)}>{d.week.replace(/^\d+-/, '')}</button>
              ))}
            </div>
          )}
          <button className="btn small" onClick={regroup} disabled={!!busy}>
            {busy === 'digest' ? <><span className="spinner" /> Grouping…</> : <><Icon name="sparkles" size={14} /> Group this week</>}
          </button>
        </div>
        {digest && digest.groups.length ? (
          <div className="digest-groups">
            {digest.groups.map((g) => (
              <div key={g.pattern} className="digest-group">
                <div className="digest-head"><span className="digest-count">{g.count}</span><strong><Rich text={g.pattern} inline copyMatrices={false} /></strong></div>
                <Rich text={g.explanation} />
                <div className="digest-advice"><Icon name="check" size={14} /> <Rich text={g.advice} inline /></div>
                <div className="digest-cards">
                  {g.mistake_ids.map((id) => byId.get(id)).filter(Boolean).slice(0, 6).map((m) => (
                    <button key={m!.id} className="chip" onClick={() => openCard(m!.card_id)}>{m!.card_title}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="muted small">The week's mistakes are grouped automatically every Monday (for the week before). Press “Group this week” to see this week's patterns now.</div>
        )}
      </section>

      <div className="chips">
        <button className={`chip ${!pattern ? 'on' : ''}`} onClick={() => setPattern('')}>All</button>
        {patterns.map((p) => (
          <button key={p.pattern} className={`chip ${pattern === p.pattern ? 'on' : ''}`} onClick={() => setPattern(p.pattern === pattern ? '' : p.pattern)}>
            {p.pattern} <span className="chip-count">{p.count}</span>
          </button>
        ))}
        {busy === 'tag' && <span className="muted small"><span className="spinner" /> Tagging older mistakes…</span>}
      </div>

      {mistakes.length === 0 ? (
        <div className="empty muted">No mistakes yet. Wrong answers you check, and errors the tutor finds on your whiteboard, show up here.</div>
      ) : (
        <div className="mistake-list">
          {mistakes.map((m) => (
            <button key={m.id} className="mistake" onClick={() => openCard(m.card_id)}>
              <div className="mistake-head">
                <strong>{m.card_title}{m.part ? ` ${m.part})` : ''}</strong>
                <span className="muted small">{[m.subject_name, m.topic].filter(Boolean).join(' · ')}</span>
                <div className="grow" />
                {m.source === 'board' && <span className="pill">whiteboard</span>}
                {m.pattern ? <span className="pill warn">{m.pattern}</span> : <span className="pill">untagged</span>}
                <span className="muted small">{fmtWhen(m.created_at)}</span>
              </div>
              <Rich text={m.reason} copyMatrices={false} />
              {m.answer && m.source === 'attempt' && <div className="mistake-answer muted small">Your answer: <Rich text={`$${m.answer.slice(0, 300)}$`} inline copyMatrices={false} /></div>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
