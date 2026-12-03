/**
 * Phone photo inbox and batch import.
 *
 * Inbox: a folder the user picks (off until one is set), e.g. the folder their phone's photos sync to
 * (OneDrive / Google Drive / a USB transfer folder). New images in it become files of the running
 * session (or one that starts on its own), which the AI turns into cards. Photos already in the folder
 * when it is chosen are skipped (Settings can import them). Files are never moved or deleted: the app
 * remembers which ones it has seen.
 *
 * Batch import: every PDF/image in a folder (and its subfolders) is queued; each gets its own (stopped)
 * session, which the AI files under the subject it finds. Progress is per batch.
 */
import { existsSync, readdirSync, statSync, watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { extname, join } from 'node:path'
import * as db from './db'
import * as svc from './service'
import type { ImportBatch, InboxStatus } from '@shared/types'

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const DOCS = new Set([...IMAGE, '.pdf'])

let watcher: FSWatcher | null = null
let timer: NodeJS.Timeout | null = null
let folder = ''
let lastError = ''
let notify: () => void = () => {}
const pending = new Map<string, { size: number; mtime: number }>() // waiting for the file to stop growing

export function initInbox(onChange: () => void): void {
  notify = onChange
  start(db.getSettings().inboxFolder ?? '')
}

function stop(): void {
  watcher?.close()
  watcher = null
  if (timer) clearInterval(timer)
  timer = null
  pending.clear()
}

function start(dir: string): void {
  stop()
  folder = dir.trim()
  lastError = ''
  if (!folder) return
  if (!existsSync(folder)) { lastError = 'The folder does not exist (yet). It is checked again every 20 seconds.' }
  try {
    watcher = watch(folder, { persistent: false }, () => schedule())
  } catch {
    /* polling below still works (e.g. the folder appears later) */
  }
  // Watch events are unreliable on cloud-synced folders: scan every 20 s as well.
  timer = setInterval(() => void scan(), 20_000)
  void scan()
}

let scanSoon: NodeJS.Timeout | null = null
function schedule(): void {
  if (scanSoon) clearTimeout(scanSoon)
  scanSoon = setTimeout(() => void scan(), 1500)
}

const seenStmt = (): ReturnType<ReturnType<typeof db.raw>['prepare']> => db.raw().prepare('SELECT 1 FROM inbox_seen WHERE path = ?')

function listImages(dir: string): { path: string; size: number; mtime: number }[] {
  if (!existsSync(dir)) return []
  const out: { path: string; size: number; mtime: number }[] = []
  for (const name of readdirSync(dir)) {
    if (!IMAGE.has(extname(name).toLowerCase())) continue
    const p = join(dir, name)
    try {
      const st = statSync(p)
      if (st.isFile()) out.push({ path: p, size: st.size, mtime: st.mtimeMs })
    } catch { /* being written */ }
  }
  return out
}

let scanning = false
async function scan(): Promise<void> {
  if (!folder || scanning) return
  scanning = true
  try {
    if (!existsSync(folder)) { lastError = 'The folder does not exist (yet). It is checked again every 20 seconds.'; return }
    lastError = ''
    const seen = seenStmt()
    for (const f of listImages(folder)) {
      if (seen.get(f.path)) continue
      // Import only once the file stopped changing between two scans (phones and sync tools write slowly).
      const before = pending.get(f.path)
      if (!before || before.size !== f.size || before.mtime !== f.mtime || f.size === 0) {
        pending.set(f.path, { size: f.size, mtime: f.mtime })
        schedule()
        continue
      }
      pending.delete(f.path)
      try {
        await svc.addFile({ sessionId: null, path: f.path, source: 'inbox' })
        db.raw().prepare('INSERT OR REPLACE INTO inbox_seen (path, size, mtime, imported) VALUES (?, ?, ?, 1)').run(f.path, f.size, f.mtime)
        notify()
      } catch (e) {
        lastError = `Could not import ${f.path}: ${String((e as Error).message ?? e)}`
      }
    }
  } finally {
    scanning = false
  }
}

/** Sets (or clears) the inbox folder. Images already there are marked as seen, not imported. */
export function setInboxFolder(dir: string): InboxStatus {
  const d = dir.trim()
  db.setSetting('inboxFolder', d)
  if (d) {
    const ins = db.raw().prepare('INSERT OR IGNORE INTO inbox_seen (path, size, mtime, imported) VALUES (?, ?, ?, 0)')
    db.raw().transaction(() => { for (const f of listImages(d)) ins.run(f.path, f.size, f.mtime) })()
  }
  start(d)
  return inboxStatus()
}

/** Imports the photos that were already in the folder when it was chosen. */
export async function importSkipped(): Promise<number> {
  const rows = db.raw().prepare('SELECT path FROM inbox_seen WHERE imported = 0 AND path LIKE ?').all(join(folder, '%')) as { path: string }[]
  let n = 0
  for (const r of rows) {
    if (!existsSync(r.path)) continue
    await svc.addFile({ sessionId: null, path: r.path, source: 'inbox' })
    db.raw().prepare('UPDATE inbox_seen SET imported = 1 WHERE path = ?').run(r.path)
    n++
  }
  notify()
  return n
}

export function inboxStatus(): InboxStatus {
  const like = folder ? join(folder, '%') : ''
  const count = (imported: number): number => (folder ? (db.raw().prepare('SELECT COUNT(*) n FROM inbox_seen WHERE imported = ? AND path LIKE ?').get(imported, like) as { n: number }).n : 0)
  const last = folder ? (db.raw().prepare("SELECT MAX(seen_at) t FROM inbox_seen WHERE imported = 1 AND path LIKE ?").get(like) as { t: string | null }).t : null
  return { folder, watching: !!folder && !lastError, imported: count(1), skipped: count(0), lastImport: last, error: lastError }
}

// ---------------------------------------------------------------- batch import

function walk(dir: string, depth = 0): string[] {
  if (depth > 4) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue
    const p = join(dir, name)
    let st
    try { st = statSync(p) } catch { continue }
    if (st.isDirectory()) out.push(...walk(p, depth + 1))
    else if (DOCS.has(extname(name).toLowerCase())) out.push(p)
  }
  return out
}

export async function importFolder(dir: string): Promise<ImportBatch> {
  const paths = walk(dir).sort()
  if (!paths.length) throw new Error('No PDFs or images in that folder')
  if (paths.length > 200) throw new Error(`That folder has ${paths.length} files; import at most 200 at a time`)
  const info = db.raw().prepare('INSERT INTO import_batches (folder, total) VALUES (?, ?)').run(dir, paths.length)
  const batchId = Number(info.lastInsertRowid)
  for (const p of paths) await svc.addFile({ sessionId: null, path: p, source: 'batch', batchId, ownSession: true })
  notify()
  return getBatch(batchId)!
}

export function getBatch(id: number): ImportBatch | null {
  const b = db.raw().prepare('SELECT * FROM import_batches WHERE id = ?').get(id) as Omit<ImportBatch, 'files' | 'done' | 'failed' | 'duplicate' | 'processing'> | undefined
  if (!b) return null
  const files = db.raw().prepare(`SELECT f.id, f.original_name AS name, f.status, f.error, f.session_id, s2.name AS subject
    FROM files f JOIN sessions s ON s.id = f.session_id LEFT JOIN subjects s2 ON s2.id = s.subject_id WHERE f.batch_id = ? ORDER BY f.id`).all(id) as ImportBatch['files']
  const n = (st: string): number => files.filter((f) => f.status === st).length
  return { ...b, files, done: n('done'), failed: n('error'), duplicate: n('duplicate'), processing: n('processing') }
}

export function listBatches(): ImportBatch[] {
  return (db.raw().prepare('SELECT id FROM import_batches ORDER BY id DESC LIMIT 10').all() as { id: number }[]).map((r) => getBatch(r.id)!).filter(Boolean)
}
