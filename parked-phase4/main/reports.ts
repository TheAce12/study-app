/**
 * Weekly report: hours, cards solved, accuracy, flashcard reviews, mock tests, top mistake patterns,
 * daily-goal days, focus nudges, and what to review next week. The numbers are computed by the app; the
 * AI writes the readable part (Romanian). Built once a week for the week before (automatically), and on
 * request for the week so far. Kept in the Reports page.
 */
import * as db from './db'
import { runStructured } from './ai'
import { distractions } from './focus'
import { topicMastery } from './mastery'
import { RO, aiCwd, isoWeek, localDay, str, weekStart } from './util'

export interface WeekStats {
  week: string
  from: string
  to: string
  minutes: number
  goal: number
  goalDays: number
  daysStudied: number
  perSubject: { subject: string; minutes: number }[]
  perDay: { day: string; minutes: number }[]
  attempts: number
  correct: number
  partial: number
  wrong: number
  accuracy: number | null
  cardsSolved: number
  newCards: number
  reviews: number
  reviewRecall: number | null
  mocks: { title: string; pct: number }[]
  mistakes: number
  topPatterns: { pattern: string; count: number }[]
  distractions: { app: string; count: number }[]
}

export interface WeeklyReport { week: string; stats: WeekStats; content: string; created_at: string }

export function weekStats(start: Date): WeekStats {
  const end = new Date(start)
  end.setDate(end.getDate() + 7)
  const a = start.toISOString()
  const b = end.toISOString()
  const d = db.raw()
  const goal = Number(db.getSettings().dailyGoal ?? 90) || 90
  const days = db.getStats().days.filter((x) => x.day >= localDay(start) && x.day < localDay(end))
  const perSubject = (d.prepare(`SELECT COALESCE(sub.name, 'Unassigned') AS subject, SUM(s.duration_sec) / 60.0 AS minutes
    FROM sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id WHERE s.started_at >= ? AND s.started_at < ? GROUP BY s.subject_id ORDER BY minutes DESC`).all(a, b) as { subject: string; minutes: number }[])
    .map((r) => ({ subject: r.subject, minutes: Math.round(r.minutes) })).filter((r) => r.minutes > 0)
  const v = d.prepare(`SELECT verdict, COUNT(*) n FROM attempts WHERE created_at >= ? AND created_at < ? GROUP BY verdict`).all(a, b) as { verdict: string; n: number }[]
  const n = (k: string): number => v.find((x) => x.verdict === k)?.n ?? 0
  const attempts = n('correct') + n('partial') + n('incorrect')
  const reviews = d.prepare(`SELECT COUNT(*) n, SUM(grade >= 3) ok FROM flashcard_reviews WHERE reviewed_at >= ? AND reviewed_at < ?`).get(a, b) as { n: number; ok: number | null }
  const mocks = (d.prepare(`SELECT title, score, max_score FROM mock_tests WHERE status = 'done' AND started_at >= ? AND started_at < ?`).all(a, b) as { title: string; score: number; max_score: number }[])
    .map((m) => ({ title: m.title, pct: m.max_score ? Math.round((m.score / m.max_score) * 100) : 0 }))
  const minutes = days.reduce((s, x) => s + x.minutes, 0)
  return {
    week: isoWeek(start), from: localDay(start), to: localDay(new Date(end.getTime() - 86400000)),
    minutes, goal, goalDays: days.filter((x) => x.minutes >= goal).length, daysStudied: days.filter((x) => x.minutes > 0).length,
    perSubject, perDay: days,
    attempts, correct: n('correct'), partial: n('partial'), wrong: n('incorrect'),
    accuracy: attempts ? Math.round(((n('correct') + n('partial') * 0.5) / attempts) * 100) : null,
    cardsSolved: (d.prepare(`SELECT COUNT(DISTINCT card_id) n FROM attempts WHERE verdict = 'correct' AND created_at >= ? AND created_at < ?`).get(a, b) as { n: number }).n,
    newCards: (d.prepare(`SELECT COUNT(*) n FROM cards WHERE created_at >= ? AND created_at < ?`).get(a, b) as { n: number }).n,
    reviews: reviews.n, reviewRecall: reviews.n ? Math.round(((reviews.ok ?? 0) / reviews.n) * 100) : null,
    mocks,
    mistakes: (d.prepare(`SELECT COUNT(*) n FROM mistakes WHERE created_at >= ? AND created_at < ?`).get(a, b) as { n: number }).n,
    topPatterns: d.prepare(`SELECT pattern, COUNT(*) AS count FROM mistakes WHERE pattern != '' AND created_at >= ? AND created_at < ? GROUP BY pattern ORDER BY count DESC LIMIT 5`).all(a, b) as { pattern: string; count: number }[],
    distractions: distractions(a, b)
  }
}

export function getReport(week: string): WeeklyReport | null {
  const r = db.raw().prepare('SELECT * FROM weekly_reports WHERE week = ?').get(week) as { week: string; stats: string; content: string; created_at: string } | undefined
  return r ? { ...r, stats: JSON.parse(r.stats) } : null
}

export function listReports(): WeeklyReport[] {
  return (db.raw().prepare('SELECT * FROM weekly_reports ORDER BY week DESC LIMIT 52').all() as { week: string; stats: string; content: string; created_at: string }[])
    .map((r) => ({ ...r, stats: JSON.parse(r.stats) }))
}

/** Builds (or rebuilds) the report of the week starting `start` (default: this week so far). */
export async function buildReport(start: Date = weekStart(), ifMissing = false): Promise<WeeklyReport | null> {
  const week = isoWeek(start)
  if (ifMissing && getReport(week)) return getReport(week)
  const s = weekStats(start)
  if (!s.minutes && !s.attempts && !s.reviews && !s.newCards) return null
  const weak = topicMastery().filter((t) => t.mastery < 0.6).sort((x, y) => x.mastery - y.mastery).slice(0, 8)
  const exams = db.raw().prepare(`SELECT e.title, e.exam_date, s.name AS subject FROM exams e LEFT JOIN subjects s ON s.id = e.subject_id WHERE e.exam_date >= ? ORDER BY e.exam_date LIMIT 5`).all(localDay()) as { title: string; exam_date: string; subject: string | null }[]
  const res = await runStructured<{ report: string }>({
    prompt: `Write a student's weekly study report. They prepare for the Romanian baccalaureate (BAC). Be honest and encouraging, concrete, short.

Week ${s.week} (${s.from} to ${s.to}). The app's numbers:
${JSON.stringify(s, null, 1)}

Weakest topics right now (mastery 0-1, days since practice): ${weak.map((t) => `${t.subject ?? '?'} / ${t.topic}: ${t.mastery} (${t.days_since ?? 'never'} days)`).join('; ') || 'none'}
Upcoming exams: ${exams.map((e) => `${e.subject ?? ''} ${e.title} on ${e.exam_date}`).join('; ') || 'none entered'}

Return JSON {"report": "..."}: Markdown, in this order:
1. "## Pe scurt": 2-3 sentences on the week (time vs the daily goal of ${s.goal} min, consistency, accuracy).
2. "## Ce a mers bine": 1-3 bullets.
3. "## Greșelile săptămânii": the top mistake patterns and one concrete tip each (skip if none).
4. "## De recapitulat săptămâna viitoare": 3-6 bullets naming real topics from the data (weak, fading or tied to an upcoming exam), each with what to do (e.g. "5 exerciții noi", "flashcards", "un test de antrenament").
5. "## Obiectiv": one measurable goal for next week.
Use only the numbers given; don't invent any. ${RO}`,
    schema: { type: 'object', additionalProperties: false, required: ['report'], properties: { report: str } },
    tools: [],
    cwd: aiCwd(),
    maxTurns: 3
  })
  db.raw().prepare(`INSERT INTO weekly_reports (week, stats, content) VALUES (?, ?, ?)
    ON CONFLICT(week) DO UPDATE SET stats = excluded.stats, content = excluded.content, created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
    .run(week, JSON.stringify(s), res.report ?? '')
  return getReport(week)
}

/** The weekly automatic run: last week's report, once. */
export async function ensureLastWeekReport(): Promise<void> {
  const last = weekStart()
  last.setDate(last.getDate() - 7)
  await buildReport(last, true)
}
