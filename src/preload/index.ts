import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api, ChatStreamEvent } from '@shared/types'

const call = (ch: string) => (...args: unknown[]) => ipcRenderer.invoke(ch, ...args)

const api: Api & { testAi(): Promise<unknown> } = {
  listSubjects: call('listSubjects') as Api['listSubjects'],
  createSubject: call('createSubject') as Api['createSubject'],
  getActiveSession: call('getActiveSession') as Api['getActiveSession'],
  getSession: call('getSession') as Api['getSession'],
  listSessions: call('listSessions') as Api['listSessions'],
  createSession: call('createSession') as Api['createSession'],
  updateSession: call('updateSession') as Api['updateSession'],
  startSession: call('startSession') as Api['startSession'],
  stopSession: call('stopSession') as Api['stopSession'],
  deleteSession: call('deleteSession') as Api['deleteSession'],
  pickFiles: call('pickFiles') as Api['pickFiles'],
  addFile: call('addFile') as Api['addFile'],
  listFiles: call('listFiles') as Api['listFiles'],
  retryFile: call('retryFile') as Api['retryFile'],
  processAnyway: call('processAnyway') as Api['processAnyway'],
  removeFile: call('removeFile') as Api['removeFile'],
  listDoneDocuments: call('listDoneDocuments') as Api['listDoneDocuments'],
  openPath: call('openPath') as Api['openPath'],
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  listCards: call('listCards') as Api['listCards'],
  getCard: call('getCard') as Api['getCard'],
  markRevealed: call('markRevealed') as Api['markRevealed'],
  deleteCard: call('deleteCard') as Api['deleteCard'],
  listAttempts: call('listAttempts') as Api['listAttempts'],
  checkAttempt: call('checkAttempt') as Api['checkAttempt'],
  ensureParts: call('ensureParts') as Api['ensureParts'],
  revealPart: call('revealPart') as Api['revealPart'],
  runCode: call('runCode') as Api['runCode'],
  runTests: call('runTests') as Api['runTests'],
  saveUserCode: call('saveUserCode') as Api['saveUserCode'],
  getWhiteboard: call('getWhiteboard') as Api['getWhiteboard'],
  saveWhiteboard: call('saveWhiteboard') as Api['saveWhiteboard'],
  compilerStatus: call('compilerStatus') as Api['compilerStatus'],
  platform: call('platform') as Api['platform'],
  listChat: call('listChat') as Api['listChat'],
  sendChat: call('sendChat') as Api['sendChat'],
  onChatStream: (cb) => {
    const h = (_e: unknown, ev: ChatStreamEvent): void => cb(ev)
    ipcRenderer.on('chat-stream', h)
    return () => ipcRenderer.off('chat-stream', h)
  },
  getStats: call('getStats') as Api['getStats'],
  onDataChanged: (cb) => {
    const h = (): void => cb()
    ipcRenderer.on('data-changed', h)
    return () => ipcRenderer.off('data-changed', h)
  },
  aiStatus: call('aiStatus') as Api['aiStatus'],
  testAi: call('testAi'),
  getSettings: call('getSettings') as Api['getSettings'],
  setSetting: call('setSetting') as Api['setSetting'],
  fileUrl: (p: string) => `study-file://f/?p=${encodeURIComponent(p)}`,
  call: ((channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args)) as Api['call'],
  on: ((channel: string, cb: (payload: unknown) => void) => {
    const h = (_e: unknown, payload: unknown): void => cb(payload)
    ipcRenderer.on(channel, h)
    return () => ipcRenderer.off(channel, h)
  }) as Api['on']
}

contextBridge.exposeInMainWorld('api', api)
