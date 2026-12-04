/**
 * Past BAC papers library: reads the year pages of the sites that host them and turns every PDF link into a
 * catalog entry with the paper's identity (subject, year, session, profile, variant). The same paper found on
 * two sites (or twice on one page) gets the same key, so the library lists it once.
 *
 * Sources (asked for by the user):
 * - pro-matematica.ro   Matematică, every profile: bold session headings + filenames like 2025_E_c_Matematica_S1_M_mate-info_Subiect_02_LRO.pdf
 * - subiectebac.ro      Matematică and Informatică: each year page lists its PDFs as JSON-LD "DataDownload" entries,
 *                       named e.g. "✅ Barem – Informatică 2025 – Mate-Info – Sesiunea de vară".
 * Not used: pbinfo.ro, which blocks automated access with a browser check (its robots.txt returns 403).
 *
 * Pure functions (no Electron), so they can be tested on saved pages.
 */

export type Subject = 'matematica' | 'informatica'
/** The same values the AI uses when it identifies a file (service.ts), so keys compare with earlier imports. */
export type Session = 'sesiunea_iunie_iulie' | 'sesiunea_august' | 'sesiunea_speciala' | 'rezerva' | 'simulare' | 'model' | 'test_antrenament'
export type Profile = 'mate-info' | 'st-nat' | 'tehnologic' | 'pedagogic'

export interface RawLink { site: 'pro-matematica' | 'subiectebac' | 'pbinfo'; url: string; label: string; context: string; pageYear: number; subject: Subject }

export interface Entry {
  key: string
  subject: Subject
  year: number
  session: Session
  /** For a reserve paper: the session it was the reserve of. For a simulation: 'XI' or 'XII'. */
  detail: string
  profile: Profile
  variant: string // "2", or "-" when there is none (model, simulation)
  kind: 'subiect' | 'barem'
  url: string
  site: RawLink['site']
}

export interface Paper {
  key: string
  subject: Subject
  year: number
  session: Session
  detail: string
  profile: Profile
  variant: string
  title: string
  subjectUrls: string[]
  baremUrls: string[]
  sites: string[]
}

export const SUBJECT_NAMES: Record<Subject, string> = { matematica: 'Matematică', informatica: 'Informatică' }
export const PROFILE_NAMES: Record<Profile, string> = { 'mate-info': 'Mate-Info', 'st-nat': 'Științe ale naturii', tehnologic: 'Tehnologic', pedagogic: 'Pedagogic' }
export const SESSION_NAMES: Record<Session, string> = {
  sesiunea_iunie_iulie: 'Sesiunea iunie–iulie', sesiunea_august: 'Sesiunea august', sesiunea_speciala: 'Sesiunea specială',
  rezerva: 'Rezervă', simulare: 'Simulare', model: 'Model', test_antrenament: 'Test de antrenament'
}

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const decode = (s: string): string =>
  s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&[a-z]+;/gi, ' ')
const text = (html: string): string => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

/** All PDF links of a pro-matematica year page, each with the last bold heading above it. */
export function linksProMatematica(html: string, pageUrl: string, pageYear: number): RawLink[] {
  const out: RawLink[] = []
  const body = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  const re = /<(b|strong|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>|<a\b[^>]*href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi
  let context = ''
  for (const m of body.matchAll(re)) {
    if (m[1]) {
      const t = text(m[2])
      if (/sesiun|simulare|model|rezerv|test|antrenament/i.test(fold(t))) context = t
      continue
    }
    const label = text(m[4])
    if (/descarcati de aici/i.test(fold(label))) continue // the "no PDF plug-in" fallback link repeats the one above
    out.push({ site: 'pro-matematica', url: new URL(m[3], pageUrl).toString(), label, context, pageYear, subject: 'matematica' })
  }
  return out
}

/** All PDF entries of a subiectebac year page (from its JSON-LD), falling back to plain links. */
export function linksSubiecteBac(html: string, pageUrl: string, pageYear: number, subject: Subject): RawLink[] {
  const out: RawLink[] = []
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown
    try { data = JSON.parse(m[1]) } catch { continue }
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) { v.forEach(walk); return }
      if (!v || typeof v !== 'object') return
      const o = v as Record<string, unknown>
      if (o['@type'] === 'DataDownload' && typeof o.contentUrl === 'string' && /\.pdf$/i.test(o.contentUrl)) {
        const name = String(o.name ?? '')
        out.push({ site: 'subiectebac', url: new URL(o.contentUrl, pageUrl).toString(), label: name, context: name, pageYear, subject })
      }
      Object.values(o).forEach(walk)
    }
    walk(data)
  }
  if (out.length) return out
  for (const m of html.matchAll(/<a\b[^>]*href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = text(m[2])
    out.push({ site: 'subiectebac', url: new URL(m[1], pageUrl).toString(), label, context: label, pageYear, subject })
  }
  return out
}

function sessionFrom(name: string, context: string): { session: Session; detail: string } | null {
  const f = name.toLowerCase()
  const c = fold(context)
  const of = (s: string): string => (/(^|[^a-z])(s2|august|toamn|a ii-a)/.test(s) ? 'august' : /(^|[^a-z])(s1|iunie|iulie|vara|sesiunea i\b)/.test(s) ? 'iunie' : '')
  if (/simulare/.test(f) || (/simulare/.test(c) && !/_s[12s]r?_/.test(f))) {
    return { session: 'simulare', detail: /simulare_xi(?!i)|clasa a xi-a|clasa a xi\b|\bxi\b(?!i)/.test(f + ' ' + c) && !/xii/.test(f + ' ' + c) ? 'XI' : 'XII' }
  }
  if (/model/.test(f) || (/\bmodel/.test(c) && !/_s[12s]r?_/.test(f))) return { session: 'model', detail: '' }
  // 2020's training tests: 2020_E_c_matematica_M_mate-info_Test_01.pdf and …_Barem_01.pdf (no session code).
  if (/_test_\d/.test(f) || /antrenament/.test(c) || /^\d{4}_e_c_matematica_m_[a-z-]+_barem_\d+\.pdf$/.test(f)) return { session: 'test_antrenament', detail: '' }
  if (/_s[12]r_/.test(f)) return { session: 'rezerva', detail: /_s2r_/.test(f) ? 'august' : 'iunie' }
  if (/_ss_/.test(f)) return { session: 'sesiunea_speciala', detail: '' }
  if (/_s1_/.test(f)) return { session: 'sesiunea_iunie_iulie', detail: '' }
  if (/_s2_/.test(f)) return { session: 'sesiunea_august', detail: '' }
  if (/rezerv/.test(c) || /rezerv/.test(f)) return { session: 'rezerva', detail: of(c) }
  if (/specia/.test(c)) return { session: 'sesiunea_speciala', detail: '' }
  if (/august|toamn|sesiunea a ii-a/.test(c) || /august/.test(f)) return { session: 'sesiunea_august', detail: '' }
  if (/iunie|iulie|vara|sesiunea i\b|sesiunea normala/.test(c) || /iunie/.test(f)) return { session: 'sesiunea_iunie_iulie', detail: '' }
  return null
}

/** The filename wins over the link text: pro-matematica sometimes labels a st-nat file "mate-info". */
function profileFrom(name: string, label: string): Profile | null {
  const one = (s: string): Profile | null =>
    /mate-info|sp_mi_|_mi_|mate info|_m1_|matematica-informatica/.test(s) ? 'mate-info'
      : /st-nat|sp_sn_|_sn_|stiinte ale naturii|_m2_/.test(s) ? 'st-nat'
        : /tehnologic|_m3_/.test(s) ? 'tehnologic'
          : /pedagogic|_m4_/.test(s) ? 'pedagogic' : null
  return one(`_${name.toLowerCase()}_`) ?? one(fold(label))
}

/**
 * pbinfo.ro keeps copies of the official Informatică PDFs at resurse/9dc152/examene/<year>/<official file name>.
 * About half of subiectebac's files are there under the same name (pbinfo renamed the rest), so each
 * subiectebac Informatică link gets a pbinfo twin; library.ts checks which twins exist.
 */
export function pbinfoTwin(l: RawLink): RawLink | null {
  const m = /^https:\/\/subiectebac\.ro\/info\/(\d{4})\/([^/]+\.pdf)$/i.exec(l.url)
  if (!m || l.subject !== 'informatica') return null
  return { ...l, site: 'pbinfo', url: `https://www.pbinfo.ro/resurse/9dc152/examene/${m[1]}/${m[2]}` }
}

/** One link → a catalog entry, or null when it is not a usable paper (other language, Pascal, unknown format). */
export function toEntry(l: RawLink): Entry | null {
  const file = decodeURIComponent(l.url.split('/').pop() ?? '')
  const f = file.toLowerCase()
  if (/pascal/.test(f) || /pascal/i.test(l.label)) return null // the student writes C++
  if (/_l(?!ro)[a-z]{2}\.pdf$/.test(f)) return null // LMA = Hungarian, LGE = German… (LRO = Romanian)
  if (/^\d+_variante|variante_/.test(f)) return null // whole booklets of 100 variants
  const year = Number(/(?:^|[_-])(20\d\d)(?=[_.-]|$)/.exec(f)?.[1] ?? l.pageYear)
  if (year < 2010 || Math.abs(year - l.pageYear) > 1) return null
  const ses = sessionFrom(f, l.context)
  const profile = profileFrom(f, l.label)
  if (!ses || !profile) return null
  const kind: Entry['kind'] = /barem|(^|_)bar(_|\.)/.test(f) || /\bbarem\b/i.test(fold(l.label)) ? 'barem' : 'subiect'
  const v = /(?:var|subiect|barem|bar|test)_(\d{1,3})(?=[_.])/.exec(f) ?? /_(\d{2,3})_lro\.pdf$/.exec(f) ?? /_(\d{1,3})\.pdf$/.exec(f)
  let variant = v ? String(Number(v[1])) : '-'
  if (ses.session === 'model') variant = '-'
  if (ses.session === 'simulare') variant = ses.detail === 'XI' ? 'xi' : '-'
  if (variant === '-' && !['model', 'simulare'].includes(ses.session)) return null // an exam paper always has a variant
  // Reserve papers of June and August can share a number (S1R_07 and S2R_07 are different papers): the session
  // they were the reserve of is a 7th part, which sameKey() ignores when it compares with keys the AI made.
  const key = ['bac', year, ses.session, l.subject, profile, variant, ...(ses.session === 'rezerva' && ses.detail ? [ses.detail] : [])].join('|')
  return { key, subject: l.subject, year, session: ses.session, detail: ses.detail, profile, variant, kind, url: l.url, site: l.site }
}

export function paperTitle(p: Pick<Paper, 'subject' | 'year' | 'session' | 'detail' | 'profile' | 'variant'>): string {
  const ses = p.session === 'rezerva' && p.detail ? `Rezervă (sesiunea ${p.detail})` : p.session === 'simulare' ? `Simulare clasa a ${p.detail || 'XII'}-a` : SESSION_NAMES[p.session]
  const v = p.variant !== '-' && p.variant !== 'xi' ? ` – Varianta ${p.variant}` : ''
  return `BAC ${p.year} – ${SUBJECT_NAMES[p.subject]} ${PROFILE_NAMES[p.profile]} – ${ses}${v}`
}

/** Merges entries into papers: one per key, whatever the site; the first site's link first. */
export function mergePapers(entries: Entry[]): Paper[] {
  const by = new Map<string, Paper>()
  for (const e of entries) {
    let p = by.get(e.key)
    if (!p) {
      p = { key: e.key, subject: e.subject, year: e.year, session: e.session, detail: e.detail, profile: e.profile, variant: e.variant, title: '', subjectUrls: [], baremUrls: [], sites: [] }
      by.set(e.key, p)
    }
    if (!p.detail && e.detail) p.detail = e.detail
    const list = e.kind === 'barem' ? p.baremUrls : p.subjectUrls
    if (!list.includes(e.url)) list.push(e.url)
    if (!p.sites.includes(e.site)) p.sites.push(e.site)
  }
  const out = [...by.values()].filter((p) => p.subjectUrls.length)
  for (const p of out) p.title = paperTitle(p)
  const order: Session[] = ['sesiunea_iunie_iulie', 'rezerva', 'sesiunea_august', 'sesiunea_speciala', 'simulare', 'model', 'test_antrenament']
  return out.sort((a, b) => b.year - a.year || order.indexOf(a.session) - order.indexOf(b.session) || a.profile.localeCompare(b.profile) || Number(a.variant) - Number(b.variant))
}

/**
 * Whether two document keys name the same paper. Keys made by the AI (service.ts documentKey) spell profiles and
 * variants freely ("matematica-informatica", "03"), so both sides are normalised first.
 */
export function sameKey(a: string, b: string): boolean {
  const norm = (k: string): string[] | null => {
    const p = k.split('|')
    if (p[0] !== 'bac' || p.length < 6) return null
    const profile = p[4].replace(/^m-/, '')
    const prof = /mate|^mi$|^m1$/.test(profile) ? 'mate-info' : /natur|st-nat|^sn$|^m2$/.test(profile) ? 'st-nat' : /tehno|^m3$/.test(profile) ? 'tehnologic' : /pedag|^m4$/.test(profile) ? 'pedagogic' : profile
    const v = /^\d+$/.test(p[5]) ? String(Number(p[5])) : p[5]
    return [p[1], p[2], p[3].replace(/-.*/, ''), prof, v]
  }
  const x = norm(a), y = norm(b)
  return !!x && !!y && x.every((v, i) => v === y[i])
}
