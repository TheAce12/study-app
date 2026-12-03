/**
 * Mock test mode: a timed set of exercises from chosen subjects/topics with all answers hidden, graded
 * at the end. Questions come from your own exercise cards (unsolved and weak ones first); if there are
 * not enough, "Fill with new exercises" writes variants of them. The test runs as a study session (its
 * timer counts), and each answer is checked like a normal attempt, so wrong ones reach the mistake
 * journal too.
 */
import * as db from './db'
import * as svc from './service'
import { insertGenerated, writeSimilar } from './generate'
import { nowIso } from './util'
import type { Card, MockQuestion, MockTest } from '@shared/types'

type Row = Omit<MockTest, 'config' | 'questions'> & { config: string; questions: string }
const parse = (r: Row): MockTest => ({ ...r, config: JSON.parse(r.config), questions: JSON.parse(r.questions) })

export function getMock(id: number): MockTest | null {
  const r = db.raw().prepare('SELECT * FROM mock_tests WHERE id = ?').get(id) as Row | undefined
  if (!r) return null
  const m = parse(r)
  m.cards = m.questions.map((q) => db.getCard(q.card_id)).filter(Boolean) as Card[]
  return m
}

export function listMocks(): MockTest[] {
  return (db.raw().prepare('SELECT * FROM mock_tests ORDER BY id DESC LIMIT 50').all() as Row[]).map(parse)
}

export function runningMock(): MockTest | null {
  const r = db.raw().prepare("SELECT id FROM mock_tests WHERE status = 'running' ORDER BY id DESC LIMIT 1").get() as { id: number } | undefined
  return r ? getMock(r.id) : null
}

/** Candidate exercises: unsolved first, then the ones with most mistakes/hints, then least recently practised. */
function candidates(subjectIds: number[], topics: string[]): Card[] {
  const where = [`c.kind = 'exercise'`, 'c.code_lang IS NULL', "c.problem_latex != ''"]
  const args: unknown[] = []
  if (subjectIds.length) { where.push(`c.subject_id IN (${subjectIds.map(() => '?').join(',')})`); args.push(...subjectIds) }
  if (topics.length) { where.push(`c.topic IN (${topics.map(() => '?').join(',')})`); args.push(...topics) }
  const rows = db.raw().prepare(`SELECT c.id,
      EXISTS (SELECT 1 FROM attempts a WHERE a.card_id = c.id AND a.verdict = 'correct') AS solved,
      (SELECT COUNT(*) FROM attempts a WHERE a.card_id = c.id AND a.verdict != 'correct') + json_array_length(COALESCE(c.hints, '[]')) AS trouble,
      COALESCE((SELECT MAX(a.created_at) FROM attempts a WHERE a.card_id = c.id), '') AS last
    FROM cards c WHERE ${where.join(' AND ')}`).all(...args) as { id: number; solved: number; trouble: number; last: string }[]
  // A little randomness so two tests on the same topics differ.
  const scored = rows.map((r) => ({ id: r.id, s: (r.solved ? 0 : 10) + r.trouble * 2 + Math.random() * 4 - (r.last ? 1 : 0) }))
  scored.sort((a, b) => b.s - a.s)
  return scored.map((r) => db.getCard(r.id)!).filter(Boolean)
}

export async function startMock(cfg: MockTest['config']): Promise<MockTest> {
  if (runningMock()) throw new Error('A mock test is already running: finish or submit it first')
  const count = Math.max(1, Math.min(30, Math.round(cfg.count) || 10))
  const minutes = Math.max(1, Math.min(300, Math.round(cfg.minutes) || count * 6))
  let picked = candidates(cfg.subjectIds ?? [], cfg.topics ?? []).slice(0, count)
  if (!picked.length && !cfg.generate) throw new Error('No exercises match. Pick other subjects/topics, or turn on "Fill with new exercises".')

  const subjects = db.listSubjects()
  const subjectId = cfg.subjectIds?.length === 1 ? cfg.subjectIds[0] : picked[0]?.subject_id ?? null
  const subjectName = subjects.find((s) => s.id === subjectId)?.name ?? ''
  const title = `Test de antrenament${subjectName ? ` – ${subjectName}` : ''}${cfg.topics?.length === 1 ? ` – ${cfg.topics[0]}` : ''}`
  // The test is a study session; its timer runs while the test does.
  const session = db.createSession(subjectId, title, true, false)

  // Too few exercises: write variants of the weakest ones (at most 6, three at a time).
  if (picked.length < count && cfg.generate) {
    const bases = picked.length ? picked : candidates(cfg.subjectIds ?? [], []).slice(0, 3)
    if (!bases.length) throw new Error('There are no exercises to base new ones on yet')
    const need = Math.min(6, count - picked.length)
    const made: Card[] = []
    for (let i = 0; i < need; i += 3) {
      const batch = await Promise.all(Array.from({ length: Math.min(3, need - i) }, (_, k) => {
        const base = bases[(i + k) % bases.length]
        return writeSimilar(base, 'for a timed mock test').then((g) => insertGenerated(session.id, base.subject_id, base.id, g)).catch(() => null)
      }))
      made.push(...(batch.filter(Boolean) as Card[]))
    }
    picked = [...picked, ...made]
  }
  if (!picked.length) throw new Error('Could not put a test together')

  const questions: MockQuestion[] = picked.map((c) => ({ card_id: c.id, answer: '', verdict: null, feedback: '', attempt_id: null }))
  const info = db.raw().prepare(`INSERT INTO mock_tests (title, config, questions, session_id, status, started_at, time_limit_sec)
    VALUES (?, ?, ?, ?, 'running', ?, ?)`).run(title, JSON.stringify({ ...cfg, count, minutes }), JSON.stringify(questions), session.id, nowIso(), minutes * 60)
  return getMock(Number(info.lastInsertRowid))!
}

export function saveAnswer(id: number, index: number, answer: string): void {
  const m = getMock(id)
  if (!m || m.status !== 'running' || !m.questions[index]) return
  m.questions[index].answer = answer
  db.raw().prepare('UPDATE mock_tests SET questions = ? WHERE id = ?').run(JSON.stringify(m.questions), id)
}

/** Ends the test and grades every answer (three at a time). */
export async function submitMock(id: number, onProgress: () => void): Promise<MockTest> {
  const m = getMock(id)
  if (!m) throw new Error('Mock test not found')
  if (m.status !== 'running') return m
  const finished = nowIso()
  const duration = Math.min(m.time_limit_sec, Math.round((Date.parse(finished) - Date.parse(m.started_at)) / 1000))
  db.raw().prepare("UPDATE mock_tests SET status = 'grading', finished_at = ?, duration_sec = ? WHERE id = ?").run(finished, duration, id)
  if (m.session_id) db.stopSession(m.session_id)
  onProgress()

  const qs = m.questions
  const save = (): void => { db.raw().prepare('UPDATE mock_tests SET questions = ? WHERE id = ?').run(JSON.stringify(qs), id) }
  for (let i = 0; i < qs.length; i += 3) {
    await Promise.all(qs.slice(i, i + 3).map(async (q) => {
      if (!q.answer.trim()) { q.verdict = 'unanswered'; q.feedback = 'Fără răspuns.'; return }
      try {
        const a = await svc.checkAttempt(q.card_id, q.answer, null)
        q.verdict = a.verdict
        q.feedback = a.feedback
        q.attempt_id = a.id
      } catch (e) {
        q.verdict = null
        q.feedback = `Could not grade: ${String((e as Error).message ?? e)}`
      }
    }))
    save()
    onProgress()
  }
  const score = qs.reduce((s, q) => s + (q.verdict === 'correct' ? 1 : q.verdict === 'partial' ? 0.5 : 0), 0)
  // Per topic, for the report.
  const byTopic = new Map<string, { n: number; pts: number }>()
  for (const q of qs) {
    const c = db.getCard(q.card_id)
    const t = c?.topic || '(no topic)'
    const e = byTopic.get(t) ?? { n: 0, pts: 0 }
    e.n++
    e.pts += q.verdict === 'correct' ? 1 : q.verdict === 'partial' ? 0.5 : 0
    byTopic.set(t, e)
  }
  const weak = [...byTopic.entries()].filter(([, e]) => e.pts / e.n < 0.6).map(([t]) => t)
  const summary = weak.length ? `De recapitulat: ${weak.join(', ')}.` : 'Foarte bine: niciun subiect sub 60%.'
  db.raw().prepare("UPDATE mock_tests SET status = 'done', score = ?, max_score = ?, summary = ? WHERE id = ?").run(score, qs.length, summary, id)
  return getMock(id)!
}

export function deleteMock(id: number): void {
  db.raw().prepare('DELETE FROM mock_tests WHERE id = ?').run(id)
}

/** Topics that have exercises, per subject (for the setup form). */
export function topicsBySubject(): { subject_id: number | null; subject: string | null; topic: string; cards: number }[] {
  return db.raw().prepare(`SELECT c.subject_id, s.name AS subject, c.topic, COUNT(*) AS cards FROM cards c LEFT JOIN subjects s ON s.id = c.subject_id
    WHERE c.kind = 'exercise' AND c.code_lang IS NULL AND TRIM(c.topic) != '' GROUP BY c.subject_id, c.topic ORDER BY s.name, c.topic`).all() as { subject_id: number | null; subject: string | null; topic: string; cards: number }[]
}
