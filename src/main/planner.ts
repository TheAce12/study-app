/**
 * Exam planner: exam dates per subject, and a 7-day study plan the AI builds from the days left, weak
 * topics, topic mastery, the review queue forecast and the daily goal. The plan is kept until it is
 * remade (the Planner page remakes it once a day when it is out of date).
 */
import * as db from './db'
import { runStructured } from './ai'
import { topicMastery } from './mastery'
import { forecast } from './review'
import { RO, aiCwd, localDay, str } from './util'
import type { Exam, PlanItem, StudyPlan } from '@shared/types'

export function listExams(): Exam[] {
  const rows = db.raw().prepare(`SELECT e.id, e.subject_id, e.title, e.exam_date, e.notes, s.name AS subject_name, s.color AS subject_color
    FROM exams e LEFT JOIN subjects s ON s.id = e.subject_id ORDER BY e.exam_date`).all() as Omit<Exam, 'days_left'>[]
  const today = new Date(localDay() + 'T00:00:00')
  return rows.map((e) => ({ ...e, days_left: Math.round((new Date(e.exam_date + 'T00:00:00').getTime() - today.getTime()) / 86400000) }))
}

export function saveExam(e: { id?: number; subject_id: number | null; title: string; exam_date: string; notes?: string }): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.exam_date)) throw new Error('Pick the exam date')
  const title = e.title.trim() || 'Exam'
  if (e.id) db.raw().prepare('UPDATE exams SET subject_id = ?, title = ?, exam_date = ?, notes = ? WHERE id = ?').run(e.subject_id, title, e.exam_date, e.notes ?? '', e.id)
  else db.raw().prepare('INSERT INTO exams (subject_id, title, exam_date, notes) VALUES (?, ?, ?, ?)').run(e.subject_id, title, e.exam_date, e.notes ?? '')
}

export function deleteExam(id: number): void {
  db.raw().prepare('DELETE FROM exams WHERE id = ?').run(id)
}

export function latestPlan(): StudyPlan | null {
  const r = db.raw().prepare('SELECT * FROM plans ORDER BY id DESC LIMIT 1').get() as (Omit<StudyPlan, 'days'> & { days: string }) | undefined
  return r ? { ...r, days: JSON.parse(r.days) } : null
}

/** Minutes studied per subject over the last 14 days. */
function recentMinutes(): { subject: string; minutes: number }[] {
  const since = new Date(Date.now() - 14 * 86400000).toISOString()
  return (db.raw().prepare(`SELECT COALESCE(sub.name, 'Unassigned') AS subject, SUM(s.duration_sec) / 60.0 AS minutes
    FROM sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id WHERE s.started_at >= ? GROUP BY s.subject_id`).all(since) as { subject: string; minutes: number }[])
    .map((r) => ({ ...r, minutes: Math.round(r.minutes) }))
}

export async function makePlan(note = ''): Promise<StudyPlan> {
  const exams = listExams().filter((e) => e.days_left >= 0)
  const mastery = topicMastery()
  const weak = db.getStats().weakTopics
  const due = forecast(7)
  const goal = Number(db.getSettings().dailyGoal ?? 90) || 90
  const subjects = db.listSubjects().map((s) => s.name)
  const today = new Date()
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() + i); return localDay(d) })

  const res = await runStructured<{ days: { date: string; items: PlanItem[] }[]; note: string }>({
    prompt: `Make a 7-day study plan for a student preparing for the Romanian baccalaureate (BAC), from their real study data.

Today: ${localDay()} (${today.toLocaleDateString('en-GB', { weekday: 'long' })}). Plan these dates: ${days.join(', ')}.
Daily study goal: ${goal} minutes (weekends may be a little longer, one lighter day is fine).

Exams (date, days left):
${exams.length ? exams.map((e) => `- ${e.subject_name ?? '?'}: ${e.title} on ${e.exam_date} (${e.days_left} days left)${e.notes ? ` — ${e.notes}` : ''}`).join('\n') : '- none entered: plan across their subjects evenly'}

Subjects: ${subjects.join(', ') || '(none yet)'}
Minutes studied per subject in the last 14 days: ${recentMinutes().map((r) => `${r.subject} ${r.minutes}`).join(', ') || 'none'}

Topic mastery (0 = not known, 1 = mastered; days since last practice):
${mastery.slice(0, 40).map((m) => `- ${m.subject ?? '?'} / ${m.topic}: ${m.mastery} (${m.solved}/${m.cards} solved, ${m.wrong} wrong, ${m.hints} hints, ${m.days_since ?? 'never'} days)`).join('\n') || '- no data yet'}

Weak topics (highest first): ${weak.slice(0, 10).map((w) => `${w.subject ?? '?'} / ${w.topic} (score ${w.score})`).join('; ') || 'none'}

Flashcard reviews due per day: ${due.map((d) => `${d.date} ${d.due}`).join(', ')} (about 1 minute per card).
${note ? `\nThe student's wishes for this plan: ${note}\n` : ''}
Rules:
- Each day: first the flashcard review (kind "review", minutes ≈ cards due, at least 10 if any are due), then 2-4 blocks.
- Weight subjects by exam closeness and weakness: an exam within 3 weeks gets most of the time; weak and fading topics (low mastery, many days since practice) come back regularly; strong topics only now and then.
- kinds: "review" (flashcards), "practice" (exercises on a topic; the app can generate similar exercises), "learn" (material/theory on a topic not studied yet), "mock" (a timed mock test, at most twice a week, more in the last 2 weeks before an exam), "rest" (a short break day note).
- Each item: subject (one of the subjects above, exact name), topic (a real topic from the data when possible), minutes (multiples of 5), why (one short sentence in Romanian).
- note: 1-2 sentences in Romanian summing up the week's focus.
${RO}`,
    schema: {
      type: 'object', additionalProperties: false, required: ['days', 'note'],
      properties: {
        note: str,
        days: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['date', 'items'],
            properties: {
              date: str,
              items: {
                type: 'array',
                items: {
                  type: 'object', additionalProperties: false, required: ['subject', 'topic', 'minutes', 'kind', 'why'],
                  properties: { subject: str, topic: str, minutes: { type: 'integer' }, kind: { type: 'string', enum: ['review', 'practice', 'learn', 'mock', 'rest'] }, why: str }
                }
              }
            }
          }
        }
      }
    },
    tools: [],
    cwd: aiCwd(),
    maxTurns: 3
  })
  const info = db.raw().prepare('INSERT INTO plans (made_on, days, note) VALUES (?, ?, ?)').run(localDay(), JSON.stringify(res.days ?? []), res.note ?? '')
  db.raw().prepare('DELETE FROM plans WHERE id < ?').run(Number(info.lastInsertRowid) - 20)
  return latestPlan()!
}
