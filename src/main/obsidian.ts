/**
 * Export to Obsidian: sessions, cards, topics and subjects as Markdown notes in a folder of the user's
 * vault (picked in Settings; there is no default). LaTeX stays as $...$ / $$...$$, which Obsidian
 * renders; notes link to each other ([[...]]) so the graph and backlinks work.
 *
 * Only the app's own folder inside the vault is written ("Study" by default). Files are rewritten only
 * when their content changed, and notes this exporter wrote earlier that no longer exist are removed;
 * nothing else in the vault is touched.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import * as db from './db'
import { listMistakes } from './mistakes'
import { topicMastery } from './mastery'
import type { Card, Session } from '@shared/types'

const clean = (s: string): string =>
  (s || 'untitled').replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 90) || 'untitled'

const dayOf = (iso: string): string => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const minutes = (sec: number): string => (sec >= 3600 ? `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min` : `${Math.round(sec / 60)} min`)

/** Prefixes every line for an Obsidian callout block. */
const callout = (kind: string, title: string, body: string, folded = true): string =>
  `> [!${kind}]${folded ? '-' : ''} ${title}\n` + body.trim().split('\n').map((l) => `> ${l}`).join('\n') + '\n'

export interface ExportResult { folder: string; written: number; unchanged: number; removed: number }

export function exportVault(): ExportResult {
  const settings = db.getSettings()
  const vault = settings.obsidianVault?.trim()
  if (!vault) throw new Error('Pick your Obsidian vault folder in Settings first')
  if (!existsSync(vault) || !statSync(vault).isDirectory()) throw new Error(`The vault folder does not exist: ${vault}`)
  const root = resolve(vault, clean(settings.obsidianFolder || 'Study'))
  if (!root.startsWith(resolve(vault) + sep)) throw new Error('The export folder must be inside the vault')

  const files = new Map<string, string>() // relative path (no .md) -> content
  const d = db.raw()
  const sessions = d.prepare(`SELECT s.*, sub.name AS subject_name FROM sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id ORDER BY s.started_at`).all() as Session[]
  const cards = (d.prepare(`SELECT c.*, sub.name AS subject_name FROM cards c LEFT JOIN subjects sub ON sub.id = c.subject_id ORDER BY c.session_id, c.order_index`).all() as Parameters<typeof db.parseCard>[0][]).map(db.parseCard)
  const mistakesByCard = new Map<number, ReturnType<typeof listMistakes>>()
  for (const m of listMistakes()) mistakesByCard.set(m.card_id, [...(mistakesByCard.get(m.card_id) ?? []), m])
  const mastery = topicMastery()

  // Note names (unique within their folder).
  const subjectNote = (name: string | null | undefined): string => `Subjects/${clean(name ?? 'Unassigned')}`
  const topicNote = (subject: string | null | undefined, topic: string): string => `Topics/${clean(`${subject ?? 'Unassigned'} - ${topic || 'no topic'}`)}`
  const sessionNote = new Map<number, string>()
  const used = new Set<string>()
  const unique = (base: string): string => { let n = base; let i = 2; while (used.has(n.toLowerCase())) n = `${base} (${i++})`; used.add(n.toLowerCase()); return n }
  for (const s of sessions) sessionNote.set(s.id, unique(`Sessions/${dayOf(s.started_at)} ${clean(s.topic || s.subject_name || 'session')}`))
  const cardNote = new Map<number, string>()
  for (const c of cards) cardNote.set(c.id, unique(`Cards/${clean(c.subject_name ?? 'Unassigned')}/${clean(c.title)} (${c.id})`))
  const link = (note: string, label?: string): string => `[[${note}${label ? `|${label.replace(/[|\]]/g, ' ')}` : ''}]]`

  // Cards
  for (const c of cards) {
    const attempts = db.listAttempts(c.id)
    const chat = db.listChat(c.id).filter((m) => m.role !== 'error')
    const tags = ['study/card', `study/${c.kind}`, c.origin === 'generated' ? 'study/generated' : ''].filter(Boolean)
    const body: string[] = [
      '---',
      `subject: "${(c.subject_name ?? '').replace(/"/g, "'")}"`,
      `topic: "${(c.topic ?? '').replace(/"/g, "'")}"`,
      `kind: ${c.kind}`,
      `created: ${dayOf(c.created_at)}`,
      `tags: [${tags.join(', ')}]`,
      '---',
      `# ${c.title}`,
      '',
      `${link(subjectNote(c.subject_name), c.subject_name ?? 'Unassigned')} · ${link(topicNote(c.subject_name, c.topic), c.topic || 'no topic')} · session ${link(sessionNote.get(c.session_id)!, dayOf(sessionsById(sessions, c.session_id)?.started_at ?? c.created_at))}${c.parent_card_id && cardNote.get(c.parent_card_id) ? ` · variant of ${link(cardNote.get(c.parent_card_id)!)}` : ''}`,
      ''
    ]
    if (c.kind === 'material') {
      body.push('## Summary', '', c.summary, '', '## Explanation', '', c.explanation, '')
    } else {
      body.push('## Problem', '', c.problem_latex, '')
      if (c.parts?.length) body.push(callout('success', 'Answers', c.parts.map((p) => `**${p.label})** ${p.final_answer}`).join('\n\n')))
      else if (c.final_answer) body.push(callout('success', 'Answer', c.final_answer))
      if (c.official_solution) body.push('', callout('note', 'Barem (official solution)', c.official_solution))
      if (c.steps) body.push('', callout('example', 'Worked solution', c.steps))
      if (c.hints.length) body.push('', '## Hints used', '', ...c.hints.map((h, i) => `${i + 1}. ${h.replace(/\n+/g, ' ')}`), '')
      if (attempts.length) {
        body.push('', '## Attempts', '')
        for (const a of attempts) body.push(`- **${a.verdict}**${a.part ? ` (${a.part})` : ''}, ${dayOf(a.created_at)}: ${c.code_lang ? '(code)' : `$${a.answer_latex.replace(/\n/g, ' ')}$`} — ${a.feedback.replace(/\n+/g, ' ')}`)
      }
      const ms = mistakesByCard.get(c.id) ?? []
      if (ms.length) {
        body.push('', '## Mistakes', '')
        for (const m of ms) body.push(`- #mistake/${clean(m.pattern || 'untagged').replace(/\s+/g, '-')} ${m.reason.replace(/\n+/g, ' ')}`)
      }
    }
    if (chat.length) {
      body.push('', callout('quote', `Tutor chat (${chat.length} messages)`, chat.map((m) => `**${m.role === 'user' ? 'Me' : 'Tutor'}:** ${m.content}`).join('\n\n')))
    }
    files.set(cardNote.get(c.id)!, body.join('\n'))
  }

  // Sessions
  for (const s of sessions) {
    const mine = cards.filter((c) => c.session_id === s.id)
    files.set(sessionNote.get(s.id)!, [
      '---', `date: ${dayOf(s.started_at)}`, `subject: "${(s.subject_name ?? '').replace(/"/g, "'")}"`, `duration_min: ${Math.round(s.duration_sec / 60)}`, 'tags: [study/session]', '---',
      `# ${s.topic || 'Study session'}`, '',
      `${link(subjectNote(s.subject_name), s.subject_name ?? 'Unassigned')} · ${dayOf(s.started_at)} · ${minutes(s.duration_sec)}`, '',
      ...(s.notes?.trim() ? ['## Notes', '', s.notes, ''] : []),
      '## Cards', '', ...mine.map((c) => `- ${link(cardNote.get(c.id)!, c.title)}${c.topic ? ` · ${c.topic}` : ''}`), ''
    ].join('\n'))
  }

  // Topics and subjects
  const topics = new Map<string, { subject: string | null; topic: string; cards: Card[] }>()
  for (const c of cards) {
    const key = topicNote(c.subject_name, c.topic)
    const t = topics.get(key) ?? { subject: c.subject_name ?? null, topic: c.topic, cards: [] }
    t.cards.push(c)
    topics.set(key, t)
  }
  for (const [note, t] of topics) {
    const m = mastery.find((x) => (x.subject ?? null) === t.subject && x.topic === (t.topic || '(no topic)'))
    files.set(note, [
      '---', 'tags: [study/topic]', '---', `# ${t.topic || 'No topic'}`, '',
      `${link(subjectNote(t.subject), t.subject ?? 'Unassigned')}${m ? ` · mastery ${Math.round(m.mastery * 100)}% (${m.solved}/${m.cards} solved, ${m.hints} hints, last practised ${m.days_since ?? '–'} days ago)` : ''}`, '',
      '## Cards', '', ...t.cards.map((c) => `- ${link(cardNote.get(c.id)!, c.title)}`), ''
    ].join('\n'))
  }
  const subjects = new Set<string>([...cards.map((c) => c.subject_name ?? 'Unassigned'), ...sessions.map((s) => s.subject_name ?? 'Unassigned')])
  for (const name of subjects) {
    const mine = [...topics.entries()].filter(([, t]) => (t.subject ?? 'Unassigned') === name)
    const ss = sessions.filter((s) => (s.subject_name ?? 'Unassigned') === name)
    files.set(subjectNote(name), [
      '---', 'tags: [study/subject]', '---', `# ${name}`, '',
      `Total: ${minutes(ss.reduce((a, s) => a + s.duration_sec, 0))} over ${ss.length} sessions.`, '',
      '## Topics', '', ...mine.map(([note, t]) => `- ${link(note, t.topic || 'no topic')} (${t.cards.length})`), '',
      '## Sessions', '', ...ss.slice().reverse().map((s) => `- ${link(sessionNote.get(s.id)!, `${dayOf(s.started_at)} ${s.topic || ''}`.trim())}`), ''
    ].join('\n'))
  }
  files.set('Index', [
    '# Study', '', `Exported from the Study app on ${dayOf(new Date().toISOString())}. These notes are rewritten on every export; put your own notes elsewhere.`, '',
    '## Subjects', '', ...[...subjects].map((s) => `- ${link(subjectNote(s), s)}`), '',
    '## Recent sessions', '', ...sessions.slice(-15).reverse().map((s) => `- ${link(sessionNote.get(s.id)!, `${dayOf(s.started_at)} ${s.topic || s.subject_name || ''}`.trim())}`), ''
  ].join('\n'))

  // Write: only changed files; remove notes this exporter wrote before that are gone now.
  let written = 0
  let unchanged = 0
  const now = new Set<string>()
  for (const [rel, content] of files) {
    const path = join(root, rel + '.md')
    now.add(relative(root, path))
    if (existsSync(path) && readFileSync(path, 'utf8') === content) { unchanged++; continue }
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, 'utf8')
    written++
  }
  const before: string[] = JSON.parse(settings.obsidianExported || '[]')
  let removed = 0
  for (const rel of before) {
    if (now.has(rel)) continue
    const path = resolve(root, rel)
    if (path.startsWith(root + sep) && existsSync(path)) { rmSync(path, { force: true }); removed++ }
  }
  db.setSetting('obsidianExported', JSON.stringify([...now]))
  db.setSetting('obsidianLastExport', new Date().toISOString())
  return { folder: root, written, unchanged, removed }
}

function sessionsById(sessions: Session[], id: number): Session | undefined {
  return sessions.find((s) => s.id === id)
}
