import Database from 'better-sqlite3'
import { join } from 'node:path'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import type {
  CardPart, DoneDocument, TestCase, Attempt, Card, ChatMessage, DayMinutes, Session, Stats, StudyFile, Subject, SubjectTime, Verdict, WeakTopic
} from '@shared/types'

let db: Database.Database

// Apple's system colours (dark appearance): blue, orange, green, purple, yellow, teal, pink, indigo, brown, red.
const PALETTE = ['#0A84FF', '#FF9F0A', '#30D158', '#BF5AF2', '#FFD60A', '#64D2FF', '#FF375F', '#5E5CE6', '#AC8E68', '#FF453A']

/**
 * Schema. Versioned with PRAGMA user_version so later releases can migrate.
 * Tables marked "future" are not used by v1's UI but exist so spaced review,
 * generated exercises, the exam planner and Obsidian export need no migration of existing rows.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE subjects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    color TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    subject_auto INTEGER NOT NULL DEFAULT 0,
    topic TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    running_since TEXT,
    exam_id INTEGER,                         -- future: exam planner
    obsidian_path TEXT,                      -- future: Obsidian export
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE files (
    id INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_path TEXT NOT NULL,
    mime TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'processing',
    error TEXT,
    content_type TEXT,
    raw_ai_json TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE cards (
    id INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,                      -- 'exercise' | 'material'
    title TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    problem_latex TEXT NOT NULL DEFAULT '',
    final_answer TEXT NOT NULL DEFAULT '',
    steps TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    explanation TEXT NOT NULL DEFAULT '',
    order_index INTEGER NOT NULL DEFAULT 0,
    answer_revealed_at TEXT,
    steps_revealed_at TEXT,
    origin TEXT NOT NULL DEFAULT 'file',     -- future: 'generated' for "generate similar exercise"
    parent_card_id INTEGER REFERENCES cards(id) ON DELETE SET NULL,
    difficulty INTEGER,
    obsidian_path TEXT,                      -- future: Obsidian export
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX cards_session ON cards(session_id);
  CREATE INDEX cards_subject_topic ON cards(subject_id, topic);
  CREATE TABLE attempts (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    answer_latex TEXT NOT NULL,
    verdict TEXT NOT NULL,
    feedback TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX attempts_card ON attempts(card_id);
  CREATE TABLE chat_messages (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    images TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX chat_card ON chat_messages(card_id);
  CREATE TABLE card_ai_state (
    card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    tutor_session_id TEXT
  );
  -- future: flashcards / spaced review (SM-2 style state + review log)
  CREATE TABLE review_state (
    card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    ease REAL NOT NULL DEFAULT 2.5,
    interval_days REAL NOT NULL DEFAULT 0,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    due_at TEXT,
    last_reviewed_at TEXT
  );
  CREATE TABLE reviews (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    grade INTEGER NOT NULL,
    reviewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  -- future: exam planner
  CREATE TABLE exams (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    exam_date TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE exam_topics (
    exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    PRIMARY KEY (exam_id, topic)
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // v2: document title + identity, so a practice test that was already done is recognised.
  `
  ALTER TABLE files ADD COLUMN sha256 TEXT;
  ALTER TABLE files ADD COLUMN doc_title TEXT;
  ALTER TABLE files ADD COLUMN doc_key TEXT;      -- e.g. bac|2024|simulare|matematica|mate-info|3
  ALTER TABLE files ADD COLUMN duplicate_of INTEGER REFERENCES files(id) ON DELETE SET NULL;
  ALTER TABLE files ADD COLUMN force_process INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX files_sha ON files(sha256);
  CREATE INDEX files_key ON files(doc_key);
  `,
  // v3: page of the source PDF a card came from, so the in-app viewer can open at it.
  `
  ALTER TABLE cards ADD COLUMN source_page INTEGER;
  `,
  // v4: sub-parts a), b), c)... of an exercise, each checked on its own.
  //   cards.parts: JSON [{label, statement, final_answer, revealed_at}]; '[]' = no sub-parts; NULL = not split yet.
  //   attempts.part: the sub-part label the attempt answers (NULL = the whole exercise).
  `
  ALTER TABLE cards ADD COLUMN parts TEXT;
  ALTER TABLE attempts ADD COLUMN part TEXT;
  `,
  // v5: answer keys (BAC "barem") attach to the exercise cards of the same test instead of making cards.
  //   files.role: NULL = exercises/material, 'answer_key' = solutions for another file.
  //   cards.official_solution / official_file_id: the answer key's solution for this card and where it came from.
  `
  ALTER TABLE files ADD COLUMN role TEXT;
  ALTER TABLE cards ADD COLUMN official_solution TEXT;
  ALTER TABLE cards ADD COLUMN official_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL;
  `,
  // v6: programming exercises (C++): language, starter code, runnable examples, input file, the student's code.
  `
  ALTER TABLE cards ADD COLUMN code_lang TEXT;
  ALTER TABLE cards ADD COLUMN starter_code TEXT;
  ALTER TABLE cards ADD COLUMN tests TEXT;
  ALTER TABLE cards ADD COLUMN input_file TEXT;
  ALTER TABLE cards ADD COLUMN user_code TEXT;
  `,
  // v7: subjects on the old palette move to the matching Apple system colour (purely cosmetic).
  `
  UPDATE subjects SET color = CASE lower(color)
    WHEN '#4f7cff' THEN '#0A84FF' WHEN '#e0663d' THEN '#FF9F0A' WHEN '#2fa36b' THEN '#30D158' WHEN '#b25bd6' THEN '#BF5AF2'
    WHEN '#d4a326' THEN '#FFD60A' WHEN '#2a9fb5' THEN '#64D2FF' WHEN '#d1497a' THEN '#FF375F' WHEN '#7a8a2e' THEN '#5E5CE6'
    WHEN '#8a5a3c' THEN '#AC8E68' WHEN '#5d6bd1' THEN '#FF453A' ELSE color END;
  `,
  // v8: a handwriting whiteboard per card (JSON: strokes with pressure, plus the view).
  `
  CREATE TABLE whiteboards (
    card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  `,
  // v9: mistake journal (every wrong attempt or whiteboard check, with the AI's reason and a short
  // error-pattern tag), weekly AI groupings of it, and the hint ladder's hints per card.
  `
  CREATE TABLE mistakes (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    attempt_id INTEGER REFERENCES attempts(id) ON DELETE CASCADE,
    source TEXT NOT NULL,                    -- 'attempt' | 'board'
    part TEXT,
    answer TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL,
    pattern TEXT NOT NULL,                   -- '' = not tagged yet
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX mistakes_card ON mistakes(card_id);
  CREATE INDEX mistakes_created ON mistakes(created_at);
  CREATE TABLE mistake_digests (
    week TEXT PRIMARY KEY,                   -- ISO week, e.g. 2026-W49
    groups TEXT NOT NULL,                    -- JSON [{pattern, count, explanation, advice, mistake_ids}]
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  ALTER TABLE cards ADD COLUMN hints TEXT NOT NULL DEFAULT '[]';
  -- Wrong attempts made before the journal existed join it untagged (the Mistakes page tags them).
  INSERT INTO mistakes (card_id, attempt_id, source, part, answer, reason, pattern, created_at)
    SELECT card_id, id, 'attempt', part, answer_latex, feedback, '', created_at FROM attempts WHERE verdict != 'correct';
  `,
  // v10: flashcards with SM-2 spaced review (one card can have several: the basic one from the card
  // itself, AI ones from material), the review log, and the exam planner's stored plan.
  `
  CREATE TABLE flashcards (
    id INTEGER PRIMARY KEY,
    card_id INTEGER REFERENCES cards(id) ON DELETE CASCADE,
    source TEXT NOT NULL,                    -- 'card' (built from the card) | 'ai' (generated Q/A) | 'manual'
    front TEXT NOT NULL,
    back TEXT NOT NULL,
    ease REAL NOT NULL DEFAULT 2.5,
    interval_days REAL NOT NULL DEFAULT 0,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    due_at TEXT,                             -- NULL = new, not seen yet
    last_reviewed_at TEXT,
    suspended INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX flashcards_card ON flashcards(card_id);
  CREATE INDEX flashcards_due ON flashcards(due_at);
  CREATE TABLE flashcard_reviews (
    id INTEGER PRIMARY KEY,
    flashcard_id INTEGER NOT NULL REFERENCES flashcards(id) ON DELETE CASCADE,
    grade INTEGER NOT NULL,                  -- 1 again, 3 hard, 4 good, 5 easy
    interval_days REAL NOT NULL,
    reviewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE plans (
    id INTEGER PRIMARY KEY,
    made_on TEXT NOT NULL,                   -- local day the plan was made
    days TEXT NOT NULL,                      -- JSON [{date, items: [{subject, topic, minutes, kind, why}]}]
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  `,
  // v11: mock tests, formula sheets, the phone-photo inbox's seen files, batch imports, lecture transcripts.
  `
  CREATE TABLE mock_tests (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    config TEXT NOT NULL,                    -- JSON {subjectIds, topics, count, minutes}
    questions TEXT NOT NULL,                 -- JSON [{card_id, answer, verdict, feedback, attempt_id}]
    session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'running',  -- running | grading | done
    started_at TEXT NOT NULL,
    finished_at TEXT,
    time_limit_sec INTEGER NOT NULL,
    duration_sec INTEGER,
    score REAL,
    max_score REAL,
    summary TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE formula_sheets (
    subject_id INTEGER PRIMARY KEY REFERENCES subjects(id) ON DELETE CASCADE,
    content TEXT NOT NULL,                   -- Markdown + LaTeX, editable
    card_ids TEXT NOT NULL DEFAULT '[]',     -- cards already pulled in
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE inbox_seen (
    path TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    mtime REAL NOT NULL,
    imported INTEGER NOT NULL DEFAULT 0,     -- 0 = was already there when the folder was set (skipped)
    seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE import_batches (
    id INTEGER PRIMARY KEY,
    folder TEXT NOT NULL,
    total INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  ALTER TABLE files ADD COLUMN batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL;
  ALTER TABLE files ADD COLUMN source TEXT;  -- NULL = added by hand; 'capture' | 'inbox' | 'batch' | 'lecture'
  `,
  // v12: the pseudocode of an Informatică exercise, cleaned up for the trace table, with the statement's example inputs.
  `
  CREATE TABLE card_traces (
    card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    inputs TEXT NOT NULL DEFAULT '[]',       -- JSON [{label, values}]
    edited INTEGER NOT NULL DEFAULT 0,       -- 1 = the student corrected the code by hand
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  `,
  // v13: past-papers library: the catalog read from the sites that host BAC papers, and what was taken from it.
  `
  CREATE TABLE library_papers (
    key TEXT PRIMARY KEY,                    -- bac|year|session|subject|profile|variant
    subject TEXT NOT NULL,
    year INTEGER NOT NULL,
    data TEXT NOT NULL                       -- JSON Paper (title, session, profile, variant, PDF links…)
  );
  CREATE TABLE library_imports (
    id INTEGER PRIMARY KEY,
    key TEXT NOT NULL,
    session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
    file_id INTEGER REFERENCES files(id) ON DELETE CASCADE,
    barem_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX library_imports_key ON library_imports(key);
  CREATE TABLE library_links (               -- pro-matematica lists links to papers it does not have (404): checked once
    url TEXT PRIMARY KEY,
    ok INTEGER NOT NULL,
    checked_at TEXT NOT NULL
  );
  `
]

/** The open connection, for the feature modules that keep their own queries. */
export const raw = (): Database.Database => db

export interface OpenResult {
  /** Result of SQLite's quick_check: 'ok' or a description of the damage. */
  health: string
  backupsDir: string
}

/**
 * Opens the database, checks it, backs it up, then migrates.
 * - quick_check on every start, so damage is reported instead of silently losing more data;
 * - a backup before any schema migration, and one per day (the newest 14 are kept), only of a healthy file.
 */
export async function openDb(dir: string): Promise<OpenResult> {
  const backupsDir = join(dir, 'backups')
  mkdirSync(backupsDir, { recursive: true })
  db = new Database(join(dir, 'study.db'))
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  let health = 'ok'
  try {
    const rows = db.pragma('quick_check') as { quick_check: string }[]
    health = rows.map((r) => r.quick_check).join('; ') || 'ok'
  } catch (e) {
    health = String((e as Error).message ?? e)
  }
  if (health !== 'ok') return { health, backupsDir } // never back up or migrate a damaged file

  const version = db.pragma('user_version', { simple: true }) as number
  const day = new Date().toISOString().slice(0, 10)
  if (version > 0 && version < MIGRATIONS.length) await db.backup(join(backupsDir, `study-${day}-before-v${MIGRATIONS.length}.db`))
  const daily = join(backupsDir, `study-${day}.db`)
  if (version > 0 && !existsSync(daily)) await db.backup(daily)
  for (const f of readdirSync(backupsDir).filter((f) => /^study-\d{4}-\d{2}-\d{2}.*\.db$/.test(f)).sort().reverse().slice(14)) {
    rmSync(join(backupsDir, f), { force: true })
  }

  for (let v = version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v])
      db.pragma(`user_version = ${v + 1}`)
    })()
  }
  return { health, backupsDir }
}

const now = (): string => new Date().toISOString()

// ---------- subjects ----------
export function listSubjects(): Subject[] {
  return db.prepare('SELECT * FROM subjects ORDER BY name').all() as Subject[]
}

export function getOrCreateSubject(name: string): Subject {
  const clean = name.trim().replace(/\s+/g, ' ')
  const existing = db.prepare('SELECT * FROM subjects WHERE name = ?').get(clean) as Subject | undefined
  if (existing) return existing
  const count = (db.prepare('SELECT COUNT(*) c FROM subjects').get() as { c: number }).c
  const info = db.prepare('INSERT INTO subjects (name, color) VALUES (?, ?)').run(clean, PALETTE[count % PALETTE.length])
  return db.prepare('SELECT * FROM subjects WHERE id = ?').get(info.lastInsertRowid) as Subject
}

// ---------- sessions ----------
const SESSION_SELECT = `
  SELECT s.*, sub.name AS subject_name, sub.color AS subject_color,
    (SELECT COUNT(*) FROM cards c WHERE c.session_id = s.id) AS card_count,
    (SELECT COUNT(*) FROM files f WHERE f.session_id = s.id) AS file_count
  FROM sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id`

export function getSession(id: number): Session | null {
  return (db.prepare(`${SESSION_SELECT} WHERE s.id = ?`).get(id) as Session) ?? null
}

export function getActiveSession(): Session | null {
  return (db.prepare(`${SESSION_SELECT} WHERE s.running_since IS NOT NULL ORDER BY s.running_since DESC LIMIT 1`).get() as Session) ?? null
}

export function listSessions(search: string): Session[] {
  const q = `%${search.trim()}%`
  return db.prepare(`${SESSION_SELECT}
    WHERE ? = '%%' OR s.topic LIKE ? OR s.notes LIKE ? OR sub.name LIKE ?
      OR EXISTS (SELECT 1 FROM cards c WHERE c.session_id = s.id AND (c.title LIKE ? OR c.topic LIKE ? OR c.problem_latex LIKE ? OR c.summary LIKE ?))
      OR EXISTS (SELECT 1 FROM files f WHERE f.session_id = s.id AND (f.doc_title LIKE ? OR f.original_name LIKE ?))
    ORDER BY s.started_at DESC LIMIT 500`).all(q, q, q, q, q, q, q, q, q, q) as Session[]
}

function stopAllRunning(except?: number): void {
  const running = db.prepare('SELECT id FROM sessions WHERE running_since IS NOT NULL AND id != ?').all(except ?? -1) as { id: number }[]
  for (const r of running) stopSession(r.id)
}

export function createSession(subjectId: number | null, topic: string, start: boolean, subjectAuto = false): Session {
  const t = now()
  if (start) stopAllRunning()
  const info = db.prepare(`INSERT INTO sessions (subject_id, subject_auto, topic, started_at, running_since) VALUES (?, ?, ?, ?, ?)`)
    .run(subjectId, subjectAuto ? 1 : 0, topic, t, start ? t : null)
  return getSession(Number(info.lastInsertRowid))!
}

export function updateSession(id: number, patch: Record<string, unknown>): Session {
  const allowed = ['subject_id', 'topic', 'notes', 'duration_sec', 'started_at', 'subject_auto']
  const keys = Object.keys(patch).filter((k) => allowed.includes(k))
  if (keys.length) {
    // A hand-edited subject is no longer "AI picked".
    if (keys.includes('subject_id') && !keys.includes('subject_auto')) { keys.push('subject_auto'); patch.subject_auto = 0 }
    if (keys.includes('duration_sec')) {
      // Editing the duration of a running session re-bases the running segment.
      const s = getSession(id)
      if (s?.running_since) { keys.push('running_since'); patch.running_since = now() }
      patch.duration_sec = Math.max(0, Math.round(Number(patch.duration_sec) || 0))
    }
    db.prepare(`UPDATE sessions SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...patch, id })
  }
  return getSession(id)!
}

export function startSession(id: number): Session {
  stopAllRunning(id)
  db.prepare('UPDATE sessions SET running_since = ?, ended_at = NULL WHERE id = ? AND running_since IS NULL').run(now(), id)
  return getSession(id)!
}

export function stopSession(id: number): Session {
  const s = getSession(id)
  if (s?.running_since) {
    const add = Math.max(0, Math.round((Date.now() - Date.parse(s.running_since)) / 1000))
    db.prepare('UPDATE sessions SET duration_sec = duration_sec + ?, running_since = NULL, ended_at = ? WHERE id = ?').run(add, now(), id)
  }
  return getSession(id)!
}

export function deleteSession(id: number): void {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
}

// ---------- files ----------
export function insertFile(sessionId: number, originalName: string, storedPath: string, mime: string, sha256: string): StudyFile {
  const info = db.prepare('INSERT INTO files (session_id, original_name, stored_path, mime, sha256) VALUES (?, ?, ?, ?, ?)').run(sessionId, originalName, storedPath, mime, sha256)
  return getFile(Number(info.lastInsertRowid))!
}
export function getFile(id: number): StudyFile | null {
  return (db.prepare('SELECT * FROM files WHERE id = ?').get(id) as StudyFile) ?? null
}
/**
 * An earlier, processed file that is the same document:
 * - 'sha256': byte-identical file, anywhere (an accidental double drop counts too);
 * - 'doc_key': same detected test (e.g. same BAC year/session/variant) in an EARLIER session.
 *   Several screenshots of one test within the same session are parts of it, not repeats.
 */
export function findEarlierCopy(file: StudyFile, by: 'sha256' | 'doc_key'): StudyFile | null {
  if (by === 'sha256') {
    if (!file.sha256) return null
    return (db.prepare(`SELECT * FROM files WHERE sha256 = ? AND id < ? AND status = 'done' ORDER BY id LIMIT 1`).get(file.sha256, file.id) as StudyFile) ?? null
  }
  if (!file.doc_key) return null
  return (db.prepare(`SELECT * FROM files WHERE doc_key = ? AND id < ? AND session_id != ? AND status = 'done' AND role IS NULL ORDER BY id LIMIT 1`)
    .get(file.doc_key, file.id, file.session_id) as StudyFile) ?? null
}
export function setFileIdentity(id: number, title: string | null, key: string | null): void {
  db.prepare('UPDATE files SET doc_title = ?, doc_key = ? WHERE id = ?').run(title, key, id)
}
export function markDuplicate(id: number, of: number): void {
  db.prepare("UPDATE files SET status = 'duplicate', duplicate_of = ?, error = NULL WHERE id = ?").run(of, id)
}
export function setFileRole(id: number, role: 'answer_key' | null): void {
  db.prepare('UPDATE files SET role = ? WHERE id = ?').run(role, id)
}
/** Processed exercise files of the same test as an answer key (same detected document key). */
export function exerciseFilesFor(answerKey: StudyFile): StudyFile[] {
  if (!answerKey.doc_key) return []
  return db.prepare(`SELECT * FROM files WHERE doc_key = ? AND id != ? AND role IS NULL AND status = 'done' ORDER BY id`).all(answerKey.doc_key, answerKey.id) as StudyFile[]
}
/** Answer keys of the same test that have not been attached to anything yet. */
export function waitingAnswerKeysFor(exercises: StudyFile): StudyFile[] {
  if (!exercises.doc_key) return []
  return db.prepare(`SELECT * FROM files f WHERE f.doc_key = ? AND f.role = 'answer_key' AND f.status = 'done'
    AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.official_file_id = f.id)`).all(exercises.doc_key) as StudyFile[]
}
/** Files made before answer keys existed whose title says they are a barem. */
export function legacyAnswerKeyIds(): number[] {
  return (db.prepare(`SELECT id FROM files WHERE role IS NULL AND status = 'done' AND doc_key IS NOT NULL
    AND (doc_title LIKE '%barem%' OR original_name LIKE '%barem%')`).all() as { id: number }[]).map((r) => r.id)
}
export function setOfficialSolution(cardId: number, fileId: number, solution: string, finalAnswer: string | null, parts: CardPart[] | null): void {
  db.prepare(`UPDATE cards SET official_solution = ?, official_file_id = ?, final_answer = COALESCE(NULLIF(?, ''), final_answer),
    parts = COALESCE(?, parts) WHERE id = ?`).run(solution, fileId, finalAnswer ?? '', parts ? JSON.stringify(parts) : null, cardId)
}
/**
 * Moves the student's work (attempts, tutor chat, reveals) from one card to another, then deletes the
 * source card. Used when cards that were made from a barem are replaced by the subject's cards.
 */
export function mergeCardInto(fromId: number, toId: number): void {
  db.transaction(() => {
    db.prepare('UPDATE attempts SET card_id = ? WHERE card_id = ?').run(toId, fromId)
    db.prepare('UPDATE chat_messages SET card_id = ? WHERE card_id = ?').run(toId, fromId)
    db.prepare('UPDATE OR IGNORE whiteboards SET card_id = ? WHERE card_id = ?').run(toId, fromId)
    const from = db.prepare('SELECT answer_revealed_at, steps_revealed_at FROM cards WHERE id = ?').get(fromId) as { answer_revealed_at: string | null; steps_revealed_at: string | null }
    db.prepare(`UPDATE cards SET
      answer_revealed_at = CASE WHEN answer_revealed_at IS NULL OR ? < answer_revealed_at THEN COALESCE(?, answer_revealed_at) ELSE answer_revealed_at END,
      steps_revealed_at = CASE WHEN steps_revealed_at IS NULL OR ? < steps_revealed_at THEN COALESCE(?, steps_revealed_at) ELSE steps_revealed_at END
      WHERE id = ?`).run(from.answer_revealed_at, from.answer_revealed_at, from.steps_revealed_at, from.steps_revealed_at, toId)
    db.prepare('DELETE FROM cards WHERE id = ?').run(fromId)
  })()
}
export function listFileCards(fileId: number): Card[] {
  return (db.prepare(`${CARD_SELECT} WHERE c.file_id = ? ORDER BY c.order_index`).all(fileId) as CardRow[]).map(parseCard)
}
export function getWhiteboard(cardId: number): string | null {
  const r = db.prepare('SELECT data FROM whiteboards WHERE card_id = ?').get(cardId) as { data: string } | undefined
  return r?.data ?? null
}
export function saveWhiteboard(cardId: number, data: string): void {
  db.prepare(`INSERT INTO whiteboards (card_id, data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(card_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`).run(cardId, data, now())
}
export function listUnfinishedFileIds(): number[] {
  return (db.prepare("SELECT id FROM files WHERE status = 'processing' ORDER BY id").all() as { id: number }[]).map((r) => r.id)
}
export function setForceProcess(id: number): void {
  db.prepare("UPDATE files SET force_process = 1, duplicate_of = NULL, status = 'processing', error = NULL WHERE id = ?").run(id)
}
export function deleteFile(id: number): StudyFile | null {
  const f = getFile(id)
  db.transaction(() => {
    db.prepare('DELETE FROM cards WHERE file_id = ?').run(id)
    db.prepare('DELETE FROM files WHERE id = ?').run(id)
  })()
  return f
}
/** Practice tests and documents studied so far: one row per detected document, first time it was done. */
export function listDoneDocuments(): DoneDocument[] {
  return db.prepare(`
    SELECT f.id AS file_id, f.session_id, f.doc_title, f.doc_key, f.created_at, sub.name AS subject_name,
      (SELECT COUNT(*) FROM cards c WHERE c.file_id = f.id AND c.kind = 'exercise') AS exercises,
      (SELECT COUNT(*) FROM cards c WHERE c.file_id = f.id AND EXISTS
        (SELECT 1 FROM attempts a WHERE a.card_id = c.id AND a.verdict = 'correct')) AS solved
    FROM files f
    JOIN sessions s ON s.id = f.session_id
    LEFT JOIN subjects sub ON sub.id = s.subject_id
    WHERE f.status = 'done' AND f.doc_key IS NOT NULL AND f.role IS NULL
      AND f.id = (SELECT MIN(f2.id) FROM files f2 WHERE f2.status = 'done' AND f2.role IS NULL AND f2.doc_key = f.doc_key)
    ORDER BY f.id DESC`).all() as DoneDocument[]
}
export function listFiles(sessionId: number): StudyFile[] {
  const files = db.prepare(`SELECT f.*, (SELECT COUNT(*) FROM cards c WHERE c.official_file_id = f.id) AS attached_cards
    FROM files f WHERE f.session_id = ? ORDER BY f.id`).all(sessionId) as StudyFile[]
  const earlier = db.prepare('SELECT session_id, created_at, doc_title, original_name FROM files WHERE id = ?')
  return files.map((f) => ({ ...f, duplicate_info: f.duplicate_of ? (earlier.get(f.duplicate_of) as StudyFile['duplicate_info']) ?? null : null }))
}
export function setFileStatus(id: number, status: string, error: string | null, contentType?: string | null, raw?: string): void {
  db.prepare('UPDATE files SET status = ?, error = ?, content_type = COALESCE(?, content_type), raw_ai_json = COALESCE(?, raw_ai_json) WHERE id = ?')
    .run(status, error, contentType ?? null, raw ?? null, id)
}

// ---------- cards ----------
const CARD_SELECT = `
  SELECT c.*, sub.name AS subject_name,
    (SELECT COUNT(*) FROM attempts a WHERE a.card_id = c.id) AS attempt_count,
    (SELECT COUNT(*) FROM attempts a WHERE a.card_id = c.id AND a.verdict = 'correct') AS correct_count,
    (SELECT COUNT(DISTINCT a.part) FROM attempts a WHERE a.card_id = c.id AND a.verdict = 'correct' AND a.part IS NOT NULL) AS correct_parts
  FROM cards c LEFT JOIN subjects sub ON sub.id = c.subject_id`

export interface NewCard {
  kind: 'exercise' | 'material'
  title: string
  topic: string
  problem_latex: string
  final_answer: string
  steps: string
  summary: string
  explanation: string
  source_page: number | null
  parts: CardPart[] | null
  code_lang: 'cpp' | null
  starter_code: string | null
  tests: TestCase[] | null
  input_file: string | null
}

export function insertCards(sessionId: number, fileId: number, subjectId: number | null, cards: NewCard[]): void {
  const base = (db.prepare('SELECT COALESCE(MAX(order_index), -1) + 1 AS n FROM cards WHERE session_id = ?').get(sessionId) as { n: number }).n
  const stmt = db.prepare(`INSERT INTO cards (session_id, file_id, subject_id, kind, title, topic, problem_latex, final_answer, steps, summary, explanation, order_index, source_page, parts,
      code_lang, starter_code, tests, input_file)
    VALUES (@session_id, @file_id, @subject_id, @kind, @title, @topic, @problem_latex, @final_answer, @steps, @summary, @explanation, @order_index, @source_page, @parts,
      @code_lang, @starter_code, @tests, @input_file)`)
  db.transaction(() => {
    db.prepare('DELETE FROM cards WHERE file_id = ?').run(fileId) // re-processing replaces
    cards.forEach((c, i) => stmt.run({ ...c, parts: c.parts ? JSON.stringify(c.parts) : null, tests: c.tests ? JSON.stringify(c.tests) : null, session_id: sessionId, file_id: fileId, subject_id: subjectId, order_index: base + i }))
  })()
}

type CardRow = Omit<Card, 'parts' | 'tests' | 'hints'> & { parts: string | null; tests: string | null; hints: string | null }
export const parseCard = (r: CardRow): Card => ({
  ...r,
  parts: r.parts ? (JSON.parse(r.parts) as CardPart[]) : null,
  tests: r.tests ? (JSON.parse(r.tests) as TestCase[]) : null,
  hints: r.hints ? (JSON.parse(r.hints) as string[]) : []
})
export function setCardHints(id: number, hints: string[]): void {
  db.prepare('UPDATE cards SET hints = ? WHERE id = ?').run(JSON.stringify(hints), id)
}
export function saveUserCode(id: number, code: string): void {
  db.prepare('UPDATE cards SET user_code = ? WHERE id = ?').run(code, id)
}

export function listCards(sessionId: number): Card[] {
  return (db.prepare(`${CARD_SELECT} WHERE c.session_id = ? ORDER BY c.order_index`).all(sessionId) as CardRow[]).map(parseCard)
}
export function getCard(id: number): Card | null {
  const r = db.prepare(`${CARD_SELECT} WHERE c.id = ?`).get(id) as CardRow | undefined
  return r ? parseCard(r) : null
}
export function setCardParts(id: number, parts: CardPart[]): void {
  db.prepare('UPDATE cards SET parts = ? WHERE id = ?').run(JSON.stringify(parts), id)
}
/** Reveals one sub-part's answer; it counts as a reveal for weak topics like the whole-card reveal. */
export function revealPart(id: number, label: string): Card {
  const card = getCard(id)
  if (card?.parts) {
    const parts = card.parts.map((p) => (p.label === label && !p.revealed_at ? { ...p, revealed_at: now() } : p))
    setCardParts(id, parts)
  }
  return getCard(id)!
}
export function markRevealed(id: number, what: 'answer' | 'steps'): Card {
  const col = what === 'answer' ? 'answer_revealed_at' : 'steps_revealed_at'
  db.prepare(`UPDATE cards SET ${col} = COALESCE(${col}, ?) WHERE id = ?`).run(now(), id)
  return getCard(id)!
}
export function deleteCard(id: number): void {
  db.prepare('DELETE FROM cards WHERE id = ?').run(id)
}
/** Moves the session's cards that followed the old session subject (or had none) to the new one. */
export function setCardsSubject(sessionId: number, subjectId: number, oldSubjectId: number | null): void {
  db.prepare('UPDATE cards SET subject_id = ? WHERE session_id = ? AND (subject_id IS NULL OR subject_id IS ?)').run(subjectId, sessionId, oldSubjectId)
}

// ---------- attempts ----------
export function listAttempts(cardId: number): Attempt[] {
  return db.prepare('SELECT * FROM attempts WHERE card_id = ? ORDER BY id').all(cardId) as Attempt[]
}
export function insertAttempt(cardId: number, answer: string, verdict: Verdict, feedback: string, part: string | null = null): Attempt {
  const info = db.prepare('INSERT INTO attempts (card_id, answer_latex, verdict, feedback, part) VALUES (?, ?, ?, ?, ?)').run(cardId, answer, verdict, feedback, part)
  return db.prepare('SELECT * FROM attempts WHERE id = ?').get(info.lastInsertRowid) as Attempt
}

// ---------- chat ----------
export function listChat(cardId: number): ChatMessage[] {
  const rows = db.prepare('SELECT * FROM chat_messages WHERE card_id = ? ORDER BY id').all(cardId) as (Omit<ChatMessage, 'images'> & { images: string })[]
  return rows.map((r) => ({ ...r, images: JSON.parse(r.images || '[]') }))
}
export function insertChat(cardId: number, role: ChatMessage['role'], content: string, images: string[] = []): void {
  db.prepare('INSERT INTO chat_messages (card_id, role, content, images) VALUES (?, ?, ?, ?)').run(cardId, role, content, JSON.stringify(images))
}
export function getTutorSessionId(cardId: number): string | null {
  const r = db.prepare('SELECT tutor_session_id FROM card_ai_state WHERE card_id = ?').get(cardId) as { tutor_session_id: string } | undefined
  return r?.tutor_session_id ?? null
}
export function setTutorSessionId(cardId: number, sid: string | null): void {
  db.prepare('INSERT INTO card_ai_state (card_id, tutor_session_id) VALUES (?, ?) ON CONFLICT(card_id) DO UPDATE SET tutor_session_id = excluded.tutor_session_id').run(cardId, sid)
}

// ---------- settings ----------
export function getSettings(): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}
export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

// ---------- stats ----------
function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

export function getStats(): Stats {
  const rows = db.prepare(`SELECT s.started_at, s.duration_sec, s.running_since, sub.name AS subject, sub.color AS color
    FROM sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id`).all() as
    { started_at: string; duration_sec: number; running_since: string | null; subject: string | null; color: string | null }[]

  const week = new Map<string, SubjectTime>()
  const month = new Map<string, SubjectTime>()
  const days = new Map<string, number>()
  let totalMinutes = 0
  for (const r of rows) {
    let sec = r.duration_sec
    if (r.running_since) sec += Math.max(0, (Date.now() - Date.parse(r.running_since)) / 1000)
    const min = sec / 60
    if (min <= 0) continue
    totalMinutes += min
    const d = new Date(r.started_at)
    const subject = r.subject ?? 'Unassigned'
    const color = r.color ?? '#888888'
    for (const [map, period] of [[week, isoWeek(d)], [month, localDay(d).slice(0, 7)]] as const) {
      const k = `${period}|${subject}`
      const e = map.get(k) ?? { period, subject, color, minutes: 0 }
      e.minutes += min
      map.set(k, e)
    }
    days.set(localDay(d), (days.get(localDay(d)) ?? 0) + min)
  }

  // Streaks: consecutive local days with any study time. Today counts if studied; otherwise the streak may end yesterday.
  const dayList: DayMinutes[] = [...days.entries()].map(([day, minutes]) => ({ day, minutes: Math.round(minutes) })).sort((a, b) => a.day.localeCompare(b.day))
  const studied = new Set(dayList.filter((d) => d.minutes > 0).map((d) => d.day))
  let currentStreak = 0
  const cursor = new Date()
  if (!studied.has(localDay(cursor))) cursor.setDate(cursor.getDate() - 1)
  while (studied.has(localDay(cursor))) { currentStreak++; cursor.setDate(cursor.getDate() - 1) }
  let longestStreak = 0
  let run = 0
  let prev: Date | null = null
  for (const d of [...studied].sort()) {
    const cur = new Date(d + 'T12:00:00')
    run = prev && Math.round((cur.getTime() - prev.getTime()) / 86400000) === 1 ? run + 1 : 1
    longestStreak = Math.max(longestStreak, run)
    prev = cur
  }

  const weakTopics = db.prepare(`
    WITH per_card AS (
      SELECT c.id, c.subject_id, COALESCE(NULLIF(TRIM(c.topic), ''), '(no topic)') AS topic,
        c.answer_revealed_at IS NOT NULL OR c.steps_revealed_at IS NOT NULL OR c.parts LIKE '%"revealed_at":"%' AS revealed,
        (SELECT COUNT(*) FROM attempts a WHERE a.card_id = c.id AND a.verdict = 'correct') AS correct,
        (SELECT COUNT(*) FROM attempts a WHERE a.card_id = c.id AND a.verdict != 'correct') AS wrong,
        json_array_length(COALESCE(c.hints, '[]')) AS hints
      FROM cards c WHERE c.kind = 'exercise'
    )
    SELECT sub.name AS subject, p.topic, COUNT(*) AS cards,
      SUM(CASE WHEN p.revealed AND p.correct = 0 THEN 1 ELSE 0 END) AS revealed_without_correct,
      SUM(p.wrong) AS wrong_attempts,
      SUM(p.hints) AS hints_used
    FROM per_card p LEFT JOIN subjects sub ON sub.id = p.subject_id
    GROUP BY p.subject_id, p.topic
    HAVING revealed_without_correct + wrong_attempts + hints_used > 0
    ORDER BY revealed_without_correct + wrong_attempts + hints_used * 0.5 DESC, cards DESC
    LIMIT 15`).all() as Omit<WeakTopic, 'score'>[]

  const byPeriod = (m: Map<string, SubjectTime>): SubjectTime[] =>
    [...m.values()].map((e) => ({ ...e, minutes: Math.round(e.minutes) })).sort((a, b) => a.period.localeCompare(b.period))

  return {
    byWeek: byPeriod(week),
    byMonth: byPeriod(month),
    days: dayList,
    currentStreak,
    longestStreak,
    totalMinutes: Math.round(totalMinutes),
    // A hint counts half a mistake: needing help is a softer signal than a wrong answer.
    weakTopics: weakTopics.map((w) => ({ ...w, score: w.revealed_without_correct + w.wrong_attempts + w.hints_used * 0.5 }))
  }
}
