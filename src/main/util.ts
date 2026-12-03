// Small helpers shared by the feature modules.
import { app } from 'electron'

/** Working folder for AI calls that read no files: the app data folder. */
export const aiCwd = (): string => app.getPath('userData')

/** All AI-written text (cards, feedback, tutor) is in Romanian; the app UI stays in English. */
export const RO = 'Write every human-readable text field in Romanian, with correct diacritics (ă, â, î, ș, ț — comma-below ș/ț, not cedilla).'

export const nowIso = (): string => new Date().toISOString()

/** YYYY-MM-DD in local time. */
export function localDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** ISO week of a date, e.g. "2026-W49". */
export function isoWeek(d: Date = new Date()): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

/** Monday 00:00 (local) of the week containing `d`. */
export function weekStart(d: Date = new Date()): Date {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7))
  return s
}

export const str = { type: 'string' } as const
