// Types shared between the main process, preload and renderer.

export interface Subject {
  id: number
  name: string
  color: string
  created_at: string
}

export interface Session {
  id: number
  subject_id: number | null
  subject_name: string | null
  subject_color: string | null
  topic: string
  notes: string
  started_at: string // ISO
  ended_at: string | null
  /** Seconds. For a running session this is the time banked before the current run segment. */
  duration_sec: number
  /** ISO time the current run segment started; null when stopped. */
  running_since: string | null
  subject_auto: number // 1 if the subject was set by the AI
  created_at: string
  card_count?: number
  file_count?: number
}

/** 'duplicate': the same document was already done in an earlier session; waiting for the user to decide. */
export type FileStatus = 'processing' | 'done' | 'error' | 'duplicate'

export interface StudyFile {
  id: number
  session_id: number
  original_name: string
  stored_path: string
  mime: string
  status: FileStatus
  error: string | null
  content_type: 'exercises' | 'material' | null
  created_at: string
  sha256: string | null
  doc_title: string | null
  doc_key: string | null
  duplicate_of: number | null
  force_process: number
  /** 'answer_key': a barem/solutions file; its solutions are attached to the exercise cards of the same test. */
  role: 'answer_key' | null
  attached_cards?: number
  /** Filled by listFiles for duplicates: when and in which session the earlier copy was done. */
  duplicate_info?: { session_id: number; created_at: string; doc_title: string | null; original_name: string } | null
}

export interface DoneDocument {
  file_id: number
  session_id: number
  doc_title: string
  doc_key: string
  created_at: string
  subject_name: string | null
  exercises: number
  solved: number
}

export type CardKind = 'exercise' | 'material'

/** One sub-part a), b), c)... of an exercise. */
export interface CardPart {
  label: string // "a", "b", ...
  statement: string // Markdown + LaTeX
  final_answer: string
  revealed_at?: string | null
}

export interface Card {
  id: number
  session_id: number
  file_id: number | null
  subject_id: number | null
  subject_name?: string | null
  kind: CardKind
  title: string
  topic: string
  problem_latex: string
  final_answer: string
  steps: string
  summary: string
  explanation: string
  order_index: number
  answer_revealed_at: string | null
  steps_revealed_at: string | null
  origin: 'file' | 'generated'
  parent_card_id: number | null
  source_page: number | null
  /** Sub-parts; [] = none; null = not split yet (cards made before v4, split on first open). */
  parts: CardPart[] | null
  correct_parts?: number
  /** 'cpp' for a programming exercise (code editor + compiler); null otherwise. */
  code_lang: 'cpp' | null
  starter_code: string | null
  /** Examples from the statement, runnable as tests. */
  tests: TestCase[] | null
  /** File the program reads its input from (e.g. "bac.txt"); null/'' = standard input. */
  input_file: string | null
  /** The student's code, saved as they type. */
  user_code: string | null
  /** The official solution from an attached answer key (barem), Markdown + LaTeX. */
  official_solution: string | null
  official_file_id: number | null
  /** Hint ladder: the hints given so far, weakest first (their count feeds weak topics). */
  hints: string[]
  created_at: string
  attempt_count?: number
  correct_count?: number
}

export type Verdict = 'correct' | 'partial' | 'incorrect'

export interface Attempt {
  id: number
  card_id: number
  part: string | null
  answer_latex: string
  verdict: Verdict
  feedback: string
  created_at: string
}

export interface ChatMessage {
  id: number
  card_id: number
  role: 'user' | 'assistant' | 'error'
  content: string
  images: string[] // absolute paths inside the app data folder
  created_at: string
}

export interface SubjectTime {
  period: string // e.g. "2026-W48" or "2026-11"
  subject: string
  color: string
  minutes: number
}

export interface DayMinutes {
  day: string // YYYY-MM-DD (local)
  minutes: number
}

export interface WeakTopic {
  subject: string | null
  topic: string
  cards: number
  revealed_without_correct: number
  wrong_attempts: number
  hints_used: number
  score: number
}

/** One entry of the mistake journal: a wrong attempt, or a whiteboard check that found an error. */
export interface Mistake {
  id: number
  card_id: number
  card_title: string
  subject_name: string | null
  topic: string
  source: 'attempt' | 'board'
  part: string | null
  answer: string
  reason: string
  /** Short error-pattern tag in Romanian, e.g. "greșeală de semn"; '' = not tagged yet. */
  pattern: string
  created_at: string
}

export interface MistakeGroup {
  pattern: string
  count: number
  explanation: string
  advice: string
  mistake_ids: number[]
}

/** A spaced-review flashcard (SM-2). `due_at` null = new. */
export interface Flashcard {
  id: number
  card_id: number | null
  source: 'card' | 'ai' | 'manual'
  front: string
  back: string
  ease: number
  interval_days: number
  reps: number
  lapses: number
  due_at: string | null
  last_reviewed_at: string | null
  suspended: number
  created_at: string
  card_title?: string | null
  subject_name?: string | null
  subject_color?: string | null
  topic?: string | null
}

export interface ReviewQueue {
  cards: Flashcard[] // due first (oldest due first), then today's new ones
  due: number
  fresh: number
  reviewedToday: number
  total: number
  /** Interval in days each grade would give the first card (again, hard, good, easy). */
  preview: [number, number, number, number] | null
}

export interface Exam {
  id: number
  subject_id: number | null
  subject_name: string | null
  subject_color: string | null
  title: string
  exam_date: string // YYYY-MM-DD
  notes: string
  days_left: number
}

export interface PlanItem {
  subject: string
  topic: string
  minutes: number
  kind: 'review' | 'practice' | 'learn' | 'mock' | 'rest'
  why: string
}

export interface StudyPlan {
  id: number
  made_on: string
  days: { date: string; items: PlanItem[] }[]
  note: string
  created_at: string
}

/** How well a topic is known: correct work, hints, wrong attempts and how long ago it was practised. */
export interface TopicMastery {
  subject_id: number | null
  subject: string | null
  color: string | null
  topic: string
  cards: number
  solved: number
  wrong: number
  hints: number
  revealed: number
  last_practiced: string | null
  days_since: number | null
  /** 0..1 */
  mastery: number
}

export interface MistakeDigest {
  week: string // ISO week, e.g. 2026-W49
  groups: MistakeGroup[]
  created_at: string
}

export interface Stats {
  byWeek: SubjectTime[]
  byMonth: SubjectTime[]
  days: DayMinutes[]
  currentStreak: number
  longestStreak: number
  totalMinutes: number
  weakTopics: WeakTopic[]
}

export interface AiStatus {
  engine: 'sdk' | 'cli' | 'unknown'
  ok: boolean
  detail: string
  skills: string[]
  model?: string
}

export interface AddFileInput {
  sessionId: number | null
  /** Path on disk (drag & drop, file picker). */
  path?: string
  /** Raw bytes (pasted screenshot). */
  bytes?: Uint8Array
  name?: string
  /** Where it came from (NULL = added by hand). */
  source?: 'capture' | 'inbox' | 'batch' | 'lecture' | 'library'
  batchId?: number
  /** Give the file its own (not running) session instead of joining the running one (batch import). */
  ownSession?: boolean
  /** Put the file in this session (the library puts a paper's barem next to the paper). */
  intoSession?: number
  /** Study it even if the same test was done before (the user already confirmed). */
  force?: boolean
  /** Known identity (the library knows which paper it downloaded): skips the AI identification. */
  identity?: { title: string; key: string; answerKey: boolean }
}

export interface MockQuestion {
  card_id: number
  answer: string
  verdict: Verdict | 'unanswered' | null
  feedback: string
  attempt_id: number | null
}

export interface MockTest {
  id: number
  title: string
  config: { subjectIds: number[]; topics: string[]; count: number; minutes: number; generate: boolean }
  questions: MockQuestion[]
  session_id: number | null
  status: 'running' | 'grading' | 'done'
  started_at: string
  finished_at: string | null
  time_limit_sec: number
  duration_sec: number | null
  score: number | null
  max_score: number | null
  summary: string
  cards?: Card[]
}

export interface FormulaSheet {
  subject_id: number
  subject: string
  content: string
  updated_at: string | null
  card_ids: number[]
  /** Cards of the subject not pulled into the sheet yet. */
  pending: number
}

export interface InboxStatus { folder: string; watching: boolean; imported: number; skipped: number; lastImport: string | null; error: string }

export interface ImportBatch {
  id: number
  folder: string
  total: number
  created_at: string
  done: number
  failed: number
  duplicate: number
  processing: number
  files: { id: number; name: string; status: string; error: string | null; subject: string | null; session_id: number }[]
}

export interface ChatStreamEvent {
  cardId: number
  kind: 'delta' | 'tool' | 'done' | 'error'
  text?: string
}

export interface TestCase { input: string; output: string }

export interface RunResult {
  compiled: boolean
  compileMessages: string
  compileMs: number
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  runMs: number
  truncated: boolean
}

export interface TestResult {
  input: string
  expected: string
  actual: string
  passed: boolean
  error: string | null
  run: RunResult
}

export interface CompilerStatus { found: boolean; path: string; version: string; flags: string }

export interface Api {
  // subjects
  listSubjects(): Promise<Subject[]>
  createSubject(name: string): Promise<Subject>
  // sessions
  getActiveSession(): Promise<Session | null>
  getSession(id: number): Promise<Session | null>
  listSessions(search: string): Promise<Session[]>
  createSession(input: { subjectId: number | null; topic: string; start: boolean }): Promise<Session>
  updateSession(id: number, patch: Partial<Pick<Session, 'subject_id' | 'topic' | 'notes' | 'duration_sec' | 'started_at'>>): Promise<Session>
  startSession(id: number): Promise<Session>
  stopSession(id: number): Promise<Session>
  deleteSession(id: number): Promise<void>
  // files
  pickFiles(): Promise<string[]>
  addFile(input: AddFileInput): Promise<{ sessionId: number; fileId: number }>
  listFiles(sessionId: number): Promise<StudyFile[]>
  retryFile(fileId: number): Promise<void>
  /** Process a file flagged as a duplicate anyway. */
  processAnyway(fileId: number): Promise<void>
  removeFile(fileId: number): Promise<void>
  listDoneDocuments(): Promise<DoneDocument[]>
  openPath(path: string): Promise<void>
  pathForFile(file: File): string
  // cards
  listCards(sessionId: number): Promise<Card[]>
  getCard(id: number): Promise<Card | null>
  markRevealed(id: number, what: 'answer' | 'steps'): Promise<Card>
  deleteCard(id: number): Promise<void>
  // attempts
  listAttempts(cardId: number): Promise<Attempt[]>
  checkAttempt(cardId: number, answerLatex: string, part?: string | null): Promise<Attempt>
  /** Splits an older card into its sub-parts (AI call only when the statement has a), b)...). */
  ensureParts(cardId: number): Promise<Card>
  revealPart(cardId: number, label: string): Promise<Card>
  // code
  runCode(code: string, input: string, inputFile?: string): Promise<RunResult>
  runTests(code: string, tests: TestCase[], inputFile?: string): Promise<TestResult[]>
  saveUserCode(cardId: number, code: string): Promise<void>
  /** The card's whiteboard as saved JSON, or null if it has none yet. */
  getWhiteboard(cardId: number): Promise<string | null>
  saveWhiteboard(cardId: number, data: string): Promise<void>
  compilerStatus(): Promise<CompilerStatus>
  /** OS and whether the window is drawn as glass (Windows acrylic). */
  platform(): Promise<{ os: string; glass: boolean }>
  // chat
  listChat(cardId: number): Promise<ChatMessage[]>
  /** `board`: a PNG of the whiteboard to show the tutor along with the message. */
  sendChat(cardId: number, text: string, board?: Uint8Array): Promise<void>
  onChatStream(cb: (e: ChatStreamEvent) => void): () => void
  // misc
  getStats(): Promise<Stats>
  onDataChanged(cb: () => void): () => void
  aiStatus(): Promise<AiStatus>
  getSettings(): Promise<Record<string, string>>
  setSetting(key: string, value: string): Promise<void>
  fileUrl(path: string): string
  /** Generic IPC for the feature modules (typed wrappers in renderer/src/lib/api.ts). */
  call<T = unknown>(channel: string, ...args: unknown[]): Promise<T>
  /** Subscribe to a main-process event; returns the unsubscribe function. */
  on<T = unknown>(channel: string, cb: (payload: T) => void): () => void
}

/** An example input set from a pseudocode exercise, e.g. {label: "a)", values: "12 3"}. */
export interface TraceInput { label: string; values: string }

/** A card's pseudocode, cleaned up for the trace table. */
export interface CardTrace {
  card_id: number
  code: string
  inputs: TraceInput[]
  /** 1 = the student corrected the code by hand. */
  edited: number
  updated_at: string
}

/** A past BAC paper in the library (catalog read from pro-matematica.ro and subiectebac.ro). */
export interface LibraryPaper {
  key: string
  subject: 'matematica' | 'informatica'
  year: number
  session: 'sesiunea_iunie_iulie' | 'sesiunea_august' | 'sesiunea_speciala' | 'rezerva' | 'simulare' | 'model' | 'test_antrenament'
  detail: string
  profile: 'mate-info' | 'st-nat' | 'tehnologic' | 'pedagogic'
  variant: string
  title: string
  subjectUrls: string[]
  baremUrls: string[]
  sites: string[]
  /** new = never studied; else the state of its import (done also covers the same test added by hand). */
  status: 'new' | 'processing' | 'done' | 'duplicate' | 'error'
  session_id: number | null
  done_at: string | null
}
export interface LibraryState {
  papers: LibraryPaper[]
  /** Sources ("site/subject") that could not be reached at the last update. */
  down: string[]
  updated_at: string | null
  refreshing: boolean
  progress: { done: number; total: number }
}
