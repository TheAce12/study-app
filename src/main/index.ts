import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as db from './db'
import * as svc from './service'
import { getAiStatus, probeAi, setAiConfig } from './ai'
import { compilerStatus, initRunner, runCode, runTests, setCompilerPath } from './runner'
import type { AiConfig } from './ai'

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

function createWindow(): void {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: 'Study',
    backgroundColor: '#0f1115',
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
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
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
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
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
  handle('stopSession', (id: number) => { const s = db.stopSession(id); notifyChange(); return s })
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
  handle('compilerStatus', () => compilerStatus())
  handle('revealPart', (cardId: number, label: string) => { const c = db.revealPart(cardId, label); notifyChange(); return c })
  handle('listChat', (cardId: number) => db.listChat(cardId))
  handle('sendChat', (cardId: number, text: string) => {
    // Fire and forget: the reply streams over 'chat-stream' and lands in the DB.
    svc.sendChat(cardId, text).catch(() => {})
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
  })

  createWindow()
  // Learn auth + skill names in the background (no model call).
  probeAi(dataDir(), false).then(() => broadcast('data-changed'))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
