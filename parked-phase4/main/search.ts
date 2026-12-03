/**
 * Global search across card problems and solutions, attempts, tutor chats, session notes, mistakes and
 * file titles. Diacritics and case don't matter ("derivata" finds "derivată"); every word must appear.
 * Results point at the exact card, chat message or session. The data of one student is small, so the
 * search runs over the rows directly (no index to keep in sync).
 */
import * as db from './db'

export interface SearchHit {
  kind: 'card' | 'attempt' | 'chat' | 'session' | 'mistake' | 'file'
  cardId: number | null
  sessionId: number | null
  messageId: number | null
  title: string
  subtitle: string
  snippet: string
  score: number
}

/** Same length as the input: each char lower-cased with its accent removed, so indexes line up. */
const fold = (s: string): string => {
  let out = ''
  for (const ch of s) {
    const base = ch.normalize('NFD')[0] ?? ch
    out += (base.length === ch.length ? base : ch).toLowerCase()
  }
  return out
}

function snippet(text: string, terms: string[]): string {
  const f = fold(text)
  let at = -1
  for (const t of terms) { const i = f.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i }
  if (at < 0) return text.slice(0, 140)
  const start = Math.max(0, at - 60)
  const end = Math.min(text.length, at + 100)
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '')
}

export function search(query: string, limit = 60): SearchHit[] {
  const terms = fold(query).split(/\s+/).filter((t) => t.length >= 2)
  if (!terms.length) return []
  const d = db.raw()
  const hits: SearchHit[] = []
  const matches = (text: string): boolean => { const f = fold(text); return terms.every((t) => f.includes(t)) }

  for (const c of d.prepare(`SELECT c.id, c.session_id, c.title, c.topic, c.problem_latex, c.steps, c.summary, c.explanation, c.final_answer, c.official_solution, s.name AS subject
    FROM cards c LEFT JOIN subjects s ON s.id = c.subject_id`).all() as { id: number; session_id: number; title: string; topic: string; problem_latex: string; steps: string; summary: string; explanation: string; final_answer: string; official_solution: string | null; subject: string | null }[]) {
    const head = `${c.title} ${c.topic}`
    const body = [c.problem_latex, c.summary, c.explanation, c.steps, c.official_solution ?? ''].join('\n')
    if (!matches(`${head}\n${body}`)) continue
    const inHead = matches(head)
    hits.push({ kind: 'card', cardId: c.id, sessionId: c.session_id, messageId: null, title: c.title, subtitle: [c.subject, c.topic].filter(Boolean).join(' · '), snippet: snippet(inHead ? c.problem_latex || c.summary : body, terms), score: inHead ? 3 : 2 })
  }
  for (const a of d.prepare(`SELECT a.id, a.card_id, a.answer_latex, a.feedback, a.verdict, c.title, c.session_id FROM attempts a JOIN cards c ON c.id = a.card_id`).all() as { id: number; card_id: number; answer_latex: string; feedback: string; verdict: string; title: string; session_id: number }[]) {
    const text = `${a.answer_latex}\n${a.feedback}`
    if (!matches(text)) continue
    hits.push({ kind: 'attempt', cardId: a.card_id, sessionId: a.session_id, messageId: null, title: a.title, subtitle: `attempt · ${a.verdict}`, snippet: snippet(text, terms), score: 1 })
  }
  for (const m of d.prepare(`SELECT m.id, m.card_id, m.role, m.content, c.title, c.session_id FROM chat_messages m JOIN cards c ON c.id = m.card_id WHERE m.role != 'error'`).all() as { id: number; card_id: number; role: string; content: string; title: string; session_id: number }[]) {
    if (!matches(m.content)) continue
    hits.push({ kind: 'chat', cardId: m.card_id, sessionId: m.session_id, messageId: m.id, title: m.title, subtitle: m.role === 'user' ? 'you asked the tutor' : 'tutor', snippet: snippet(m.content, terms), score: 1.5 })
  }
  for (const s of d.prepare(`SELECT s.id, s.topic, s.notes, s.started_at, sub.name AS subject FROM sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id`).all() as { id: number; topic: string; notes: string; started_at: string; subject: string | null }[]) {
    const text = `${s.topic}\n${s.notes}`
    if (!matches(text)) continue
    hits.push({ kind: 'session', cardId: null, sessionId: s.id, messageId: null, title: s.topic || 'Session', subtitle: `${s.subject ?? 'session'} · ${new Date(s.started_at).toLocaleDateString()}`, snippet: snippet(s.notes || s.topic, terms), score: matches(s.topic) ? 2.5 : 1.5 })
  }
  for (const m of d.prepare(`SELECT m.id, m.card_id, m.reason, m.pattern, c.title, c.session_id FROM mistakes m JOIN cards c ON c.id = m.card_id`).all() as { id: number; card_id: number; reason: string; pattern: string; title: string; session_id: number }[]) {
    const text = `${m.pattern}\n${m.reason}`
    if (!matches(text)) continue
    hits.push({ kind: 'mistake', cardId: m.card_id, sessionId: m.session_id, messageId: null, title: m.title, subtitle: `mistake · ${m.pattern || 'untagged'}`, snippet: snippet(m.reason, terms), score: 1 })
  }
  for (const f of d.prepare(`SELECT id, session_id, doc_title, original_name FROM files`).all() as { id: number; session_id: number; doc_title: string | null; original_name: string }[]) {
    const text = `${f.doc_title ?? ''}\n${f.original_name}`
    if (!matches(text)) continue
    hits.push({ kind: 'file', cardId: null, sessionId: f.session_id, messageId: null, title: f.doc_title || f.original_name, subtitle: 'file', snippet: f.original_name, score: 2 })
  }
  return hits.sort((x, y) => y.score - x.score).slice(0, limit)
}
