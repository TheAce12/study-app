/**
 * Formula sheet: the formulas, properties and definitions from a subject's cards, gathered by the AI
 * into one Markdown sheet per subject (grouped by topic, math in LaTeX). The sheet is editable; an
 * update only adds what the newer cards bring and keeps the student's own edits.
 */
import * as db from './db'
import { runStructured } from './ai'
import { RO, aiCwd, str } from './util'
import type { FormulaSheet } from '@shared/types'

export function getSheet(subjectId: number): FormulaSheet {
  const subject = db.listSubjects().find((s) => s.id === subjectId)
  if (!subject) throw new Error('Subject not found')
  const r = db.raw().prepare('SELECT * FROM formula_sheets WHERE subject_id = ?').get(subjectId) as { content: string; card_ids: string; updated_at: string } | undefined
  const ids: number[] = r ? JSON.parse(r.card_ids) : []
  const total = (db.raw().prepare(`SELECT COUNT(*) n FROM cards WHERE subject_id = ? AND (steps != '' OR explanation != '' OR official_solution IS NOT NULL)`).get(subjectId) as { n: number }).n
  return { subject_id: subjectId, subject: subject.name, content: r?.content ?? '', updated_at: r?.updated_at ?? null, card_ids: ids, pending: Math.max(0, total - ids.length) }
}

export function saveSheet(subjectId: number, content: string): void {
  db.raw().prepare(`INSERT INTO formula_sheets (subject_id, content) VALUES (?, ?)
    ON CONFLICT(subject_id) DO UPDATE SET content = excluded.content, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(subjectId, content)
}

/** Pulls formulas from the subject's cards that are not in the sheet yet (up to 40 cards per run). */
export async function updateSheet(subjectId: number): Promise<FormulaSheet> {
  const sheet = getSheet(subjectId)
  const done = new Set(sheet.card_ids)
  const cards = (db.raw().prepare(`SELECT id, kind, title, topic, problem_latex, steps, summary, explanation, official_solution FROM cards
    WHERE subject_id = ? AND (steps != '' OR explanation != '' OR official_solution IS NOT NULL) ORDER BY id`).all(subjectId) as
    { id: number; kind: string; title: string; topic: string; problem_latex: string; steps: string; summary: string; explanation: string; official_solution: string | null }[])
    .filter((c) => !done.has(c.id)).slice(0, 40)
  if (!cards.length) return sheet
  const res = await runStructured<{ sheet: string }>({
    prompt: `Build the formula sheet ("foaie de formule") for the subject ${sheet.subject}, for a student preparing for the Romanian baccalaureate (BAC).

${sheet.content.trim() ? `The current sheet (the student may have edited it: keep every line they wrote, fix nothing they did not ask for, only add):\n"""\n${sheet.content}\n"""\n` : 'There is no sheet yet.'}

New study cards to pull formulas from:
${cards.map((c) => `--- ${c.title} (${c.topic})\n${c.kind === 'material' ? `${c.summary}\n${c.explanation.slice(0, 2500)}` : `${c.problem_latex.slice(0, 600)}\nSolution:\n${c.steps.slice(0, 2500)}${c.official_solution ? `\nBarem:\n${c.official_solution.slice(0, 1500)}` : ''}`}`).join('\n\n')}

Return JSON {"sheet": "..."}: the whole updated sheet as Markdown.
- One "## " heading per topic (merge with existing headings of the same topic), topics in a sensible order.
- Each entry: "- **Name**: $formula$" (or $$...$$ on its own line for long ones), then a short note on when to use it or its conditions. Only general formulas, properties, definitions and theorems the solutions use, not the numbers of one exercise. No duplicates.
- Keep it compact: a sheet to revise from the night before the exam. LaTeX must compile in KaTeX. ${RO}`,
    schema: { type: 'object', additionalProperties: false, required: ['sheet'], properties: { sheet: str } },
    tools: [],
    cwd: aiCwd(),
    maxTurns: 3
  })
  if (!res.sheet?.trim()) throw new Error('The AI returned an empty sheet; try again')
  const ids = [...sheet.card_ids, ...cards.map((c) => c.id)]
  db.raw().prepare(`INSERT INTO formula_sheets (subject_id, content, card_ids) VALUES (?, ?, ?)
    ON CONFLICT(subject_id) DO UPDATE SET content = excluded.content, card_ids = excluded.card_ids, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
    .run(subjectId, res.sheet.trim(), JSON.stringify(ids))
  return getSheet(subjectId)
}
