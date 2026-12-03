import { useCallback, useEffect, useState } from 'react'
import type { ReviewQueue } from '@shared/types'
import { api, openCard } from '@/lib/api'
import { Rich } from '@/components/Rich'
import { Icon } from '@/components/Icon'

const fmtInterval = (d: number): string =>
  d < 1 / 24 ? `${Math.round(d * 1440)} min` : d < 1 ? `${Math.round(d * 24)} h` : d < 30 ? `${Math.round(d)} d` : d < 365 ? `${Math.round(d / 30)} mo` : `${(d / 365).toFixed(1)} y`

const GRADES: { g: 1 | 3 | 4 | 5; label: string; key: string; cls: string }[] = [
  { g: 1, label: 'Again', key: '1', cls: 'bad' },
  { g: 3, label: 'Hard', key: '2', cls: 'warn' },
  { g: 4, label: 'Good', key: '3', cls: 'ok' },
  { g: 5, label: 'Easy', key: '4', cls: 'easy' }
]

/** Daily spaced review (SM-2): due flashcards, then today's new ones. Space shows the answer, 1-4 grade. */
export function ReviewPage({ onError }: { onError: (e: unknown) => void }) {
  const [q, setQ] = useState<ReviewQueue | null>(null)
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => { api.review.queue().then(setQ).catch(onError) }, [onError])
  useEffect(load, [load])

  const card = q?.cards[0] ?? null
  const grade = useCallback(async (g: 1 | 3 | 4 | 5): Promise<void> => {
    if (!card || busy) return
    setBusy(true)
    try {
      setQ(await api.review.grade(card.id, g))
      setShown(false)
    } catch (e) {
      onError(e)
    } finally {
      setBusy(false)
    }
  }, [card, busy, onError])

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, math-field')) return
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setShown(true); return }
      if (!shown) return
      const g = GRADES.find((x) => x.key === e.key)
      if (g) void grade(g.g)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [shown, grade])

  return (
    <div className="page review-page">
      <div className="row">
        <h2>Review</h2>
        <div className="grow" />
        {q && <span className="muted small">{q.due} due · {q.fresh} new · {q.reviewedToday} done today · {q.total} flashcards</span>}
      </div>
      {!q ? <div className="muted"><span className="spinner" /> Loading…</div> : !card ? (
        <div className="panel review-done">
          <Icon name="check" size={34} />
          <h3>All done for today</h3>
          <p className="muted">{q.total ? 'Come back tomorrow: the cards you got right come back after longer and longer breaks.' : 'Flashcards appear here on their own: every material card, and every exercise you got wrong, revealed or needed hints for. You can also press “Add to review” or “Make flashcards” on any card.'}</p>
        </div>
      ) : (
        <div className="flash">
          <div className="flash-meta muted small">
            {card.subject_color && <span className="dot inline" style={{ background: card.subject_color }} />}
            {[card.subject_name, card.topic].filter(Boolean).join(' · ')}
            {card.due_at === null && <span className="pill">new</span>}
            {card.source === 'ai' && <span className="pill">AI flashcard</span>}
            <div className="grow" />
            {card.card_id && <button className="btn small" onClick={() => openCard(card.card_id!)}>Open card</button>}
            <button className="btn small" title="Stop showing this flashcard" onClick={async () => { await api.review.suspend(card.id); setShown(false); load() }}>Suspend</button>
          </div>
          <div className="flash-front"><Rich text={card.front} /></div>
          {shown ? (
            <>
              <div className="flash-back"><Rich text={card.back} /></div>
              <div className="grade-row">
                {GRADES.map((x, i) => (
                  <button key={x.g} className={`btn grade ${x.cls}`} onClick={() => grade(x.g)} disabled={busy}>
                    <span>{x.label}</span>
                    <span className="small muted">{q.preview ? fmtInterval(q.preview[i]) : ''} · {x.key}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <button className="btn primary show-answer" onClick={() => setShown(true)}>Show answer <span className="small">Space</span></button>
          )}
        </div>
      )}
    </div>
  )
}
