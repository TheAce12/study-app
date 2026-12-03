/**
 * Mistake journal: every wrong attempt (and every whiteboard check that finds an error) is kept with
 * the AI's reason and a short error-pattern tag. Once a week the AI groups the week's mistakes by
 * pattern ("greșeli de semn la mutarea termenilor") with an explanation and advice.
 */
import * as db from './db'
import { runStructured } from './ai'
import { RO, aiCwd, isoWeek, str, weekStart } from './util'
import type { Card, Mistake, MistakeDigest, MistakeGroup } from '@shared/types'

const SELECT = `
  SELECT m.*, c.title AS card_title, COALESCE(c.topic, '') AS topic, sub.name AS subject_name
  FROM mistakes m JOIN cards c ON c.id = m.card_id LEFT JOIN subjects sub ON sub.id = c.subject_id`

export function listMistakes(filter: { pattern?: string; subjectId?: number | null } = {}): Mistake[] {
  const where: string[] = []
  const args: unknown[] = []
  if (filter.pattern) { where.push('m.pattern = ?'); args.push(filter.pattern) }
  if (filter.subjectId) { where.push('c.subject_id = ?'); args.push(filter.subjectId) }
  return db.raw().prepare(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.created_at DESC LIMIT 1000`).all(...args) as Mistake[]
}

/** Tags already in use, most frequent first: the AI reuses them so the same error gets the same name. */
export function knownPatterns(limit = 40): string[] {
  return (db.raw().prepare(`SELECT pattern, COUNT(*) n FROM mistakes WHERE pattern != '' GROUP BY pattern ORDER BY n DESC LIMIT ?`)
    .all(limit) as { pattern: string }[]).map((r) => r.pattern)
}

export function addMistake(m: { cardId: number; attemptId?: number | null; source: 'attempt' | 'board'; part?: string | null; answer?: string; reason: string; pattern: string }): void {
  db.raw().prepare('INSERT INTO mistakes (card_id, attempt_id, source, part, answer, reason, pattern) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(m.cardId, m.attemptId ?? null, m.source, m.part ?? null, m.answer ?? '', m.reason, normPattern(m.pattern))
}

/** Lower-case first letter, no trailing period, at most ~60 chars. */
const normPattern = (p: string): string => {
  const t = (p ?? '').trim().replace(/[.。]+$/, '').slice(0, 60)
  return t ? t[0].toLowerCase() + t.slice(1) : ''
}

/** Prompt lines for the pattern tag, shared by attempt checking and whiteboard checks. */
export function patternRules(): string {
  const known = knownPatterns()
  return `- pattern: a short error-pattern tag in Romanian (2-6 words, lower case, no period, plain text without LaTeX or symbols like $) naming the KIND of mistake, general enough to recur across exercises, e.g. "greșeală de semn la mutarea termenilor", "derivata funcției compuse", "calcul greșit cu fracții", "condiții de existență omise", "regula lui Bayes aplicată greșit". ${known.length ? `Reuse one of these existing tags if it fits: ${known.map((k) => JSON.stringify(k)).join(', ')}.` : ''} "" if the answer is correct.
- reason: one sentence in Romanian saying what exactly went wrong in this answer (for the student's mistake journal), without stating the correct value. "" if correct.`
}

/** After a whiteboard check: did the tutor find a mistake? If so, journal it. */
export async function journalBoardCheck(card: Card, tutorReply: string): Promise<void> {
  const res = await runStructured<{ has_mistake: boolean; reason: string; pattern: string }>({
    prompt: `A tutor just checked a student's handwritten working on an exercise. Read the tutor's reply and decide whether it found a mistake in the working.

Exercise: ${card.title} (${card.topic})
${card.problem_latex.slice(0, 1500)}

Tutor's reply:
${tutorReply.slice(0, 3000)}

Return JSON:
- has_mistake: true only if the reply says some step of the working is wrong (not just unfinished or unreadable).
${patternRules()}
- ${RO}`,
    schema: { type: 'object', additionalProperties: false, required: ['has_mistake', 'reason', 'pattern'], properties: { has_mistake: { type: 'boolean' }, reason: str, pattern: str } },
    tools: [],
    cwd: aiCwd(),
    maxTurns: 2
  })
  if (res.has_mistake && res.reason?.trim()) addMistake({ cardId: card.id, source: 'board', reason: res.reason, pattern: res.pattern || 'greșeală în rezolvare' })
}

/** Mistakes made before the journal existed have no tag yet: tag them in one call. */
export async function tagUntagged(): Promise<number> {
  const rows = db.raw().prepare(`SELECT m.*, c.title AS card_title, COALESCE(c.topic, '') AS topic, c.problem_latex AS statement,
      c.parts AS parts_json, c.final_answer AS reference
    FROM mistakes m JOIN cards c ON c.id = m.card_id WHERE m.pattern = '' ORDER BY m.id LIMIT 40`).all() as (Mistake & { statement: string; reference: string })[]
  if (!rows.length) return 0
  const res = await runStructured<{ items: { id: number; pattern: string; reason: string }[] }>({
    prompt: `These are wrong answers from a student's study app, each with the exercise and the checker's feedback. Give each one an error-pattern tag and a reason. Compare the answer with the exercise and its reference answer to see what went wrong; if the student's answer itself was lost, say so briefly.

${rows.map((m) => `--- id ${m.id}: ${m.card_title} (${m.topic})${m.part ? `, sub-part ${m.part})` : ''}
Exercise: ${m.statement.slice(0, 700)}
Reference answer: ${m.reference.slice(0, 200)}
Student's answer: ${m.answer.slice(0, 400)}
Checker's feedback: ${m.reason.slice(0, 600)}`).join('\n')}

Return JSON {"items": [{id, pattern, reason}]}, one per id above.
${patternRules().replace(' "" if the answer is correct.', '').replace(' "" if correct.', '')}
- ${RO}`,
    schema: {
      type: 'object', additionalProperties: false, required: ['items'],
      properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'pattern', 'reason'], properties: { id: { type: 'integer' }, pattern: str, reason: str } } } }
    },
    tools: [],
    cwd: aiCwd(),
    maxTurns: 3
  })
  const upd = db.raw().prepare(`UPDATE mistakes SET pattern = ?, reason = CASE WHEN ? != '' THEN ? ELSE reason END WHERE id = ? AND pattern = ''`)
  let n = 0
  for (const it of res.items ?? []) {
    const p = normPattern(it.pattern)
    if (!p) continue
    upd.run(p, it.reason ?? '', it.reason ?? '', it.id)
    n++
  }
  return n
}

export function getDigest(week = isoWeek()): MistakeDigest | null {
  const r = db.raw().prepare('SELECT * FROM mistake_digests WHERE week = ?').get(week) as { week: string; groups: string; created_at: string } | undefined
  return r ? { ...r, groups: JSON.parse(r.groups) as MistakeGroup[] } : null
}

export function listDigests(): MistakeDigest[] {
  return (db.raw().prepare('SELECT * FROM mistake_digests ORDER BY week DESC LIMIT 26').all() as { week: string; groups: string; created_at: string }[])
    .map((r) => ({ ...r, groups: JSON.parse(r.groups) as MistakeGroup[] }))
}

/** Mistakes of one ISO week (Monday 00:00 local to the next Monday). */
function weekMistakes(start: Date): Mistake[] {
  const end = new Date(start)
  end.setDate(end.getDate() + 7)
  return db.raw().prepare(`${SELECT} WHERE m.created_at >= ? AND m.created_at < ? ORDER BY m.id`).all(start.toISOString(), end.toISOString()) as Mistake[]
}

/** The weekly automatic run: last week's grouping, built once, if last week had mistakes. */
export async function ensureLastWeekDigest(): Promise<void> {
  const lastWeek = weekStart()
  lastWeek.setDate(lastWeek.getDate() - 7)
  await buildDigest(lastWeek, true)
}

/**
 * Groups one week's mistakes (default: this week) by pattern with an explanation and advice (AI,
 * Romanian). Regenerated on request; `ifMissing` only builds it when that week has none yet.
 */
export async function buildDigest(start: Date = weekStart(), ifMissing = false): Promise<MistakeDigest | null> {
  const week = isoWeek(start)
  if (ifMissing && getDigest(week)) return getDigest(week)
  const items = weekMistakes(start)
  if (!items.length) return null
  const res = await runStructured<{ groups: MistakeGroup[] }>({
    prompt: `Group a student's mistakes from this week by error pattern, to help them see what they keep getting wrong. The student prepares for the Romanian baccalaureate.

Mistakes (id, exercise, topic, tag, what went wrong):
${items.map((m) => `- ${m.id}: ${m.card_title} | ${m.topic} | ${m.pattern || '(untagged)'} | ${m.reason.slice(0, 300)}`).join('\n')}

Return JSON {"groups": [...]}, biggest group first. Merge tags that name the same kind of error. Each group:
- pattern: the group's name in Romanian (2-7 words, plain text, no LaTeX), e.g. "greșeli de semn la mutarea termenilor".
- count: how many mistakes it holds.
- explanation: 1-2 sentences on what the student keeps doing wrong and why it happens.
- advice: one concrete habit or check to stop it (e.g. "după ce muți un termen, verifică semnul înainte de a calcula").
- mistake_ids: the ids in this group.
Every id belongs to exactly one group. ${RO} Math in LaTeX $...$.`,
    schema: {
      type: 'object', additionalProperties: false, required: ['groups'],
      properties: {
        groups: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['pattern', 'count', 'explanation', 'advice', 'mistake_ids'],
            properties: { pattern: str, count: { type: 'integer' }, explanation: str, advice: str, mistake_ids: { type: 'array', items: { type: 'integer' } } }
          }
        }
      }
    },
    tools: [],
    cwd: aiCwd(),
    maxTurns: 3
  })
  const groups = (res.groups ?? []).filter((g) => g.pattern?.trim())
  db.raw().prepare('INSERT INTO mistake_digests (week, groups) VALUES (?, ?) ON CONFLICT(week) DO UPDATE SET groups = excluded.groups, created_at = excluded.created_at')
    .run(week, JSON.stringify(groups))
  return getDigest(week)
}

/** Pattern counts over all time, for the filter chips. */
export function patternCounts(): { pattern: string; count: number }[] {
  return db.raw().prepare(`SELECT pattern, COUNT(*) AS count FROM mistakes WHERE pattern != '' GROUP BY pattern ORDER BY count DESC`).all() as { pattern: string; count: number }[]
}
