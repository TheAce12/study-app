/**
 * Flashcards with spaced review (SM-2).
 *
 * Where flashcards come from:
 * - every material card gets one ("explain this concept" -> its summary);
 * - every exercise in a weak spot (a wrong attempt, an answer revealed without solving it, or hints used)
 *   gets one (the statement -> the answer);
 * - "Add to review" on any card, and "Make flashcards" (AI question/answer pairs from a card).
 * The daily queue is everything due by the end of today, plus up to N new cards a day (Settings).
 */
import * as db from './db'
import { runStructured } from './ai'
import { RO, aiCwd, localDay, nowIso, str } from './util'
import type { Card, Flashcard, ReviewQueue } from '@shared/types'

const SELECT = `
  SELECT f.*, c.title AS card_title, c.topic AS topic, sub.name AS subject_name, sub.color AS subject_color
  FROM flashcards f LEFT JOIN cards c ON c.id = f.card_id LEFT JOIN subjects sub ON sub.id = c.subject_id`

const dayStart = (): Date => { const d = new Date(); d.setHours(0, 0, 0, 0); return d }
const dayEnd = (): Date => { const d = new Date(); d.setHours(23, 59, 59, 999); return d }
const newPerDay = (): number => Math.max(0, Number(db.getSettings().reviewNewPerDay ?? 15) || 0)

function frontBack(card: Card): { front: string; back: string } {
  if (card.kind === 'material') {
    return { front: `Explică: **${card.title}**${card.topic ? ` _(${card.topic})_` : ''}`, back: card.summary || card.explanation.slice(0, 1200) }
  }
  const parts = card.parts?.length ? '\n\n' + card.parts.map((p) => `**${p.label})** ${p.final_answer}`).join('\n\n') : ''
  return {
    front: `**${card.title}**${card.topic ? ` · _${card.topic}_` : ''}\n\n${card.problem_latex}`,
    back: (card.parts?.length ? '' : card.final_answer) + parts
  }
}

/** Creates the automatic flashcards that are missing (material cards and weak exercises). */
export function syncFlashcards(): number {
  const d = db.raw()
  const ids = d.prepare(`
    SELECT c.id FROM cards c
    WHERE NOT EXISTS (SELECT 1 FROM flashcards f WHERE f.card_id = c.id AND f.source = 'card')
      AND (c.kind = 'material'
        OR EXISTS (SELECT 1 FROM attempts a WHERE a.card_id = c.id AND a.verdict != 'correct')
        OR ((c.answer_revealed_at IS NOT NULL OR c.parts LIKE '%"revealed_at":"%') AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.card_id = c.id AND a.verdict = 'correct'))
        OR json_array_length(COALESCE(c.hints, '[]')) > 0)`).all() as { id: number }[]
  let n = 0
  for (const { id } of ids) if (addCard(id, 'card')) n++
  return n
}

export function addCard(cardId: number, source: 'card' | 'manual' = 'manual'): boolean {
  const card = db.getCard(cardId)
  if (!card) return false
  if (db.raw().prepare(`SELECT 1 FROM flashcards WHERE card_id = ? AND source IN ('card', 'manual')`).get(cardId)) return false
  const { front, back } = frontBack(card)
  if (!back.trim()) return false
  db.raw().prepare('INSERT INTO flashcards (card_id, source, front, back) VALUES (?, ?, ?, ?)').run(cardId, source, front, back)
  return true
}

export function cardFlashcards(cardId: number): Flashcard[] {
  return db.raw().prepare(`${SELECT} WHERE f.card_id = ? ORDER BY f.id`).all(cardId) as Flashcard[]
}

/** AI question/answer flashcards from a card: key facts, formulas, definitions, method steps. */
export async function makeAiFlashcards(cardId: number): Promise<number> {
  const card = db.getCard(cardId)
  if (!card) throw new Error('Card not found')
  const existing = cardFlashcards(cardId).filter((f) => f.source === 'ai').map((f) => f.front)
  const res = await runStructured<{ cards: { front: string; back: string }[] }>({
    prompt: `Make flashcards for spaced review from this study card. The student prepares for the Romanian baccalaureate (BAC).

${card.kind === 'material' ? `Material: ${card.title} (${card.topic})\n${card.summary}\n\n${card.explanation}` : `Exercise: ${card.title} (${card.topic})\n${card.problem_latex}\n\nAnswer: ${card.final_answer}\nWorked solution:\n${card.steps}${card.official_solution ? `\nBarem:\n${card.official_solution}` : ''}`}

${existing.length ? `Flashcards that already exist (do not repeat them):\n${existing.map((f) => `- ${f.slice(0, 160)}`).join('\n')}\n` : ''}
Return JSON {"cards": [{front, back}]} with 3-8 flashcards: one fact, formula, definition, property or method step each, worth remembering for the exam (for an exercise: the method and the formulas it uses, not this exercise's numbers). front: a short question; back: the answer in 1-3 lines. Markdown with LaTeX $...$. ${RO}`,
    schema: {
      type: 'object', additionalProperties: false, required: ['cards'],
      properties: { cards: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['front', 'back'], properties: { front: str, back: str } } } }
    },
    tools: [],
    cwd: aiCwd(),
    maxTurns: 3
  })
  const ins = db.raw().prepare(`INSERT INTO flashcards (card_id, source, front, back) VALUES (?, 'ai', ?, ?)`)
  let n = 0
  for (const c of res.cards ?? []) if (c.front?.trim() && c.back?.trim()) { ins.run(cardId, c.front.trim(), c.back.trim()); n++ }
  return n
}

export function queue(): ReviewQueue {
  syncFlashcards()
  const d = db.raw()
  const end = dayEnd().toISOString()
  const start = dayStart().toISOString()
  const due = d.prepare(`${SELECT} WHERE f.suspended = 0 AND f.due_at IS NOT NULL AND f.due_at <= ? ORDER BY f.due_at`).all(end) as Flashcard[]
  const newToday = (d.prepare(`SELECT COUNT(*) n FROM flashcards f WHERE (SELECT MIN(r.reviewed_at) FROM flashcard_reviews r WHERE r.flashcard_id = f.id) >= ?`).get(start) as { n: number }).n
  const freshLimit = Math.max(0, newPerDay() - newToday)
  // New cards: weakest topics first (exercises with wrong attempts), then the oldest.
  const fresh = freshLimit ? d.prepare(`${SELECT} WHERE f.suspended = 0 AND f.due_at IS NULL
    ORDER BY (SELECT COUNT(*) FROM attempts a WHERE a.card_id = f.card_id AND a.verdict != 'correct') DESC, f.id LIMIT ?`).all(freshLimit) as Flashcard[] : []
  const reviewedToday = (d.prepare('SELECT COUNT(*) n FROM flashcard_reviews WHERE reviewed_at >= ?').get(start) as { n: number }).n
  const total = (d.prepare('SELECT COUNT(*) n FROM flashcards WHERE suspended = 0').get() as { n: number }).n
  const cards = [...due, ...fresh]
  return { cards, due: due.length, fresh: fresh.length, reviewedToday, total, preview: cards[0] ? preview(cards[0]) : null }
}

/** Count for the sidebar badge. */
export function dueCount(): number {
  syncFlashcards()
  const d = db.raw()
  const due = (d.prepare('SELECT COUNT(*) n FROM flashcards WHERE suspended = 0 AND due_at IS NOT NULL AND due_at <= ?').get(dayEnd().toISOString()) as { n: number }).n
  const freshAvail = (d.prepare('SELECT COUNT(*) n FROM flashcards WHERE suspended = 0 AND due_at IS NULL').get() as { n: number }).n
  const newToday = (d.prepare(`SELECT COUNT(*) n FROM flashcards f WHERE (SELECT MIN(r.reviewed_at) FROM flashcard_reviews r WHERE r.flashcard_id = f.id) >= ?`).get(dayStart().toISOString()) as { n: number }).n
  return due + Math.min(freshAvail, Math.max(0, newPerDay() - newToday))
}

type Grade = 1 | 3 | 4 | 5

/** SM-2 with Anki-style buttons. Returns the new interval (days), ease and reps. */
function schedule(f: Pick<Flashcard, 'ease' | 'interval_days' | 'reps'>, grade: Grade): { interval: number; ease: number; reps: number } {
  let ease = f.ease
  let interval: number
  let reps = f.reps
  if (grade === 1) {
    // Again: relearn in 10 minutes.
    return { interval: 10 / 1440, ease: Math.max(1.3, ease - 0.2), reps: 0 }
  }
  ease = Math.max(1.3, ease + (0.1 - (5 - grade) * (0.08 + (5 - grade) * 0.02)))
  if (grade === 3) interval = reps === 0 ? 1 : Math.max(1, f.interval_days * 1.2)
  else if (reps === 0) interval = grade === 5 ? 4 : 1
  else if (reps === 1) interval = grade === 5 ? 8 : 3
  else interval = f.interval_days * ease * (grade === 5 ? 1.3 : 1)
  reps += 1
  return { interval: Math.min(365, Math.round(interval * 10) / 10), ease, reps }
}

function preview(f: Flashcard): [number, number, number, number] {
  return ([1, 3, 4, 5] as Grade[]).map((g) => schedule(f, g).interval) as [number, number, number, number]
}

export function grade(id: number, g: Grade): ReviewQueue {
  const f = db.raw().prepare('SELECT * FROM flashcards WHERE id = ?').get(id) as Flashcard | undefined
  if (!f) throw new Error('Flashcard not found')
  const s = schedule(f, g)
  const due = new Date(Date.now() + s.interval * 86400000).toISOString()
  db.raw().transaction(() => {
    db.raw().prepare(`UPDATE flashcards SET ease = ?, interval_days = ?, reps = ?, lapses = lapses + ?, due_at = ?, last_reviewed_at = ? WHERE id = ?`)
      .run(s.ease, s.interval, s.reps, g === 1 && f.reps > 0 ? 1 : 0, due, nowIso(), id)
    db.raw().prepare('INSERT INTO flashcard_reviews (flashcard_id, grade, interval_days) VALUES (?, ?, ?)').run(id, g, s.interval)
  })()
  return queue()
}

export function suspend(id: number): void {
  db.raw().prepare('UPDATE flashcards SET suspended = 1 WHERE id = ?').run(id)
}

export function deleteFlashcard(id: number): void {
  db.raw().prepare('DELETE FROM flashcards WHERE id = ?').run(id)
}

/** Due counts for the next `days` days (for the planner). */
export function forecast(days = 14): { date: string; due: number }[] {
  const rows = db.raw().prepare('SELECT due_at FROM flashcards WHERE suspended = 0 AND due_at IS NOT NULL').all() as { due_at: string }[]
  const out: { date: string; due: number }[] = []
  const today = dayStart()
  for (let i = 0; i < days; i++) {
    const d = new Date(today)
    d.setDate(d.getDate() + i)
    out.push({ date: localDay(d), due: 0 })
  }
  for (const r of rows) {
    const key = localDay(new Date(r.due_at))
    const slot = out.find((o) => o.date === key) ?? (new Date(r.due_at) < today ? out[0] : null)
    if (slot) slot.due++
  }
  return out
}
