// Typed wrappers over the generic IPC bridge (window.api.call) for the feature modules.
import type { Card, CardTrace, LibraryState, Exam, Flashcard, FormulaSheet, ImportBatch, InboxStatus, Mistake, MistakeDigest, MockTest, ReviewQueue, StudyPlan, TopicMastery, TraceInput } from '@shared/types'

const c = <T>(channel: string, ...args: unknown[]): Promise<T> => window.api.call<T>(channel, ...args)

export const api = {
  mistakes: {
    list: (f: { pattern?: string; subjectId?: number | null } = {}) => c<Mistake[]>('mistakes:list', f),
    patterns: () => c<{ pattern: string; count: number }[]>('mistakes:patterns'),
    digests: () => c<MistakeDigest[]>('mistakes:digests'),
    buildDigest: () => c<MistakeDigest | null>('mistakes:buildDigest'),
    tagUntagged: () => c<number>('mistakes:tagUntagged')
  },
  nextHint: (cardId: number, part: string | null = null) => c<Card>('nextHint', cardId, part),
  review: {
    queue: () => c<ReviewQueue>('review:queue'),
    grade: (id: number, g: 1 | 3 | 4 | 5) => c<ReviewQueue>('review:grade', id, g),
    dueCount: () => c<number>('review:dueCount'),
    addCard: (cardId: number) => c<boolean>('review:addCard', cardId),
    makeAi: (cardId: number) => c<number>('review:makeAi', cardId),
    forCard: (cardId: number) => c<Flashcard[]>('review:forCard', cardId),
    suspend: (id: number) => c<void>('review:suspend', id),
    remove: (id: number) => c<void>('review:delete', id)
  },
  generateSimilar: (cardId: number, extra = '') => c<Card>('generateSimilar', cardId, extra),
  mastery: () => c<TopicMastery[]>('mastery:topics'),
  exams: {
    list: () => c<Exam[]>('exams:list'),
    save: (e: { id?: number; subject_id: number | null; title: string; exam_date: string; notes?: string }) => c<void>('exams:save', e),
    remove: (id: number) => c<void>('exams:delete', id)
  },
  plan: {
    latest: () => c<StudyPlan | null>('plan:latest'),
    make: (note = '') => c<StudyPlan>('plan:make', note)
  },
  pickFolder: (title?: string) => c<string | null>('pickFolder', title),
  openFolder: (path: string) => c<void>('openFolder', path),
  obsidianExport: () => c<{ folder: string; written: number; unchanged: number; removed: number }>('obsidian:export'),
  mock: {
    topics: () => c<{ subject_id: number | null; subject: string | null; topic: string; cards: number }[]>('mock:topics'),
    start: (cfg: MockTest['config']) => c<MockTest>('mock:start', cfg),
    get: (id: number) => c<MockTest | null>('mock:get', id),
    running: () => c<MockTest | null>('mock:running'),
    list: () => c<MockTest[]>('mock:list'),
    save: (id: number, index: number, answer: string) => c<void>('mock:save', id, index, answer),
    submit: (id: number) => c<MockTest>('mock:submit', id),
    remove: (id: number) => c<void>('mock:delete', id)
  },
  formulas: {
    get: (subjectId: number) => c<FormulaSheet>('formulas:get', subjectId),
    save: (subjectId: number, content: string) => c<void>('formulas:save', subjectId, content),
    update: (subjectId: number) => c<FormulaSheet>('formulas:update', subjectId)
  },
  saveText: (defaultName: string, content: string) => c<string | null>('saveText', defaultName, content),
  printPdf: (defaultName: string) => c<string | null>('printPdf', defaultName),
  inbox: {
    status: () => c<InboxStatus>('inbox:status'),
    set: (folder: string) => c<InboxStatus>('inbox:set', folder),
    importSkipped: () => c<number>('inbox:importSkipped')
  },
  batch: {
    import: (folder: string) => c<ImportBatch>('batch:import', folder),
    list: () => c<ImportBatch[]>('batch:list')
  },
  lecture: (name: string, transcript: string) => c<{ sessionId: number; fileId: number }>('lecture:add', name, transcript),
  trace: {
    card: (cardId: number, redo = false) => c<CardTrace>('trace:card', cardId, redo),
    save: (cardId: number, code: string) => c<void>('trace:save', cardId, code),
    cleanUp: (text: string) => c<{ code: string; inputs: TraceInput[] }>('trace:cleanUp', text)
  },
  library: {
    state: () => c<LibraryState>('library:state'),
    refresh: () => c<{ pages: number; failed: number; papers: number }>('library:refresh'),
    import: (key: string, force = false) => c<{ sessionId: number }>('library:import', key, force)
  },
  capture: {
    image: () => c<string | null>('capture:image'),
    done: (rect: { x: number; y: number; width: number; height: number } | null) => c<void>('capture:done', rect),
    status: () => c<{ hotkey: string; ok: boolean; error: string }>('capture:status'),
    start: () => c<void>('capture:start')
  }
}

/** Opens a card's sheet from any page (App listens for this). `messageId` scrolls the chat to a message. */
export function openCard(cardId: number, messageId?: number): void {
  window.dispatchEvent(new CustomEvent('open-card', { detail: { cardId, messageId } }))
}

/** Human date: "today 14:05", "yesterday", "3 Dec". */
export function fmtWhen(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const y = new Date(today)
  y.setDate(y.getDate() - 1)
  const same = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()
  if (same(d, today)) return `today ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  if (same(d, y)) return 'yesterday'
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) })
}
