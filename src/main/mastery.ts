/**
 * Topic mastery: how well each topic is known, from correct attempts, hints, wrong attempts, answers
 * revealed without solving, and how long ago it was practised (knowledge fades without practice).
 */
import * as db from './db'
import type { TopicMastery } from '@shared/types'

export function topicMastery(): TopicMastery[] {
  const rows = db.raw().prepare(`
    WITH per_card AS (
      SELECT c.id, c.subject_id, COALESCE(NULLIF(TRIM(c.topic), ''), '(no topic)') AS topic,
        EXISTS (SELECT 1 FROM attempts a WHERE a.card_id = c.id AND a.verdict = 'correct') AS solved,
        (SELECT COUNT(*) FROM attempts a WHERE a.card_id = c.id AND a.verdict != 'correct') AS wrong,
        json_array_length(COALESCE(c.hints, '[]')) AS hints,
        (c.answer_revealed_at IS NOT NULL OR c.parts LIKE '%"revealed_at":"%') AS revealed,
        MAX(COALESCE((SELECT MAX(a.created_at) FROM attempts a WHERE a.card_id = c.id), ''),
            COALESCE((SELECT MAX(f.last_reviewed_at) FROM flashcards f WHERE f.card_id = c.id), ''),
            COALESCE((SELECT MAX(m.created_at) FROM chat_messages m WHERE m.card_id = c.id AND m.role = 'user'), '')) AS last
      FROM cards c WHERE c.kind = 'exercise'
    )
    SELECT p.subject_id, sub.name AS subject, sub.color AS color, p.topic, COUNT(*) AS cards,
      SUM(p.solved) AS solved, SUM(p.wrong) AS wrong, SUM(p.hints) AS hints, SUM(p.revealed AND NOT p.solved) AS revealed,
      NULLIF(MAX(p.last), '') AS last_practiced
    FROM per_card p LEFT JOIN subjects sub ON sub.id = p.subject_id
    GROUP BY p.subject_id, p.topic
    ORDER BY sub.name, p.topic`).all() as Omit<TopicMastery, 'mastery' | 'days_since'>[]
  const now = Date.now()
  return rows.map((r) => {
    const days = r.last_practiced ? Math.max(0, (now - Date.parse(r.last_practiced)) / 86400000) : null
    // Share of exercises solved, minus help and errors per exercise; then fades with time since practice
    // (half-life about 30 days, never below 40% of the score).
    const base = r.solved / r.cards - 0.1 * (r.hints / r.cards) - 0.08 * (r.wrong / r.cards) - 0.25 * (r.revealed / r.cards)
    const fade = days === null ? 0.5 : 0.4 + 0.6 * Math.pow(0.5, days / 30)
    const mastery = Math.max(0, Math.min(1, base * fade))
    return { ...r, days_since: days === null ? null : Math.round(days), mastery: Math.round(mastery * 100) / 100 }
  })
}
