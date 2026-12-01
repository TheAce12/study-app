import type { Card } from '@shared/types'
import { Rich } from './Rich'

export function CardTile({ card, onOpen, onDelete }: { card: Card; onOpen: () => void; onDelete: () => void }) {
  const revealed = !!card.answer_revealed_at
  const nParts = card.parts?.length ?? 0
  const partsDone = card.correct_parts ?? 0
  // With sub-parts, a card is solved when every part has a correct attempt.
  const status = nParts ? (partsDone >= nParts ? 'solved' : card.attempt_count ? 'tried' : '') : card.correct_count ? 'solved' : card.attempt_count ? 'tried' : ''
  return (
    <div className={`card-tile ${card.kind} ${status}`} onClick={onOpen}
      onContextMenu={(e) => { e.preventDefault(); openCardMenu(e.clientX, e.clientY, onDelete) }}>
      <div className="card-head">
        <span className={`kind ${card.kind}`}>{card.kind === 'exercise' ? 'Exercise' : 'Material'}</span>
        <span className="card-title">{card.title}</span>
        {card.code_lang === 'cpp' && <span className="pill cpp-pill">C++</span>}
        {card.official_solution && <span className="pill barem-pill" title="The official barem is attached">barem</span>}
        {status === 'solved' && <span className="pill ok">✓ solved</span>}
        {status === 'tried' && (nParts
          ? <span className="pill warn">{partsDone}/{nParts} parts</span>
          : <span className="pill warn">{card.attempt_count} tr{card.attempt_count === 1 ? 'y' : 'ies'}</span>)}
        {status === '' && nParts > 0 && <span className="pill">{nParts} parts</span>}
      </div>
      {card.topic && <div className="small muted">{card.topic}</div>}
      <div className="card-body clamp">
        <Rich text={card.kind === 'exercise' ? card.problem_latex : card.summary} copyMatrices={false} />
      </div>
      {card.kind === 'exercise' && (
        <div className={`answer ${revealed ? 'shown' : 'blurred'}`} title={revealed ? '' : 'Click to reveal the answer'}
          onClick={(e) => {
            e.stopPropagation()
            if (!revealed) window.api.markRevealed(card.id, 'answer')
          }}>
          <span className="answer-label">Answer</span>
          <div className="answer-content"><Rich text={card.final_answer} copyMatrices={false} /></div>
          {!revealed && <span className="reveal-hint">Click to reveal</span>}
        </div>
      )}
    </div>
  )
}

/** A small right-click menu (one item for now) that closes on any outside click, Escape or scroll. */
function openCardMenu(x: number, y: number, onDelete: () => void): void {
  document.querySelector('.ctx-menu')?.remove()
  const menu = document.createElement('div')
  menu.className = 'ctx-menu'
  menu.style.left = `${Math.min(x, window.innerWidth - 180)}px`
  menu.style.top = `${Math.min(y, window.innerHeight - 60)}px`
  const item = document.createElement('button')
  item.className = 'ctx-item danger'
  item.textContent = 'Delete card'
  menu.appendChild(item)
  document.body.appendChild(menu)
  const close = (): void => {
    menu.remove()
    window.removeEventListener('mousedown', outside, true)
    window.removeEventListener('keydown', esc, true)
    window.removeEventListener('scroll', close, true)
  }
  const outside = (e: MouseEvent): void => { if (!menu.contains(e.target as Node)) close() }
  const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') close() }
  item.addEventListener('click', () => { close(); onDelete() })
  window.addEventListener('mousedown', outside, true)
  window.addEventListener('keydown', esc, true)
  window.addEventListener('scroll', close, true)
}
