import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync, statSync, writeFileSync } from 'node:fs'
import * as db from './db'
import * as svc from './service'
import { getAiStatus, probeAi, setAiConfig } from './ai'
import { compilerStatus, initRunner, runCode, runTests, setCompilerPath } from './runner'
import type { AiConfig } from './ai'
import * as capture from './capture'
import * as mistakes from './mistakes'
import * as review from './review'
import * as generate from './generate'
import * as planner from './planner'
import * as obsidian from './obsidian'
import { topicMastery } from './mastery'
import * as mock from './mock'
import * as formulas from './formulas'
import * as inbox from './inbox'
import * as trace from './trace'
import * as library from './library'

// Files the renderer may display (uploads, tutor diagrams) are served from the app data folder only.
protocol.registerSchemesAsPrivileged([{ scheme: 'study-file', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

// One data folder for dev and the packaged .exe (whose product name "Study" would otherwise give %APPDATA%\Study).
app.setPath('userData', process.env.STUDY_DATA_DIR || join(app.getPath('appData'), 'study-app')) // STUDY_DATA_DIR: test on a copy

let win: BrowserWindow | null = null
const FILE_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml'
}
const dataDir = (): string => app.getPath('userData')

function broadcast(channel: string, payload?: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, payload)
}

let changeTimer: NodeJS.Timeout | null = null
function notifyChange(): void {
  if (changeTimer) return
  changeTimer = setTimeout(() => {
    changeTimer = null
    broadcast('data-changed')
  }, 50)
}

function applyAiSettings(): void {
  const s = db.getSettings()
  setAiConfig({ engine: (s.engine as AiConfig['engine']) || 'auto', model: s.model ?? '', tutorModel: s.tutorModel ?? '' })
}

/**
 * The window is real glass: Windows 11 acrylic (the desktop shows through, blurred, like macOS vibrancy),
 * with the title bar hidden and the native caption buttons drawn over the app's own top strip.
 * Settings > Appearance can turn the glass off (solid background), live.
 */
const SOLID_BG = '#101115'
const glassOn = (): boolean => (db.getSettings().glass ?? 'on') !== 'off'

function applyGlass(w: BrowserWindow, on: boolean): void {
  if (process.platform !== 'win32') return
  try {
    w.setBackgroundMaterial(on ? 'acrylic' : 'none')
    w.setBackgroundColor(on ? '#00000000' : SOLID_BG)
  } catch {
    /* older Windows: stays solid */
  }
}

function createWindow(): void {
  const glass = glassOn() && process.platform === 'win32'
  const icon = join(__dirname, '../../build/icon.png')
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: 'Study',
    backgroundColor: glass ? '#00000000' : SOLID_BG,
    backgroundMaterial: glass ? 'acrylic' : 'none',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#F2F2F7', height: 40 },
    ...(existsSync(icon) ? { icon } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      plugins: true // Chromium's built-in PDF viewer, used by the in-app file viewer
    }
  })
  // Keep in-app navigation inside the app; open external links in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://localhost') && !url.startsWith('file:')) e.preventDefault()
  })
  loadRenderer(win, '')
  // With the tray on, closing the window hides it: the capture hotkey and reminders keep working.
  win.on('close', (e) => {
    if (!quitting && closeToTray()) {
      e.preventDefault()
      win?.hide()
    }
  })
  win.on('closed', () => { win = null })
}

let quitting = false
const closeToTray = (): boolean => (db.getSettings().closeToTray ?? 'on') !== 'off'

/** Loads the renderer; `hash` picks a route (e.g. "capture" for the screen-capture overlay). */
function loadRenderer(w: BrowserWindow, hash: string): void {
  if (process.env.ELECTRON_RENDERER_URL) w.loadURL(process.env.ELECTRON_RENDERER_URL + (hash ? `#${hash}` : ''))
  else w.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

function makeWindow(hash: string, opts: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const w = new BrowserWindow({
    ...opts,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true, nodeIntegration: false }
  })
  loadRenderer(w, hash)
  return w
}

function showMain(): void {
  if (!win) { createWindow(); return }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

type Handler = (...args: never[]) => unknown
function handle(channel: string, fn: Handler): void {
  ipcMain.handle(channel, async (_e, ...args) => (fn as (...a: unknown[]) => unknown)(...args))
}

// One app instance per data folder: a second launch focuses the first window instead of opening the same
// database again. (The lock lives in the userData folder, so a test copy via STUDY_DATA_DIR gets its own.)
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showMain())
  app.on('before-quit', () => { quitting = true })
}

app.whenReady().then(async () => {
  const opened = await db.openDb(dataDir())
  if (opened.health !== 'ok') {
    // Stop before changing anything: a damaged file must not be written to (or backed up over good backups).
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      title: 'Study',
      message: 'The study database is damaged',
      detail: `SQLite reported: ${opened.health}

The app stopped before changing anything. Automatic backups are in:
${opened.backupsDir}

To restore: close the app, rename study.db to study-damaged.db, copy the newest backup next to it and rename that copy to study.db, then start the app again.`,
      buttons: ['Open the backups folder', 'Quit'],
      defaultId: 0
    })
    if (choice === 0) await shell.openPath(opened.backupsDir)
    app.quit()
    return
  }
  applyAiSettings()
  svc.initService(dataDir(), notifyChange, (e) => broadcast('chat-stream', e))
  initRunner(dataDir(), db.getSettings().gpp ?? '')
  inbox.initInbox(notifyChange)

  protocol.handle('study-file', (req) => {
    const url = new URL(req.url)
    const p = resolve(decodeURIComponent(url.searchParams.get('p') ?? ''))
    const root = resolve(dataDir())
    if (!p.toLowerCase().startsWith(root.toLowerCase() + sep)) return new Response('Forbidden', { status: 403 })
    // Explicit content type so the built-in PDF viewer opens PDFs inline.
    const type = FILE_TYPES[extname(p).toLowerCase()]
    return net.fetch(pathToFileURL(p).toString()).then((r) =>
      type ? new Response(r.body, { status: r.status, headers: { 'content-type': type } }) : r)
  })

  // subjects
  handle('listSubjects', () => db.listSubjects())
  handle('createSubject', (name: string) => db.getOrCreateSubject(name))
  // sessions
  handle('getActiveSession', () => db.getActiveSession())
  handle('getSession', (id: number) => db.getSession(id))
  handle('listSessions', (search: string) => db.listSessions(search ?? ''))
  handle('createSession', (i: { subjectId: number | null; topic: string; start: boolean }) => {
    const s = db.createSession(i.subjectId, i.topic, i.start)
    notifyChange()
    return s
  })
  handle('updateSession', (id: number, patch: Record<string, unknown>) => {
    const old = db.getSession(id)?.subject_id ?? null
    const s = db.updateSession(id, patch)
    if ('subject_id' in patch && patch.subject_id) db.setCardsSubject(id, Number(patch.subject_id), old)
    notifyChange()
    return s
  })
  handle('startSession', (id: number) => { const s = db.startSession(id); notifyChange(); return s })
  handle('stopSession', (id: number) => {
    const s = db.stopSession(id)
    notifyChange()
    // Optional: refresh the Obsidian notes after each session (Settings; off by default).
    const set = db.getSettings()
    if (set.obsidianAuto === 'on' && set.obsidianVault) setTimeout(() => { try { obsidian.exportVault() } catch { /* shown on manual export */ } }, 500)
    return s
  })
  handle('deleteSession', (id: number) => { db.deleteSession(id); notifyChange() })
  // files
  handle('pickFiles', async () => {
    const r = await dialog.showOpenDialog(win!, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PDFs and images', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp'] }]
    })
    return r.canceled ? [] : r.filePaths
  })
  handle('addFile', (input: Parameters<typeof svc.addFile>[0]) => svc.addFile(input))
  handle('listFiles', (sessionId: number) => db.listFiles(sessionId))
  handle('retryFile', (id: number) => svc.retryFile(id))
  handle('processAnyway', (id: number) => svc.processAnyway(id))
  handle('removeFile', (id: number) => svc.removeFile(id))
  handle('listDoneDocuments', () => db.listDoneDocuments())
  handle('openPath', async (p: string) => {
    if (resolve(p).toLowerCase().startsWith(resolve(dataDir()).toLowerCase() + sep)) await shell.openPath(p)
  })
  // cards
  handle('listCards', (sessionId: number) => db.listCards(sessionId))
  handle('getCard', (id: number) => db.getCard(id))
  handle('markRevealed', (id: number, what: 'answer' | 'steps') => { const c = db.markRevealed(id, what); notifyChange(); return c })
  handle('deleteCard', (id: number) => { db.deleteCard(id); notifyChange() })
  // attempts + chat
  handle('listAttempts', (cardId: number) => db.listAttempts(cardId))
  handle('checkAttempt', (cardId: number, answer: string, part?: string | null) => svc.checkAttempt(cardId, answer, part ?? null))
  handle('ensureParts', (cardId: number) => svc.ensureParts(cardId))
  handle('runCode', (code: string, input: string, inputFile?: string) => runCode({ code, input, inputFile }))
  handle('runTests', (code: string, tests: { input: string; output: string }[], inputFile?: string) => runTests(code, tests, inputFile ?? ''))
  handle('saveUserCode', (cardId: number, code: string) => db.saveUserCode(cardId, code))
  handle('getWhiteboard', (cardId: number) => db.getWhiteboard(cardId))
  handle('saveWhiteboard', (cardId: number, data: string) => db.saveWhiteboard(cardId, data))
  handle('compilerStatus', () => compilerStatus())
  handle('revealPart', (cardId: number, label: string) => { const c = db.revealPart(cardId, label); notifyChange(); return c })
  handle('listChat', (cardId: number) => db.listChat(cardId))
  handle('sendChat', (cardId: number, text: string, board?: Uint8Array) => {
    if (svc.tutorBusy(cardId)) throw new Error('The tutor is still answering. Send this when the reply has finished.')
    // Fire and forget: the reply streams over 'chat-stream' and lands in the DB.
    svc.sendChat(cardId, text, board).catch(() => {})
  })
  // misc
  handle('getStats', () => db.getStats())
  handle('aiStatus', async () => {
    const s = getAiStatus()
    return s.engine === 'unknown' ? probeAi(dataDir(), false) : s
  })
  handle('testAi', () => probeAi(dataDir(), true))
  handle('getSettings', () => db.getSettings())
  handle('setSetting', (key: string, value: string) => {
    db.setSetting(key, value)
    applyAiSettings()
    if (key === 'gpp') setCompilerPath(value)
    if (key === 'glass' && win) applyGlass(win, value !== 'off')
    if (key === 'captureHotkey') capture.registerHotkey(value || capture.DEFAULT_HOTKEY)
  })
  handle('platform', () => ({ os: process.platform, glass: glassOn() && process.platform === 'win32' }))

  // ---- Phase 1: mistake journal, hint ladder, quick capture
  handle('mistakes:list', (f?: { pattern?: string; subjectId?: number | null }) => mistakes.listMistakes(f ?? {}))
  handle('mistakes:patterns', () => mistakes.patternCounts())
  handle('mistakes:digests', () => mistakes.listDigests())
  handle('mistakes:buildDigest', async () => { const d = await mistakes.buildDigest(); notifyChange(); return d })
  handle('mistakes:tagUntagged', async () => { const n = await mistakes.tagUntagged(); notifyChange(); return n })
  handle('nextHint', (cardId: number, part?: string | null) => svc.nextHint(cardId, part ?? null))
  handle('capture:image', () => capture.captureImage())
  handle('capture:done', (rect: Parameters<typeof capture.captureDone>[0]) => capture.captureDone(rect))
  handle('capture:status', () => capture.captureStatus())
  handle('capture:start', () => capture.startCapture())

  // ---- Phase 2: spaced review, similar exercises, exam planner, Obsidian export
  handle('review:queue', () => review.queue())
  handle('review:grade', (id: number, g: 1 | 3 | 4 | 5) => { const q = review.grade(id, g); notifyChange(); return q })
  handle('review:dueCount', () => review.dueCount())
  handle('review:addCard', (cardId: number) => { const ok = review.addCard(cardId, 'manual'); notifyChange(); return ok })
  handle('review:makeAi', async (cardId: number) => { const n = await review.makeAiFlashcards(cardId); notifyChange(); return n })
  handle('review:forCard', (cardId: number) => review.cardFlashcards(cardId))
  handle('review:suspend', (id: number) => { review.suspend(id); notifyChange() })
  handle('review:delete', (id: number) => { review.deleteFlashcard(id); notifyChange() })
  handle('generateSimilar', async (cardId: number, extra?: string) => { const c = await generate.generateSimilar(cardId, extra ?? ''); notifyChange(); return c })
  handle('mastery:topics', () => topicMastery())
  handle('exams:list', () => planner.listExams())
  handle('exams:save', (e: Parameters<typeof planner.saveExam>[0]) => { planner.saveExam(e); notifyChange() })
  handle('exams:delete', (id: number) => { planner.deleteExam(id); notifyChange() })
  handle('plan:latest', () => planner.latestPlan())
  handle('plan:make', async (note?: string) => { const p = await planner.makePlan(note ?? ''); notifyChange(); return p })
  handle('pickFolder', async (title?: string) => {
    const r = await dialog.showOpenDialog(win!, { title: title ?? 'Choose a folder', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  handle('obsidian:export', () => obsidian.exportVault())

  // ---- Phase 3: mock tests, formula sheets, phone inbox, batch import, lecture audio
  handle('mock:topics', () => mock.topicsBySubject())
  handle('mock:start', async (cfg: Parameters<typeof mock.startMock>[0]) => { const m = await mock.startMock(cfg); notifyChange(); return m })
  handle('mock:get', (id: number) => mock.getMock(id))
  handle('mock:running', () => mock.runningMock())
  handle('mock:list', () => mock.listMocks())
  handle('mock:save', (id: number, i: number, answer: string) => mock.saveAnswer(id, i, answer))
  handle('mock:submit', (id: number) => mock.submitMock(id, notifyChange))
  handle('mock:delete', (id: number) => { mock.deleteMock(id); notifyChange() })
  handle('formulas:get', (subjectId: number) => formulas.getSheet(subjectId))
  handle('formulas:save', (subjectId: number, content: string) => formulas.saveSheet(subjectId, content))
  handle('formulas:update', async (subjectId: number) => { const s = await formulas.updateSheet(subjectId); notifyChange(); return s })
  handle('saveText', async (defaultName: string, content: string) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: defaultName, filters: [{ name: 'Markdown', extensions: ['md'] }] })
    if (r.canceled || !r.filePath) return null
    writeFileSync(r.filePath, content, 'utf8')
    return r.filePath
  })
  // The renderer switches to its print layout first (body.printing); this prints the window to a PDF.
  handle('printPdf', async (defaultName: string) => {
    const pdf = await win!.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 } })
    const r = await dialog.showSaveDialog(win!, { defaultPath: defaultName, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (r.canceled || !r.filePath) return null
    writeFileSync(r.filePath, pdf)
    return r.filePath
  })
  handle('inbox:status', () => inbox.inboxStatus())
  handle('inbox:set', (folder: string) => inbox.setInboxFolder(folder))
  handle('inbox:importSkipped', () => inbox.importSkipped())
  handle('batch:import', (folder: string) => inbox.importFolder(folder))
  handle('batch:list', () => inbox.listBatches())
  handle('lecture:add', (name: string, transcript: string) => svc.addLecture(name, transcript))
  // ---- Algorithms: pseudocode trace table
  handle('trace:card', (cardId: number, redo?: boolean) => trace.cardTrace(cardId, !!redo))
  handle('trace:save', (cardId: number, code: string) => trace.saveCardTrace(cardId, code))
  handle('trace:cleanUp', (text: string) => trace.cleanUp(text))
  handle('library:state', () => library.libraryState())
  handle('library:refresh', async () => {
    const r = await library.refreshCatalog((p) => broadcast('library-progress', p))
    notifyChange()
    return r
  })
  handle('library:import', async (key: string, force?: boolean) => { const r = await library.importPaper(key, !!force); notifyChange(); return r })
  handle('isDirectory', (p: string) => { try { return statSync(p).isDirectory() } catch { return false } })

  createWindow()
  capture.initCapture({
    makeWindow,
    showMain,
    addCapture: (png, name) => svc.addFile({ sessionId: null, bytes: png, name }),
    onAdded: (sessionId) => { notifyChange(); broadcast('capture-added', sessionId) },
    quit: () => { quitting = true; app.quit() }
  }, db.getSettings().captureHotkey ?? capture.DEFAULT_HOTKEY)
  // Weekly mistake grouping: last week's, once, a little after start and then every 6 hours.
  const weekly = (): void => { mistakes.ensureLastWeekDigest().then(notifyChange).catch(() => {}) }
  setTimeout(weekly, 90_000)
  setInterval(weekly, 6 * 3600_000)
  // Learn auth + skill names in the background (no model call).
  probeAi(dataDir(), false).then(() => broadcast('data-changed'))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
