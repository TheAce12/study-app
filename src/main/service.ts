import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join, basename, dirname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import * as db from './db'
import { runStructured, runTutor, tutorSkillHint } from './ai'
import { addMistake, journalBoardCheck, patternRules } from './mistakes'
import type { AddFileInput, Attempt, Card, CardPart, ChatStreamEvent, StudyFile, Verdict } from '@shared/types'

let dataDir = ''
let notify: () => void = () => {}
let streamOut: (e: ChatStreamEvent) => void = () => {}

export function initService(dir: string, onChange: () => void, onStream: (e: ChatStreamEvent) => void): void {
  dataDir = dir
  notify = onChange
  streamOut = onStream
  mkdirSync(filesDir(), { recursive: true })
  // Files the app was still reading when it was closed would otherwise stay "processing" forever.
  for (const id of db.listUnfinishedFileIds()) enqueue(id)
  // A barem processed before answer keys existed made its own cards: turn it into an answer key, which
  // attaches its solutions to the subject's cards and moves the student's work over (see attachAnswerKey).
  for (const id of db.legacyAnswerKeyIds()) {
    db.setFileRole(id, 'answer_key')
    db.setFileStatus(id, 'processing', null)
    enqueue(id)
  }
}
export const filesDir = (): string => join(dataDir, 'files')
const tutorDir = (cardId: number): string => join(dataDir, 'tutor', `card-${cardId}`)

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp'
}

// ------------------------------------------------------------------------------------------------
// Files -> cards
// ------------------------------------------------------------------------------------------------

export async function addFile(input: AddFileInput): Promise<{ sessionId: number; fileId: number }> {
  const name = input.name || (input.path ? basename(input.path) : `screenshot-${Date.now()}.png`)
  const ext = (extname(name) || '.png').toLowerCase()
  const mime = MIME[ext]
  if (!mime) throw new Error(`Unsupported file type "${ext}". Use a PDF or an image (PNG, JPG, GIF, WEBP).`)

  // The file joins the running session; with none running, auto-start one (subject filled in by the AI).
  // A batch import gives each file its own stopped session instead, filed by the subject the AI finds.
  let session = input.intoSession ? db.getSession(input.intoSession) : input.ownSession ? null : db.getActiveSession()
  if (!session) session = db.createSession(null, '', !input.ownSession, true)

  const stored = join(filesDir(), `${randomUUID()}${ext}`)
  if (input.path) copyFileSync(input.path, stored)
  else if (input.bytes) writeFileSync(stored, Buffer.from(input.bytes))
  else throw new Error('No file given')

  const sha256 = createHash('sha256').update(readFileSync(stored)).digest('hex')
  const file = db.insertFile(session.id, name, stored, mime, sha256)
  if (input.source || input.batchId) db.raw().prepare('UPDATE files SET source = ?, batch_id = ? WHERE id = ?').run(input.source ?? null, input.batchId ?? null, file.id)
  if (input.force) db.setForceProcess(file.id)
  if (input.identity) {
    db.setFileIdentity(file.id, input.identity.title, input.identity.key)
    if (input.identity.answerKey) db.setFileRole(file.id, 'answer_key')
  }
  notify()
  enqueue(file.id)
  return { sessionId: session.id, fileId: file.id }
}

export function retryFile(fileId: number): void {
  db.setFileStatus(fileId, 'processing', null)
  notify()
  enqueue(fileId)
}

/** The user chose to study a document again although it was already done. */
export function processAnyway(fileId: number): void {
  db.setForceProcess(fileId)
  notify()
  enqueue(fileId)
}

export function removeFile(fileId: number): void {
  const f = db.deleteFile(fileId) // also deletes the file's cards
  if (f) rmSync(f.stored_path, { force: true }) // each upload has its own stored copy
  notify()
}

const queue: number[] = []
let active = 0
const MAX_PARALLEL = 2
function enqueue(id: number): void {
  queue.push(id)
  pump()
}
function pump(): void {
  while (active < MAX_PARALLEL && queue.length) {
    const id = queue.shift()!
    active++
    processFile(id)
      .catch((err) => {
        db.setFileStatus(id, 'error', String((err as Error).message ?? err))
      })
      .finally(() => {
        active--
        notify()
        pump()
      })
  }
}

interface Extraction {
  subject: string
  topic: string
  content_type: 'exercises' | 'material'
  cards: {
    kind: 'exercise' | 'material'
    title: string
    topic: string
    problem_latex: string
    final_answer: string
    steps: string
    summary: string
    explanation: string
    page: number
    parts: { label: string; statement: string; final_answer: string }[]
    code_lang: '' | 'cpp'
    starter_code: string
    tests: { input: string; output: string }[]
    input_file: string
  }[]
}

const str = { type: 'string' }
/** Sub-parts a), b), c)... of one exercise. */
const PARTS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: { label: str, statement: str, final_answer: str },
    required: ['label', 'statement', 'final_answer']
  }
}
const PARTS_RULES = `- parts: if the exercise has lettered sub-parts a), b), c)... (or 1., 2. inside one exercise), one entry per sub-part, in order; otherwise [].
    - label: the letter or number only, e.g. "a".
    - statement: that sub-part's own question, Markdown + LaTeX (without the shared intro, which stays in problem_latex).
    - final_answer: that sub-part's final answer only, short, LaTeX in $...$. For a "show that / arătați că" part, the result to be shown (e.g. "$\\det A = 0$").`
const EXTRACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    subject: str,
    topic: str,
    content_type: { type: 'string', enum: ['exercises', 'material'] },
    cards: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['exercise', 'material'] },
          title: str, topic: str, problem_latex: str, final_answer: str, steps: str, summary: str, explanation: str,
          page: { type: 'integer' },
          parts: PARTS_SCHEMA,
          code_lang: { type: 'string', enum: ['', 'cpp'] },
          starter_code: str,
          tests: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['input', 'output'], properties: { input: str, output: str } } },
          input_file: str
        },
        required: ['kind', 'title', 'topic', 'problem_latex', 'final_answer', 'steps', 'summary', 'explanation', 'page', 'parts', 'code_lang', 'starter_code', 'tests', 'input_file']
      }
    }
  },
  required: ['subject', 'topic', 'content_type', 'cards']
}

/** All AI-written text (cards, feedback, tutor) is in Romanian; the app UI stays in English. */
const RO = 'Write every human-readable text field in Romanian, with correct diacritics (ă, â, î, ș, ț — comma-below ș/ț, not cedilla).'

interface Identity {
  title: string
  has_own_title: boolean
  is_bac_test: boolean
  bac_year: number
  bac_session: string
  bac_subject: string
  bac_profile: string
  bac_variant: string
  is_answer_key: boolean
}

const BAC_SESSIONS = ['model', 'simulare', 'sesiunea_speciala', 'sesiunea_iunie_iulie', 'sesiunea_august', 'rezerva', 'test_antrenament', 'alta']
const IDENTITY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: str,
    has_own_title: { type: 'boolean' },
    is_bac_test: { type: 'boolean' },
    bac_year: { type: 'integer' },
    bac_session: { type: 'string', enum: BAC_SESSIONS },
    bac_subject: str,
    bac_profile: str,
    bac_variant: str,
    is_answer_key: { type: 'boolean' }
  },
  required: ['title', 'has_own_title', 'is_bac_test', 'bac_year', 'bac_session', 'bac_subject', 'bac_profile', 'bac_variant', 'is_answer_key']
}

/** lowercase, no diacritics, single dashes: "Matematică M_mate-info" -> "matematica-m-mate-info" */
const slug = (s: string): string =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Stable identity of a document, used to spot a test that was already done. null = too generic to compare. */
function documentKey(id: Identity): string | null {
  if (id.is_bac_test) {
    const subject = slug(id.bac_subject)
    if (!subject) return null
    const profile = slug(id.bac_profile).replace(/^m-/, '')
    const variant = slug(id.bac_variant).replace(/^(varianta|testul|test|modelul|model)-?/, '')
    return ['bac', id.bac_year || '?', id.bac_session, subject, profile || '-', variant || '-'].join('|')
  }
  // An answer key's title names the same document plus "barem/rezolvări": drop those words so both match.
  const title = id.is_answer_key
    ? id.title.replace(/barem(ul)?( de evaluare)?( (și|si) de notare)?|rezolv[aă]ri(le)?|solu[tț]ii(le)?|r[aă]spunsuri(le)?|answer key|solutions?/gi, ' ')
    : id.title
  if (id.has_own_title && slug(title).length >= 8) return `doc|${slug(title)}`
  return null
}

async function identifyFile(file: StudyFile): Promise<Identity> {
  return runStructured<Identity>({
    prompt: `Identify this study document for a student preparing for the Romanian baccalaureate (BAC).

File: ${file.stored_path}
(original name: ${file.original_name})
Read it with the Read tool. For a PDF, read only pages 1-2 (pages: "1-2"); the header is enough.

Return JSON:
- title: the document's own title as printed in its header, written out in one line in Romanian, e.g. "Examenul de bacalaureat național 2024 – Proba E. c) Matematică M_mate-info – Simulare – Varianta 3". If the document has no printed title, write a short descriptive title in Romanian.
- has_own_title: true only if a title/identifier is printed on the document itself (not one you made up).
- is_bac_test: true if it is a BAC exam paper, BAC model/simulation, or a numbered BAC training test ("Testul 7" from a test booklet).
- bac_year: the exam year (e.g. 2024), 0 if not shown.
- bac_session: "model" (modelul de subiect), "simulare", "sesiunea_speciala", "sesiunea_iunie_iulie" (sesiunea I / normală), "sesiunea_august" (sesiunea a II-a / august-septembrie), "rezerva" (subiect de rezervă), "test_antrenament" (numbered training test), else "alta".
- bac_subject: the subject in Romanian, e.g. "Matematică", "Limba și literatura română", "Informatică", "Fizică", "Biologie"; "" if not a BAC test.
- bac_profile: the program/profile if shown, e.g. "mate-info", "științe ale naturii", "tehnologic", "pedagogic", "real", "uman"; "" if none.
- bac_variant: the variant or test number exactly as printed ("3" for "Varianta 3", "7" for "Testul 7"); "" if none.
- is_answer_key: true if the document holds the solutions/answers of a test rather than the test itself: a "Barem de evaluare și de notare", an answer key, or a solutions booklet. Fill the BAC fields for the test it belongs to.
Use "" / 0 / false for anything not on the document. Do not guess.`,
    schema: IDENTITY_SCHEMA,
    tools: ['Read'],
    cwd: dirname(file.stored_path),
    addDirs: [dirname(file.stored_path)],
    maxTurns: 6
  })
}

async function processFile(fileId: number): Promise<void> {
  let file = db.getFile(fileId)
  if (!file) return
  if (file.mime === 'text/plain') return processTranscript(file)

  if (!file.force_process) {
    // 1. Byte-identical copy of a file already processed: no AI call needed.
    const same = db.findEarlierCopy(file, 'sha256')
    if (same) {
      db.setFileIdentity(file.id, same.doc_title, same.doc_key)
      db.markDuplicate(file.id, same.id)
      return
    }
  }

  // 2. Quick identification (title, BAC year/session/variant) before the long extraction.
  if (!file.doc_title) {
    const id = await identifyFile(file)
    db.setFileIdentity(file.id, id.title?.trim() || null, documentKey(id))
    if (id.is_answer_key) {
      db.setFileRole(file.id, 'answer_key')
      // A session started by a barem still gets its subject.
      const session = db.getSession(file.session_id)
      if (session && session.subject_id === null && id.bac_subject?.trim()) {
        db.updateSession(session.id, { subject_id: db.getOrCreateSubject(id.bac_subject).id, subject_auto: 1, ...(session.topic ? {} : { topic: id.title }) })
      }
    }
    notify()
    file = db.getFile(fileId)!
  }
  if (file.role === 'answer_key') return attachAnswerKey(file)
  if (!file.force_process) {
    const earlier = db.findEarlierCopy(file, 'doc_key')
    if (earlier) {
      db.markDuplicate(file.id, earlier.id)
      return
    }
  }

  // 3. Full extraction into cards.
  const session = db.getSession(file.session_id)
  const subjects = db.listSubjects().map((s) => s.name)

  const prompt = `You are processing one study file for a personal study app. The student is preparing for the Romanian baccalaureate (BAC).

File: ${file.stored_path}
(original name: ${file.original_name}${file.doc_title ? `; detected title: ${file.doc_title}` : ''})
Read it with the Read tool. For a PDF longer than 10 pages, read it in chunks with the "pages" parameter (up to 20 pages per call) until you have seen all of it.

Existing subjects: ${subjects.length ? subjects.map((s) => JSON.stringify(s)).join(', ') : '(none yet)'}
${session?.subject_name ? `The current study session's subject is ${JSON.stringify(session.subject_name)}.` : ''}

Return JSON only, matching the schema:
- subject: if an existing subject fits, return its exact name. Otherwise a short, general subject name in Romanian (e.g. "Matematică", "Fizică", "Informatică", "Limba și literatura română"), not a topic.
- topic: the specific topic of the whole file in Romanian (e.g. "Integrarea prin părți"); for a full BAC paper, e.g. "Test BAC – Simulare 2024, Varianta 3".
- content_type: "exercises" if the file is mainly problems to solve, else "material" (notes, textbook pages, slides, theory).
- cards:
  * For exercises: exactly one card per exercise, in the order they appear. Keep lettered sub-parts (a), (b), (c) of one exercise in the same card. Do not skip any exercise. In a BAC paper, each numbered item of Subiectul I, II and III is its own card. Fields:
    - kind "exercise"; title: short label using the file's numbering, e.g. "Subiectul I.3", "Subiectul II.1", "Exercițiul 4";
    - topic: the specific technique or concept the exercise practises, in Romanian;
    - problem_latex: the complete problem statement, transcribed faithfully in its original Romanian wording (translate to Romanian only if the source is in another language), as Markdown with all math in LaTeX ($...$ inline, $$...$$ display). Include all given data. Describe any figure in words.
    - final_answer: the final answer only, short, math in $...$ (one line per sub-part).
    - steps: a complete worked solution as numbered Markdown steps with LaTeX, each step saying why it is taken. Solve carefully and re-check every computation. If the file contains its own solution or a "Barem de evaluare", use it but verify it.
    - summary and explanation: "".
  * For material: one card per coherent concept or section (usually 1-6 cards). Fields:
    - kind "material"; title: the concept; topic: the specific topic;
    - summary: 2-4 sentence summary; explanation: a detailed explanation in Markdown with LaTeX, building from the basic facts to the conclusions, with a worked example where it helps;
    - problem_latex, final_answer, steps: "".
- page (every card): the 1-based PDF page where the exercise or section starts; 1 for an image.
${PARTS_RULES} Material cards: [].
- Programming (BAC Informatică, C++): for an exercise that asks to WRITE a C++ program or subprogram (e.g. "Scrieți programul C++…", "Scrieți definiția completă a subprogramului…"):
    - code_lang: "cpp". For anything else (pseudocode tracing, multiple choice, theory, maths): "".
    - starter_code: a compilable skeleton the student completes: the #include lines, "using namespace std;", and an empty main (or, for a subprogram, the function header with an empty body plus a small main that calls it on the statement's example, marked with the comment "// main de test – nu se cere la examen"). Never the solution.
    - tests: the statement's examples as runnable tests, [{input, output}] with the exact text read and the exact text printed. For a subprogram, use the test main's input/output. [] if there is no example.
    - input_file: the file the program reads (e.g. "bac.txt", "date.in") if the statement says so; "" for standard input (keyboard).
    - final_answer: one sentence on the idea of the solution (e.g. "Parcurgere a șirului cu memorarea maximului; O(n)"). steps: the full solution with the C++ code in a \`\`\`cpp block, then the explanation (and why it is efficient, if the statement asks for efficiency).
  Otherwise code_lang "", starter_code "", tests [], input_file "".
- ${RO} Use Romanian mathematical conventions where they differ (e.g. decimal comma in prose is fine, but keep LaTeX valid). LaTeX must compile in KaTeX (no \\begin{document}, no custom macros).`

  const result = await runStructured<Extraction>({
    prompt,
    schema: EXTRACTION_SCHEMA,
    tools: ['Read'],
    cwd: dirname(file.stored_path),
    addDirs: [dirname(file.stored_path)],
    maxTurns: 20
  })
  if (!result?.cards?.length) throw new Error('The AI found no exercises or material in this file')

  // Subject: reuse an existing one when it fits (matched case-insensitively), else create it.
  // A session without a subject takes the first detected one; a subject already set stays.
  // The cards carry the subject detected for their own file.
  const fresh = db.getSession(file.session_id)
  let subjectId = fresh?.subject_id ?? null
  if (result.subject?.trim()) subjectId = db.getOrCreateSubject(result.subject).id
  if (fresh && fresh.subject_id === null && subjectId !== null) {
    db.updateSession(fresh.id, { subject_id: subjectId, subject_auto: 1, ...(fresh.topic ? {} : { topic: result.topic ?? '' }) })
  } else if (fresh && !fresh.topic && result.topic) {
    db.updateSession(fresh.id, { topic: result.topic })
  }

  db.insertCards(file.session_id, file.id, subjectId, result.cards.map((c) => ({
    kind: c.kind === 'material' || result.content_type === 'material' && !c.problem_latex ? 'material' : 'exercise',
    title: c.title ?? '', topic: c.topic || result.topic || '', problem_latex: c.problem_latex ?? '', final_answer: c.final_answer ?? '',
    steps: c.steps ?? '', summary: c.summary ?? '', explanation: c.explanation ?? '',
    source_page: Number.isInteger(c.page) && c.page > 0 ? c.page : null,
    parts: cleanParts(c.parts),
    code_lang: c.code_lang === 'cpp' ? 'cpp' : null,
    starter_code: c.code_lang === 'cpp' ? c.starter_code || null : null,
    tests: c.code_lang === 'cpp' && c.tests?.length ? c.tests.map((t) => ({ input: t.input ?? '', output: t.output ?? '' })) : null,
    input_file: c.code_lang === 'cpp' ? c.input_file?.trim() || null : null
  })))
  db.setFileStatus(file.id, 'done', null, result.content_type, JSON.stringify(result))

  // A barem of this test added earlier was waiting for these cards.
  const done = db.getFile(file.id)!
  for (const key of db.waitingAnswerKeysFor(done)) {
    db.setFileStatus(key.id, 'processing', null)
    enqueue(key.id)
  }
}

// ------------------------------------------------------------------------------------------------
// Lecture audio: the transcript (made on this computer by Whisper) becomes a summary + material cards
// ------------------------------------------------------------------------------------------------

/** Stores a lecture transcript as a text file of the running session (or a new one) and processes it. */
export function addLecture(audioName: string, transcript: string): { sessionId: number; fileId: number } {
  if (!transcript.trim()) throw new Error('The transcript is empty: no speech was recognised')
  let session = db.getActiveSession()
  if (!session) session = db.createSession(null, '', true, true)
  const stored = join(filesDir(), `${randomUUID()}.txt`)
  writeFileSync(stored, transcript, 'utf8')
  const sha256 = createHash('sha256').update(transcript).digest('hex')
  const name = audioName.replace(/\.[^.]+$/, '') + ' (transcript).txt'
  const file = db.insertFile(session.id, name, stored, 'text/plain', sha256)
  db.raw().prepare("UPDATE files SET source = 'lecture', doc_title = ? WHERE id = ?").run(audioName.replace(/\.[^.]+$/, ''), file.id)
  notify()
  enqueue(file.id)
  return { sessionId: session.id, fileId: file.id }
}

async function processTranscript(file: StudyFile): Promise<void> {
  const transcript = readFileSync(file.stored_path, 'utf8')
  const session = db.getSession(file.session_id)
  const subjects = db.listSubjects().map((s) => s.name)
  const result = await runStructured<Extraction>({
    prompt: `This is the automatic transcript of a recorded lecture or lesson (speech recognition, so expect misheard words, no punctuation in places and math read out loud). The student prepares for the Romanian baccalaureate (BAC). Turn it into study material.

Recording: ${file.doc_title ?? file.original_name}
Existing subjects: ${subjects.length ? subjects.map((s) => JSON.stringify(s)).join(', ') : '(none yet)'}
${session?.subject_name ? `The current study session's subject is ${JSON.stringify(session.subject_name)}.` : ''}

Transcript:
"""
${transcript.slice(0, 120000)}
"""

Return JSON matching the schema:
- subject: an existing subject's exact name if one fits, else a short general subject name in Romanian.
- topic: the lecture's main topic in Romanian. content_type: "material".
- cards: first one card titled "Rezumatul lecției" with a summary (5-8 sentences) and, as its explanation, a structured outline of the whole lecture (Markdown headings and bullets, math in LaTeX). Then one material card per concept taught (usually 2-8): title, topic, summary (2-4 sentences), explanation (a clean explanation in Markdown with LaTeX, fixing the transcription's errors, with a worked example where the lecture gave one). If the teacher worked through exercises, add them as exercise cards (problem_latex, final_answer, steps) only when the transcript gives enough to state them exactly.
- page: 1 for every card. parts: []. code_lang "", starter_code "", tests [], input_file "".
- Write math as LaTeX even when it was spoken ("x la pătrat" -> $x^2$). Do not invent content the lecture did not cover. ${RO}`,
    schema: EXTRACTION_SCHEMA,
    tools: [],
    cwd: dataDir,
    maxTurns: 4
  })
  if (!result?.cards?.length) throw new Error('The AI found nothing to make cards from in this transcript')
  const fresh = db.getSession(file.session_id)
  let subjectId = fresh?.subject_id ?? null
  if (result.subject?.trim()) subjectId = db.getOrCreateSubject(result.subject).id
  if (fresh && fresh.subject_id === null && subjectId !== null) db.updateSession(fresh.id, { subject_id: subjectId, subject_auto: 1, ...(fresh.topic ? {} : { topic: result.topic ?? '' }) })
  db.insertCards(file.session_id, file.id, subjectId, result.cards.map((c) => ({
    kind: c.kind === 'exercise' && c.problem_latex ? 'exercise' : 'material',
    title: c.title ?? '', topic: c.topic || result.topic || '', problem_latex: c.problem_latex ?? '', final_answer: c.final_answer ?? '',
    steps: c.steps ?? '', summary: c.summary ?? '', explanation: c.explanation ?? '', source_page: null, parts: [],
    code_lang: null, starter_code: null, tests: null, input_file: null
  })))
  db.setFileStatus(file.id, 'done', null, 'material', JSON.stringify(result))
}

// ------------------------------------------------------------------------------------------------
// Answer keys (barem): attach official solutions to the exercise cards of the same test
// ------------------------------------------------------------------------------------------------

interface Attachment {
  cards: { card_id: number; official_solution: string; final_answer: string; parts: { label: string; final_answer: string }[] }[]
}

const normTitle = (t: string): string => slug(t).replace(/^(exercitiul|exercise|problema|subiectul)-?/, 's-')

async function attachAnswerKey(key: StudyFile): Promise<void> {
  const targets = db.exerciseFilesFor(key)
  if (!targets.length) {
    // The exercises are not here yet; processing them later attaches this file (see the end of processFile).
    db.setFileStatus(key.id, 'done', null, 'exercises')
    return
  }
  for (const target of targets) {
    const cards = db.listFileCards(target.id).filter((c) => c.kind === 'exercise')
    if (!cards.length) continue
    const res = await runStructured<Attachment>({
      prompt: `This file is the answer key (BAC "barem de evaluare și de notare" or a solutions booklet) of a test whose exercises are already in the app as cards.

Answer key file: ${key.stored_path}
Read it with the Read tool (for a PDF longer than 10 pages, read it in chunks of up to 20 pages with the "pages" parameter).

The exercise cards (id, title, statement${cards.some((c) => c.parts?.length) ? ', sub-parts' : ''}):
${cards.map((c) => `--- card_id ${c.id}: ${c.title}
${c.problem_latex}${c.parts?.length ? `
Sub-parts: ${c.parts.map((p) => p.label + ')').join(' ')}` : ''}`).join('\n')}

Return JSON {"cards": [...]}, one entry for every card the answer key covers:
- card_id: from the list above.
- official_solution: the answer key's solution for this exercise, transcribed faithfully in Romanian as Markdown with LaTeX ($...$ inline, $$...$$ display). Keep the barem's steps and its points per step (e.g. "**3p**"), and the sub-part labels a), b), c).
- final_answer: the final answer according to the answer key, short, LaTeX in $...$ (one line per sub-part).
- parts: for a card with sub-parts, [{label, final_answer}] for each sub-part, by the answer key; otherwise [].
Only match by exercise number (e.g. Subiectul II.1 ↔ II.1). Skip cards the key does not cover. LaTeX must compile in KaTeX.`,
      schema: {
        type: 'object', additionalProperties: false, required: ['cards'],
        properties: {
          cards: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['card_id', 'official_solution', 'final_answer', 'parts'],
              properties: {
                card_id: { type: 'integer' }, official_solution: str, final_answer: str,
                parts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'final_answer'], properties: { label: str, final_answer: str } } }
              }
            }
          }
        }
      },
      tools: ['Read'],
      cwd: dirname(key.stored_path),
      addDirs: [dirname(key.stored_path)],
      maxTurns: 20
    })
    const byId = new Map(cards.map((c) => [c.id, c]))
    for (const a of res.cards ?? []) {
      const card = byId.get(a.card_id)
      if (!card || !a.official_solution?.trim()) continue
      // The barem's answers replace the AI's own where they exist.
      const parts = card.parts?.length
        ? card.parts.map((p) => ({ ...p, final_answer: a.parts?.find((x) => String(x.label).replace(/[()\s.]/g, '') === p.label)?.final_answer || p.final_answer }))
        : null
      db.setOfficialSolution(card.id, key.id, a.official_solution, a.final_answer, parts)
    }
    // Cards this barem made before answer keys existed: move the student's work onto the matching
    // subject card (same exercise number), then drop the barem's copy. Unmatched cards are kept.
    const targetByTitle = new Map(cards.map((c) => [normTitle(c.title), c.id]))
    for (const old of db.listFileCards(key.id)) {
      const to = targetByTitle.get(normTitle(old.title))
      if (to) db.mergeCardInto(old.id, to)
    }
  }
  db.setFileStatus(key.id, 'done', null, 'exercises')
}

// ------------------------------------------------------------------------------------------------
// Attempt checking (no spoilers)
// ------------------------------------------------------------------------------------------------

function cleanParts(parts: { label: string; statement: string; final_answer: string }[] | undefined): CardPart[] {
  return (parts ?? [])
    .filter((p) => p && (p.statement ?? '').trim())
    .map((p) => ({ label: String(p.label ?? '').replace(/[()\s.]/g, '') || '?', statement: p.statement, final_answer: p.final_answer ?? '', revealed_at: null }))
}

/** Lettered sub-parts in a statement: "a)", "(b)", "**c)**" at the start of a line or after a sentence. */
const HAS_PARTS = /(^|\n|\.\s)\s*(\*\*)?\(?[a-e]\)(\*\*)?\s/i

/**
 * Cards made before sub-parts existed have parts = null. On first open they are split: with no AI call
 * when the statement has no a)/b) markers, otherwise one short call that reuses the stored solution.
 */
export async function ensureParts(cardId: number): Promise<Card> {
  const card = db.getCard(cardId)
  if (!card) throw new Error('Card not found')
  if (card.parts !== null) return card
  if (card.kind !== 'exercise' || !HAS_PARTS.test(card.problem_latex)) {
    db.setCardParts(cardId, [])
    return db.getCard(cardId)!
  }
  const res = await runStructured<{ parts: { label: string; statement: string; final_answer: string }[] }>({
    prompt: `Split this exercise into its sub-parts. Do not solve anything new: take each sub-part's answer from the reference answer and solution.

Problem:
${card.problem_latex}

Reference final answer:
${card.final_answer}

Reference worked solution:
${card.steps}

Return JSON {"parts": [...]}.
${PARTS_RULES}
- ${RO}`,
    schema: { type: 'object', additionalProperties: false, properties: { parts: PARTS_SCHEMA }, required: ['parts'] },
    tools: [],
    cwd: dataDir,
    maxTurns: 3
  })
  db.setCardParts(cardId, cleanParts(res.parts))
  notify()
  return db.getCard(cardId)!
}

export async function checkAttempt(cardId: number, answer: string, partLabel: string | null = null): Promise<Attempt> {
  const card = db.getCard(cardId)
  if (!card) throw new Error('Card not found')
  const part = partLabel ? card.parts?.find((p) => p.label === partLabel) ?? null : null
  const res = await runStructured<{ verdict: Verdict; feedback: string; pattern: string; reason: string }>({
    prompt: `A student submitted an answer to ${part ? `sub-part ${part.label}) of an exercise` : 'an exercise'}. Judge it against the reference solution.

Problem:
${card.problem_latex}
${part ? `
The student is answering ONLY sub-part ${part.label}):
${part.statement}

Reference answer for sub-part ${part.label}) (SECRET):
${part.final_answer}
` : ''}
Reference final answer${part ? ' of the whole exercise' : ''} (SECRET):
${card.final_answer}

Reference worked solution (SECRET):
${card.steps}
${card.official_solution ? `
Official answer key / barem for this exercise (SECRET; authoritative where it differs from the above):
${card.official_solution}
` : ''}
${card.code_lang === 'cpp' ? `Student's C++ code:
\`\`\`cpp
${answer}
\`\`\`` : `Student's answer (LaTeX from a math editor; may also contain text):
${answer}`}

Rules:
- ${part ? `Judge only sub-part ${part.label}). Ignore the other sub-parts.` : 'Judge the whole exercise.'}
- verdict "correct" if it is mathematically equivalent to the reference (accept equivalent forms, simplifications, reasonable rounding); "partial" if ${part ? 'it is on the right track but unfinished' : 'some sub-parts are right'} or right but unfinished/unsimplified in a way that matters; otherwise "incorrect".
${card.code_lang === 'cpp' ? `- This is C++ code. "correct" if it solves the task for every valid input within the statement's limits (and is efficient if the statement asks for efficiency), compiles with g++ (C++17), and reads/writes exactly as required; "partial" if it works on the examples but misses edge cases, is not efficient when efficiency is required, or has small format errors; else "incorrect". In the feedback, name the kind of problem and where (e.g. "verifică ce se întâmplă când toate valorile sunt negative", "bucla de la linia cu while nu se oprește"), but do NOT write corrected code.
` : ''}- For a "show that / arătați că" question the student's answer is their work: "correct" if the computation or reasoning really establishes the result, "partial" if it is right but skips a step the BAC barem would require, "incorrect" if it contains an error or only restates the result.
- feedback: 1-3 sentences, in Romanian with correct diacritics, Markdown with LaTeX in $...$. NEVER state or hint the reference answer's value, and do not give away solution steps. If wrong, point to where to look again (e.g. "verifică din nou semnul când derivezi funcția interioară") or ask one guiding question. If correct, confirm briefly.
For the student's mistake journal (when the verdict is not "correct"):
${patternRules()}`,
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { verdict: { type: 'string', enum: ['correct', 'partial', 'incorrect'] }, feedback: { type: 'string' }, pattern: { type: 'string' }, reason: { type: 'string' } },
      required: ['verdict', 'feedback', 'pattern', 'reason']
    },
    tools: [],
    cwd: dataDir,
    maxTurns: 3
  })
  const a = db.insertAttempt(cardId, answer, res.verdict, res.feedback, part?.label ?? null)
  if (res.verdict !== 'correct') {
    addMistake({ cardId, attemptId: a.id, source: 'attempt', part: part?.label ?? null, answer, reason: res.reason?.trim() || res.feedback, pattern: res.pattern || '' })
  }
  notify()
  return a
}

// ------------------------------------------------------------------------------------------------
// Hint ladder: each press gives a stronger hint than the last, never the answer itself
// ------------------------------------------------------------------------------------------------

const HINT_LEVELS = [
  'a gentle nudge: which concept, definition or formula the exercise is about, as a question if possible',
  'the method: which approach or technique to use and why it fits, without doing any step',
  'the first concrete step: what to write or compute first (you may set it up, but do not carry it out)',
  'a stronger push: carry out the first step and say what the next step is, still without the final result',
  'nearly there: walk through the solution up to the last step, leaving the final computation and the answer to the student'
]

export async function nextHint(cardId: number, partLabel: string | null = null): Promise<Card> {
  const card = db.getCard(cardId)
  if (!card) throw new Error('Card not found')
  const level = Math.min(card.hints.length, HINT_LEVELS.length - 1)
  const part = partLabel ? card.parts?.find((p) => p.label === partLabel) ?? null : null
  const attempts = db.listAttempts(cardId).slice(-4)
  const res = await runStructured<{ hint: string }>({
    prompt: `Give a student the next hint for an exercise. This is hint number ${card.hints.length + 1}; each hint must be clearly stronger than the ones before it.

Exercise:
${card.problem_latex}
${part ? `\nThe student is working on sub-part ${part.label}): ${part.statement}\n` : ''}
Reference answer (SECRET, never state it): ${part?.final_answer || card.final_answer}
Reference solution (SECRET):
${card.steps}
${card.official_solution ? `Official barem (SECRET):\n${card.official_solution}\n` : ''}
Hints already given:
${card.hints.length ? card.hints.map((h, i) => `${i + 1}. ${h}`).join('\n') : '(none)'}
${attempts.length ? `The student's recent attempts: ${attempts.map((a) => `${a.part ? a.part + ') ' : ''}${a.answer_latex} -> ${a.verdict}`).join('; ')}` : ''}

This hint's strength: ${HINT_LEVELS[level]}.
Return JSON {"hint": "..."}: 1-3 sentences, Markdown with LaTeX in $...$, Socratic where it can be. Never give the final answer. ${RO}`,
    schema: { type: 'object', additionalProperties: false, required: ['hint'], properties: { hint: { type: 'string' } } },
    tools: [],
    cwd: dataDir,
    maxTurns: 3
  })
  const hint = (part ? `**${part.label})** ` : '') + (res.hint ?? '').trim()
  if (!hint.trim()) throw new Error('The AI gave no hint; try again')
  db.setCardHints(cardId, [...card.hints, hint])
  notify()
  return db.getCard(cardId)!
}

// ------------------------------------------------------------------------------------------------
// Tutor chat
// ------------------------------------------------------------------------------------------------

function tutorSystem(card: Card, workDir: string): string {
  const file = card.file_id ? db.getFile(card.file_id) : null
  const attempts = db.listAttempts(card.id)
  const answerShown = !!card.answer_revealed_at
  const stepsShown = !!card.steps_revealed_at
  const vizDir = join(workDir, 'viz')
  const isExercise = card.kind === 'exercise'
  return `
# Study app tutor

You are the tutor inside the student's personal study app. The student is preparing for the Romanian baccalaureate (BAC). The conversation is about one ${isExercise ? 'exercise' : 'piece of study material'}.

Subject: ${card.subject_name ?? 'unknown'} | Topic: ${card.topic || 'unknown'} | Card: ${card.title}
${isExercise ? `## Problem\n${card.problem_latex}` : `## Material summary\n${card.summary}\n\n## Material explanation\n${card.explanation}`}
${isExercise ? `
## Reference solution (HIDDEN from the student unless noted)
Final answer: ${card.final_answer}
Worked steps:
${card.steps}
${card.official_solution ? `
Official barem (the BAC answer key; authoritative, and the points per step show what the graders expect):
${card.official_solution}
` : ''}
Student state: final answer ${answerShown ? 'REVEALED (the student has seen it)' : 'hidden'}; worked steps ${stepsShown ? 'REVEALED' : 'hidden'}.
Sub-parts: ${card.parts?.length ? card.parts.map((p) => `${p.label})${p.revealed_at ? ' (answer REVEALED)' : ''}`).join(', ') : 'none'}
Attempts so far: ${attempts.length ? attempts.map((a) => `\n- ${a.part ? a.part + ') ' : ''}${a.answer_latex} -> ${a.verdict}`).join('') : 'none'}` : ''}
${file ? `Original file (read it with Read if you need it, e.g. for a figure): ${file.stored_path}` : ''}
${card.code_lang === 'cpp' ? `
## Programming exercise (C++)
The student writes C++ in the app's editor and runs it with g++ (C++17). ${card.input_file ? `Input is read from the file "${card.input_file}".` : 'Input is read from the keyboard (stdin).'}
The student's current code:
\`\`\`cpp
${card.user_code?.trim() || card.starter_code || '(empty)'}
\`\`\`
When you talk about their code, refer to it by line or by what it does. Guide with questions; do not write the full solution unless the student asks for it. Code you show goes in \`\`\`cpp blocks.` : ''}

## How to teach
- Load the teach-me skill with the Skill tool at the start of this conversation and teach by its two principles. ${tutorSkillHint()}
- Be Socratic: guide with one or two questions at a time, and give hints rather than answers. Give the final answer or a full solution only when the student explicitly asks for it. Things the student has already revealed may be discussed openly.
- Adapting teach-me to this app: there are no "quiz" or "ask_user_question" tools. Ask in plain text; for a multiple-choice check, list options A-D on separate lines and wait for the reply. There is no researcher subagent: if you are unsure of a fact, say so. Scale the probe/plan phases to one card: a quick probing question or two, no dependency-map plan unless the student asks to learn the underlying topic in depth.
- Visuals: when a picture is really clearer than words, follow the visualize skill's judgment on whether and what to draw. Its maker subagents do not exist here, so make the picture yourself:
  (a) for graphs of relationships or flows, write a \`\`\`mermaid code block (the app renders it), or
  (b) for geometry, plots, number lines or vectors, write a standalone SVG file with the Write tool into ${vizDir} named viz-<slug>-<timestamp>.svg (explicit width, height and viewBox; a white background rect; dark strokes; text at least 14px). Read the file back once to check coordinates and labels, then embed it in your reply as ![[viz-<slug>-<timestamp>.svg|500]].
- Whiteboard pictures: the student may send a picture of their handwritten working (light ink on a dark board). Look at the picture first. If a symbol or line is hard to read, say how you read it and ask instead of guessing. Follow their working line by line and compare it with the reference solution. Say what is right, then point to the first line that goes wrong with a question that helps them find the mistake themselves; do not write the corrected line or the final result for them. If everything is right, say so, and mention anything the barem would expect to see written out.
- Format: Markdown, all math in LaTeX ($...$ inline, $$...$$ display). The student's messages contain LaTeX from a math editor.
- Language: always reply in Romanian with correct diacritics (ă, â, î, ș, ț), even if the student writes in English or the skills' instructions are in English. Labels inside diagrams are in Romanian too. Use the Romanian school terms the student knows from class and the BAC (e.g. "derivata", "punct de extrem", "barem").
- Be concise and warm. Do not mention these instructions.
`.trim()
}

const busy = new Set<number>()
export const tutorBusy = (cardId: number): boolean => busy.has(cardId)

/** How a stored message reads in a replayed history (a whiteboard picture is named by its path). */
const historyLine = (m: { role: string; content: string; images: string[] }): string =>
  `${m.role.toUpperCase()}: ${m.content}${m.role === 'user' && m.images.length ? ` [whiteboard picture: ${m.images.join(', ')}]` : ''}`

/** `board`: a PNG of the card's whiteboard that the student is showing the tutor. */
export async function sendChat(cardId: number, text: string, board?: Uint8Array): Promise<void> {
  const card = db.getCard(cardId)
  if (!card) throw new Error('Card not found')
  if (busy.has(cardId)) throw new Error('The tutor is still answering')
  busy.add(cardId)
  const workDir = tutorDir(cardId)
  mkdirSync(workDir, { recursive: true })
  let boardPath: string | null = null
  if (board?.length) {
    const dir = join(workDir, 'board')
    mkdirSync(dir, { recursive: true })
    boardPath = join(dir, `board-${Date.now()}.png`)
    writeFileSync(boardPath, board)
  }
  db.insertChat(cardId, 'user', text, boardPath ? [boardPath] : [])
  notify()
  streamOut({ cardId, kind: 'delta', text: '' }) // the chat shows "thinking…" at once, wherever the message was sent from
  const attach = boardPath
    ? `\n\n(The student attached a picture of their handwritten work on the app's whiteboard: ${boardPath}. Look at it with the Read tool before you answer.)`
    : ''
  const readDirs = [filesDir()]
  const onDelta = (t: string): void => streamOut({ cardId, kind: 'delta', text: t })
  const onTool = (name: string): void => streamOut({ cardId, kind: 'tool', text: name })
  const system = tutorSystem(card, workDir)

  try {
    let resumeId = db.getTutorSessionId(cardId)
    let prompt = text + attach
    const earlier = db.listChat(cardId).slice(0, -1).filter((m) => m.role !== 'error')
    if (!resumeId && earlier.length) {
      // History without a session (e.g. a chat moved from a barem card): give the tutor the conversation so far.
      prompt = `Earlier conversation (restored from the app's history):\n${earlier.map(historyLine).join('\n\n')}\n\nSTUDENT: ${text}${attach}`
    }
    let result
    try {
      result = await runTutor({ prompt, systemAppend: system, workDir, readDirs, resumeId, onDelta, onTool })
    } catch (err) {
      if (!resumeId) throw err
      // The stored Claude Code session could not be resumed (deleted, moved...). Start a new one
      // and replay the stored history as context.
      resumeId = null
      const history = db.listChat(cardId).slice(0, -1)
      prompt = `Earlier conversation (restored from the app's history):\n${history.map(historyLine).join('\n\n')}\n\nSTUDENT: ${text}${attach}`
      streamOut({ cardId, kind: 'delta', text: '' })
      result = await runTutor({ prompt, systemAppend: system, workDir, readDirs, resumeId, onDelta, onTool })
    }
    db.setTutorSessionId(cardId, result.sessionId)
    db.insertChat(cardId, 'assistant', result.text || '(no reply)', result.images)
    streamOut({ cardId, kind: 'done' })
    // A whiteboard check that found an error goes into the mistake journal (in the background).
    if (boardPath && result.text) journalBoardCheck(card, result.text).then(notify).catch(() => {})
  } catch (err) {
    db.insertChat(cardId, 'error', String((err as Error).message ?? err))
    streamOut({ cardId, kind: 'error', text: String((err as Error).message ?? err) })
  } finally {
    busy.delete(cardId)
    notify()
  }
}
