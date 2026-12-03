/**
 * "Another exercise like this": a new practice card in the same style, topic and difficulty as an
 * existing exercise, with a full solution kept hidden until revealed (like every card).
 */
import * as db from './db'
import { runStructured } from './ai'
import { RO, aiCwd, str } from './util'
import type { Card } from '@shared/types'

const PARTS = {
  type: 'array',
  items: { type: 'object', additionalProperties: false, required: ['label', 'statement', 'final_answer'], properties: { label: str, statement: str, final_answer: str } }
}

export interface GeneratedExercise {
  title: string
  topic: string
  problem_latex: string
  final_answer: string
  steps: string
  parts: { label: string; statement: string; final_answer: string }[]
}

/** Writes a new exercise like `card` (AI). `extra` can steer it (e.g. "a bit harder"). */
export async function writeSimilar(card: Card, extra = ''): Promise<GeneratedExercise> {
  const siblings = db.raw().prepare(`SELECT problem_latex FROM cards WHERE parent_card_id = ? ORDER BY id DESC LIMIT 5`).all(card.id) as { problem_latex: string }[]
  return runStructured<GeneratedExercise>({
    prompt: `Write ONE new practice exercise for a student preparing for the Romanian baccalaureate (BAC), modelled on this one.

Original exercise (${card.title}; topic: ${card.topic}):
${card.problem_latex}

Its answer: ${card.final_answer}
Its solution (for the method and difficulty):
${card.steps.slice(0, 4000)}
${siblings.length ? `\nExercises already generated from it (make this one different from all of them):\n${siblings.map((s) => `- ${s.problem_latex.slice(0, 300)}`).join('\n')}\n` : ''}
Rules:
- Same topic, same method, same style of wording and the same difficulty (same number of steps, same kind of numbers). Same structure: if the original has sub-parts a), b), c), so does this one, asking the same kinds of things.
- New numbers, functions or data, chosen so the computation works out cleanly. Do not copy the original.
- Solve it yourself, carefully, and re-check every computation and the final answer before answering.
${extra ? `- The student asked: ${extra}\n` : ''}
Return JSON:
- title: e.g. "${card.title} · variantă".
- topic: the same topic.
- problem_latex: the statement, Markdown with LaTeX ($...$ inline, $$...$$ display), in Romanian.
- final_answer: the final answer only, short (one line per sub-part).
- steps: a complete worked solution as numbered Markdown steps with LaTeX, each step saying why.
- parts: one entry per lettered sub-part {label ("a"), statement (that sub-part's question only), final_answer}; [] if none.
${RO} LaTeX must compile in KaTeX.`,
    schema: {
      type: 'object', additionalProperties: false, required: ['title', 'topic', 'problem_latex', 'final_answer', 'steps', 'parts'],
      properties: { title: str, topic: str, problem_latex: str, final_answer: str, steps: str, parts: PARTS }
    },
    tools: [],
    cwd: aiCwd(),
    maxTurns: 4
  })
}

/** Inserts a generated exercise as a card (origin 'generated') in a session. */
export function insertGenerated(sessionId: number, subjectId: number | null, parentId: number | null, g: GeneratedExercise): Card {
  const d = db.raw()
  const order = (d.prepare('SELECT COALESCE(MAX(order_index), -1) + 1 AS n FROM cards WHERE session_id = ?').get(sessionId) as { n: number }).n
  const parts = (g.parts ?? []).filter((p) => p.statement?.trim()).map((p) => ({ label: String(p.label).replace(/[()\s.]/g, '') || '?', statement: p.statement, final_answer: p.final_answer ?? '', revealed_at: null }))
  const info = d.prepare(`INSERT INTO cards (session_id, subject_id, kind, title, topic, problem_latex, final_answer, steps, order_index, origin, parent_card_id, parts)
    VALUES (?, ?, 'exercise', ?, ?, ?, ?, ?, ?, 'generated', ?, ?)`)
    .run(sessionId, subjectId, g.title || 'Exercițiu nou', g.topic || '', g.problem_latex, g.final_answer, g.steps, order, parentId, JSON.stringify(parts))
  return db.getCard(Number(info.lastInsertRowid))!
}

/** "Another exercise like this": the new card goes into the same session as the original. */
export async function generateSimilar(cardId: number, extra = ''): Promise<Card> {
  const card = db.getCard(cardId)
  if (!card) throw new Error('Card not found')
  if (card.kind !== 'exercise') throw new Error('Only exercises can be varied')
  if (card.code_lang) throw new Error('Programming exercises are not supported yet')
  const g = await writeSimilar(card, extra)
  if (!g.problem_latex?.trim()) throw new Error('The AI wrote no exercise; try again')
  return insertGenerated(card.session_id, card.subject_id, card.id, g)
}
