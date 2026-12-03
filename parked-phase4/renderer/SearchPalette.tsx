import { useEffect, useRef, useState } from 'react'
import { api, openCard } from '@/lib/api'
import type { SearchHit } from '@/lib/api'
import { Icon } from './Icon'

const KIND: Record<SearchHit['kind'], string> = { card: 'Card', attempt: 'Attempt', chat: 'Tutor chat', session: 'Session', mistake: 'Mistake', file: 'File' }

/** Ctrl+K: search everything; Enter or click jumps to the exact card, chat message or session. */
export function SearchPalette({ onClose, openSession }: { onClose: () => void; openSession: (id: number) => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [sel, setSel] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    const t = setTimeout(() => { api.search(q).then((h) => { setHits(h); setSel(0) }).catch(() => setHits([])) }, 150)
    return () => clearTimeout(t)
  }, [q])

  const go = (h: SearchHit | undefined): void => {
    if (!h) return
    onClose()
    if (h.cardId) openCard(h.cardId, h.messageId ?? undefined)
    else if (h.sessionId) openSession(h.sessionId)
  }

  return (
    <div className="modal-backdrop search-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-palette">
        <div className="search-input-row">
          <Icon name="search" size={18} />
          <input ref={input} value={q} placeholder="Search cards, solutions, attempts, tutor chats, notes…" onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(hits.length - 1, s + 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)) }
              else if (e.key === 'Enter') go(hits[sel])
            }} />
          <span className="kbd">Esc</span>
        </div>
        <div className="search-results">
          {q.trim().length >= 2 && hits.length === 0 && <div className="muted small search-empty">Nothing found. Accents don't matter; every word must appear.</div>}
          {hits.map((h, i) => (
            <button key={`${h.kind}-${h.cardId}-${h.messageId}-${h.sessionId}-${i}`} className={`search-hit ${i === sel ? 'on' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => go(h)}>
              <span className={`search-kind k-${h.kind}`}>{KIND[h.kind]}</span>
              <div className="search-main">
                <div><b>{h.title}</b> <span className="muted small">{h.subtitle}</span></div>
                <div className="muted small search-snippet">{h.snippet}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
