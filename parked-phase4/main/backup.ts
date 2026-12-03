/**
 * Backups to a folder the user picks (off until one is set): the database (a consistent snapshot), the
 * uploaded files and the tutor's diagrams/whiteboard pictures, zipped on a schedule (daily by default).
 * The newest N are kept (10 by default). Restore replaces the data with a backup's, after first backing
 * up the current state, then restarts the app.
 *
 * (Separately, the app keeps its own daily database copies in the data folder's "backups" folder.)
 */
import { app } from 'electron'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import * as db from './db'
import { extractZip, readZipIndex, writeZip } from './zip'

const PATTERN = /^study-backup-\d{4}-\d{2}-\d{2}_\d{4}(-[a-z-]+)?\.zip$/
let dataDir = ''
let running = false

export interface BackupInfo { path: string; name: string; size: number; created: string }
export interface BackupStatus { folder: string; every: string; keep: number; last: string | null; next: string | null; error: string; backups: BackupInfo[] }

const settings = (): { folder: string; every: 'daily' | 'weekly'; keep: number; last: string | null; error: string } => {
  const s = db.getSettings()
  return {
    folder: s.backupFolder ?? '',
    every: s.backupEvery === 'weekly' ? 'weekly' : 'daily',
    keep: Math.max(1, Math.min(100, Number(s.backupKeep ?? 10) || 10)),
    last: s.backupLast || null,
    error: s.backupError ?? ''
  }
}

export function initBackups(dir: string, onChange: () => void): void {
  dataDir = dir
  const tick = (): void => { if (due()) runBackup().then(onChange).catch(() => onChange()) }
  setTimeout(tick, 60_000) // a minute after start, then hourly
  setInterval(tick, 3600_000)
}

function due(): boolean {
  const s = settings()
  if (!s.folder || running) return false
  if (!s.last) return true
  const period = (s.every === 'weekly' ? 7 : 1) * 86400000
  return Date.now() - Date.parse(s.last) >= period - 3600_000 // an hour of slack so "daily" doesn't drift later each day
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}

const stamp = (): string => {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`
}

export function listBackups(folder = settings().folder): BackupInfo[] {
  if (!folder || !existsSync(folder)) return []
  return readdirSync(folder).filter((n) => PATTERN.test(n)).map((name) => {
    const p = join(folder, name)
    const st = statSync(p)
    return { path: p, name, size: st.size, created: st.mtime.toISOString() }
  }).sort((a, b) => b.name.localeCompare(a.name))
}

/** Makes a backup now. `tag` marks special ones (e.g. "before-restore"), which are never pruned. */
export async function runBackup(tag = '', folderOverride = ''): Promise<BackupInfo> {
  const s = settings()
  const folder = folderOverride || s.folder
  if (!folder) throw new Error('Pick a backup folder in Settings first')
  if (running) throw new Error('A backup is already running')
  running = true
  const tmp = join(app.getPath('temp'), `study-backup-${process.pid}-${Date.now()}`)
  try {
    mkdirSync(folder, { recursive: true })
    mkdirSync(tmp, { recursive: true })
    const snapshot = join(tmp, 'study.db')
    await db.raw().backup(snapshot) // consistent copy while the app keeps running
    const entries = [{ name: 'study.db', path: snapshot }]
    for (const sub of ['files', 'tutor']) {
      for (const p of walk(join(dataDir, sub))) entries.push({ name: relative(dataDir, p), path: p })
    }
    const out = join(folder, `study-backup-${stamp()}${tag ? `-${tag}` : ''}.zip`)
    await writeZip(out, entries)
    if (!tag) {
      db.setSetting('backupLast', new Date().toISOString())
      db.setSetting('backupError', '')
      // Keep the newest N regular backups.
      for (const old of listBackups(folder).filter((b) => /_\d{4}\.zip$/.test(b.name)).slice(s.keep)) rmSync(old.path, { force: true })
    }
    const st = statSync(out)
    return { path: out, name: out.split(/[\\/]/).pop()!, size: st.size, created: st.mtime.toISOString() }
  } catch (e) {
    if (!tag) db.setSetting('backupError', String((e as Error).message ?? e))
    throw e
  } finally {
    running = false
    rmSync(tmp, { recursive: true, force: true })
  }
}

export function backupStatus(): BackupStatus {
  const s = settings()
  const next = s.folder ? (s.last ? new Date(Date.parse(s.last) + (s.every === 'weekly' ? 7 : 1) * 86400000).toISOString() : 'soon') : null
  return { folder: s.folder, every: s.every, keep: s.keep, last: s.last, next, error: s.error, backups: listBackups() }
}

/**
 * Restores a backup: backs up the current data first, then replaces the database and adds back the
 * backup's files, and restarts the app. The backup is checked (it must contain study.db) before
 * anything is touched.
 */
export async function restoreBackup(zip: string): Promise<void> {
  const index = readZipIndex(zip)
  if (!index.some((e) => e.name === 'study.db')) throw new Error('This zip is not a Study backup (no study.db inside)')
  const s = settings()
  // Safety copy of the current state (next to the backups, or in the data folder's backups folder).
  await runBackup('before-restore', s.folder || join(dataDir, 'backups'))
  db.raw().close()
  for (const f of ['study.db', 'study.db-wal', 'study.db-shm']) rmSync(join(dataDir, f), { force: true })
  extractZip(zip, dataDir)
  app.relaunch()
  app.exit(0)
}
