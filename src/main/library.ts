/**
 * Past-papers library: the catalog of BAC papers (Matematică and Informatică) read from pro-matematica.ro and
 * subiectebac.ro, kept in the database, and "Study it", which downloads a paper and its barem into a new session.
 *
 * No duplicates, at three levels:
 * - the catalog has one entry per paper identity (bac|year|session|subject|profile|variant), whichever site
 *   or how many pages list it (library-parse.ts mergePapers);
 * - an import goes through the normal pipeline, so the AI reads the paper's own header and the app's usual
 *   "already done" check (same file bytes, or same test identity) stops a repeat;
 * - the list marks as Done both papers taken from the library and the same tests added by hand earlier.
 */
import { net } from 'electron'
import * as db from './db'
import * as svc from './service'
import { nowIso } from './util'
import seed from './library-seed.json'
import { linksProMatematica, linksSubiecteBac, mergePapers, pbinfoTwin, sameKey, toEntry, SUBJECT_NAMES, type Paper, type RawLink, type Subject } from './library-parse'
import type { LibraryPaper, LibraryState } from '@shared/types'

const UA = 'Mozilla/5.0 (compatible; StudyApp/0.1; personal BAC study app)'
const PAUSE_MS = 300 // between page requests, to go easy on the sites
const CHECKERS = 3 // pro-matematica link checks at a time
const RECHECK_DAYS = 14 // a missing PDF may be uploaded later

interface Source { site: RawLink['site']; subject: Subject; index: string; page: (year: number) => string; years: RegExp }
const SOURCES: Source[] = [
  { site: 'pro-matematica', subject: 'matematica', index: 'https://www.pro-matematica.ro/bacalaureat/', page: (y) => `https://www.pro-matematica.ro/bacalaureat/${y}.php`, years: /href="(\d{4})\.php"/g },
  { site: 'subiectebac', subject: 'matematica', index: 'https://subiectebac.ro/mate/matematica.html', page: (y) => `https://subiectebac.ro/mate/mate_${y}.html`, years: /href="mate_(\d{4})\.html"/g },
  { site: 'subiectebac', subject: 'informatica', index: 'https://subiectebac.ro/info/info.html', page: (y) => `https://subiectebac.ro/info/info_${y}.html`, years: /href="info_(\d{4})\.html"/g }
]

let refreshing: Promise<{ pages: number; failed: number; papers: number }> | null = null
let progress = { done: 0, total: 0 }

async function getText(url: string): Promise<string> {
  const r = await net.fetch(url, { headers: { 'user-agent': UA } })
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  return r.text()
}
const pause = (): Promise<void> => new Promise((r) => setTimeout(r, PAUSE_MS))

/** Reads every year page of every source again (about a minute) and stores the merged catalog. */
export function refreshCatalog(onProgress: (p: { done: number; total: number }) => void): Promise<{ pages: number; failed: number; papers: number }> {
  refreshing ??= (async () => {
    try {
      const jobs: { src: Source; year: number }[] = []
      let failed = 0
      const down = new Set<string>() // "site/subject" whose index page could not be read
      for (const src of SOURCES) {
        try {
          const html = await getText(src.index)
          const years = [...new Set([...html.matchAll(src.years)].map((m) => Number(m[1])))].filter((y) => y >= 2010)
          for (const y of years.sort()) jobs.push({ src, year: y })
        } catch {
          down.add(`${src.site}/${src.subject}`)
          failed++ // that site is down: the others are still read, and its papers stay as they were
        }
        await pause()
      }
      progress = { done: 0, total: jobs.length * 2 }
      onProgress(progress)
      const links: RawLink[] = []
      for (const { src, year } of jobs) {
        try {
          const url = src.page(year)
          const html = await getText(url)
          links.push(...(src.site === 'pro-matematica' ? linksProMatematica(html, url, year) : linksSubiecteBac(html, url, year, src.subject)))
        } catch {
          failed++
        }
        progress = { done: progress.done + 1, total: progress.total }
        onProgress(progress)
        await pause()
      }
      // subiectebac unreachable: its Informatică list comes from the copy saved with the app, and the PDFs from pbinfo.
      const infoDown = down.has('subiectebac/informatica')
      if (infoDown) {
        for (const [pageYear, path, label] of seed.links as [number, string, string][]) {
          links.push({ site: 'subiectebac', url: `https://subiectebac.ro/info/${path}`, label, context: label, pageYear, subject: 'informatica' })
        }
      }
      for (const l of [...links]) { const t = pbinfoTwin(l); if (t) links.push(t) }
      const entries = links.map(toEntry).filter((e) => e !== null).filter((e) => !(infoDown && e.site === 'subiectebac' && e.subject === 'informatica'))
      const checks = { pm: [0, 1], pb: [0, 1] }
      const tick = (which: 'pm' | 'pb') => (done: number, total: number): void => {
        checks[which] = [done, total]
        const share = (checks.pm[0] / Math.max(1, checks.pm[1]) + checks.pb[0] / Math.max(1, checks.pb[1])) / 2
        progress = { done: jobs.length + Math.round(jobs.length * share), total: jobs.length * 2 }
        onProgress(progress)
      }
      // The two sites are checked side by side: pro-matematica a few links at a time, pbinfo one at a time with a pause.
      const [deadPm, deadPb] = await Promise.all([
        checkLinks(entries.filter((e) => e.site === 'pro-matematica').map((e) => e.url), CHECKERS, 0, tick('pm')),
        checkLinks(entries.filter((e) => e.site === 'pbinfo').map((e) => e.url), 1, PAUSE_MS, tick('pb'))
      ])
      const papers = mergePapers(entries.filter((e) => !deadPm.has(e.url) && !deadPb.has(e.url)))
      if (!papers.length) throw new Error('No papers were found. The sites may be down or have changed; try again later.')
      const d = db.raw()
      d.transaction(() => {
        // With every page read, the catalog is replaced; after a partial read, papers are only added or updated.
        if (!failed) d.prepare('DELETE FROM library_papers').run()
        const put = d.prepare('INSERT INTO library_papers (key, subject, year, data) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data')
        for (const p of papers) put.run(p.key, p.subject, p.year, JSON.stringify(p))
      })()
      db.setSetting('library_updated_at', nowIso())
      db.setSetting('library_down', JSON.stringify([...down]))
      return { pages: jobs.length + SOURCES.length, failed, papers: papers.length }
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

/**
 * Which links really hold a PDF. pro-matematica's recent year pages also link papers it never uploaded (a third of
 * its links, all from 2019 on, answer 404), and only about half of the pbinfo twins exist. Each link is checked
 * with a HEAD request; a working link is remembered for good, a missing one is tried again after RECHECK_DAYS.
 * subiectebac's own links all work, so they are not checked (and that site cuts off a client that sends many
 * requests at once). Returns the dead links.
 */
async function checkLinks(urls: string[], workers: number, gapMs: number, onProgress: (done: number, total: number) => void): Promise<Set<string>> {
  const d = db.raw()
  const known = new Map((d.prepare('SELECT url, ok, checked_at FROM library_links').all() as { url: string; ok: number; checked_at: string }[]).map((r) => [r.url, r]))
  const stale = Date.now() - RECHECK_DAYS * 86400_000
  const dead = new Set<string>()
  const todo: string[] = []
  for (const u of new Set(urls)) {
    const k = known.get(u)
    if (k?.ok) continue
    if (k && Date.parse(k.checked_at) > stale) dead.add(u)
    else todo.push(u)
  }
  const put = d.prepare('INSERT INTO library_links (url, ok, checked_at) VALUES (?, ?, ?) ON CONFLICT(url) DO UPDATE SET ok = excluded.ok, checked_at = excluded.checked_at')
  let next = 0, done = 0
  const worker = async (): Promise<void> => {
    while (next < todo.length) {
      const u = todo[next++]
      let ok: boolean | null = null
      try {
        const r = await net.fetch(u, { method: 'HEAD', headers: { 'user-agent': UA } })
        ok = r.ok ? true : r.status === 404 || r.status === 410 ? false : null
      } catch { ok = null } // network trouble: keep the link, check it next time
      if (ok === false) dead.add(u)
      if (ok !== null) put.run(u, ok ? 1 : 0, nowIso())
      onProgress(++done, todo.length)
      if (gapMs) await new Promise((r) => setTimeout(r, gapMs))
    }
  }
  if (!todo.length) onProgress(1, 1)
  await Promise.all(Array.from({ length: workers }, worker))
  return dead
}

/** The catalog with each paper's status: taken from the library, or the same test done earlier by hand. */
export function libraryState(): LibraryState {
  const d = db.raw()
  const papers = (d.prepare('SELECT data FROM library_papers ORDER BY year DESC').all() as { data: string }[]).map((r) => JSON.parse(r.data) as Paper)
  const imports = d.prepare(`SELECT li.key, li.session_id, f.status, f.created_at FROM library_imports li JOIN files f ON f.id = li.file_id ORDER BY li.id`).all() as
    { key: string; session_id: number; status: string; created_at: string }[]
  const done = d.prepare(`SELECT doc_key, session_id, created_at FROM files WHERE role IS NULL AND status = 'done' AND doc_key LIKE 'bac|%' ORDER BY id`).all() as
    { doc_key: string; session_id: number; created_at: string }[]
  const order = { done: 4, duplicate: 3, processing: 2, error: 1 } as Record<string, number>
  const out: LibraryPaper[] = papers.map((p) => {
    let status: LibraryPaper['status'] = 'new'
    let session_id: number | null = null
    let done_at: string | null = null
    for (const i of imports) {
      if (i.key !== p.key) continue
      if ((order[i.status] ?? 0) >= (order[status] ?? 0)) { status = i.status as LibraryPaper['status']; session_id = i.session_id; done_at = i.created_at }
    }
    if (status !== 'done') {
      const hit = done.find((f) => sameKey(f.doc_key, p.key))
      if (hit) { status = 'done'; session_id = hit.session_id; done_at = hit.created_at }
    }
    return { ...p, status, session_id, done_at }
  })
  let down: string[] = []
  try { down = JSON.parse(db.getSettings().library_down ?? '[]') } catch { /* none */ }
  return { papers: out, down, updated_at: db.getSettings().library_updated_at ?? null, refreshing: !!refreshing, progress }
}

async function download(urls: string[]): Promise<{ bytes: Uint8Array; name: string }> {
  let last = ''
  for (const url of urls) {
    try {
      const r = await net.fetch(url, { headers: { 'user-agent': UA } })
      if (!r.ok) { last = `HTTP ${r.status}`; continue }
      const bytes = new Uint8Array(await r.arrayBuffer())
      if (bytes.length > 40 * 1024 * 1024) { last = 'file too large'; continue }
      if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') { last = 'not a PDF'; continue }
      return { bytes, name: decodeURIComponent(url.split('/').pop() ?? 'subiect.pdf') }
    } catch (e) {
      last = String((e as Error).message ?? e)
    }
  }
  throw new Error(`Could not download the paper (${last || 'no link'}). Check the internet connection, or try again later.`)
}

/** Downloads a paper and its barem into a new session filed under the subject; returns the session. */
export async function importPaper(key: string, force = false): Promise<{ sessionId: number }> {
  const row = db.raw().prepare('SELECT data FROM library_papers WHERE key = ?').get(key) as { data: string } | undefined
  if (!row) throw new Error('This paper is no longer in the catalog. Update the catalog and try again.')
  const p = JSON.parse(row.data) as Paper
  const paper = await download(p.subjectUrls)
  const barem = p.baremUrls.length ? await download(p.baremUrls).catch(() => null) : null

  // The paper's identity is known, so the AI does not have to read it off the header; the key has the same
  // form as the one the AI makes (service.ts documentKey), so the barem attaches and later copies are spotted.
  const { sessionId, fileId } = await svc.addFile({ sessionId: null, bytes: paper.bytes, name: paper.name, ownSession: true, source: 'library', force, identity: { title: p.title, key: p.key, answerKey: false } })
  const subject = db.getOrCreateSubject(SUBJECT_NAMES[p.subject])
  db.updateSession(sessionId, { subject_id: subject.id, subject_auto: 0, topic: p.title })
  let baremId: number | null = null
  if (barem) baremId = (await svc.addFile({ sessionId, intoSession: sessionId, bytes: barem.bytes, name: barem.name, source: 'library', force, identity: { title: `Barem – ${p.title}`, key: p.key, answerKey: true } })).fileId
  db.raw().prepare('INSERT INTO library_imports (key, session_id, file_id, barem_file_id) VALUES (?, ?, ?, ?)').run(key, sessionId, fileId, baremId)
  return { sessionId }
}
