/**
 * Quick capture: a global hotkey (default Ctrl+Shift+S, Settings can change it) freezes the screen under
 * the mouse into a full-screen overlay where you drag a rectangle; the selection becomes a file in the
 * running session (or one that starts on its own), which the AI turns into cards.
 *
 * The app keeps a tray icon so the hotkey works while the window is closed: closing the window hides it
 * to the tray (Settings can turn that off); "Quit" in the tray menu really quits.
 */
import { app, BrowserWindow, desktopCapturer, globalShortcut, Menu, nativeImage, Notification, screen, Tray } from 'electron'
import type { NativeImage, Rectangle } from 'electron'
import trayIconPath from '../../build/icon.png?asset'

export const DEFAULT_HOTKEY = 'CommandOrControl+Shift+S'

interface Deps {
  /** Opens a renderer window on the given hash route (e.g. "capture"). */
  makeWindow: (hash: string, opts: Electron.BrowserWindowConstructorOptions) => BrowserWindow
  showMain: () => void
  addCapture: (png: Buffer, name: string) => Promise<{ sessionId: number }>
  onAdded: (sessionId: number) => void
  quit: () => void
}

let deps: Deps
let tray: Tray | null = null
let hotkey = ''
let hotkeyError = ''
let overlay: BrowserWindow | null = null
let shot: { image: NativeImage; bounds: Rectangle } | null = null

export function initCapture(d: Deps, accelerator: string): void {
  deps = d
  registerHotkey(accelerator || DEFAULT_HOTKEY)
  const icon = nativeImage.createFromPath(trayIconPath).resize({ width: 16, height: 16 })
  tray = new Tray(icon)
  tray.setToolTip('Study')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Study', click: () => deps.showMain() },
    { label: 'Quick capture', click: () => void startCapture() },
    { type: 'separator' },
    { label: 'Quit Study', click: () => deps.quit() }
  ]))
  tray.on('click', () => deps.showMain())
  app.on('will-quit', () => globalShortcut.unregisterAll())
}

export function registerHotkey(accelerator: string): { hotkey: string; ok: boolean; error: string } {
  if (hotkey) globalShortcut.unregister(hotkey)
  hotkey = ''
  hotkeyError = ''
  const accel = accelerator.trim()
  if (accel) {
    try {
      if (globalShortcut.register(accel, () => void startCapture())) hotkey = accel
      else hotkeyError = `${accel} is already used by another program. Pick another shortcut.`
    } catch (e) {
      hotkeyError = `Not a valid shortcut: ${String((e as Error).message ?? e)}`
    }
  }
  return captureStatus()
}

export function captureStatus(): { hotkey: string; ok: boolean; error: string } {
  return { hotkey, ok: !!hotkey, error: hotkeyError }
}

/** Freezes the display under the mouse and opens the selection overlay on it. */
export async function startCapture(): Promise<void> {
  if (overlay) { overlay.focus(); return }
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const sf = display.scaleFactor
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: Math.round(display.size.width * sf), height: Math.round(display.size.height * sf) }
  })
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
  if (!source) throw new Error('Could not capture the screen')
  shot = { image: source.thumbnail, bounds: display.bounds }
  overlay = deps.makeWindow('capture', {
    x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height,
    frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, show: false, backgroundColor: '#000000', enableLargerThanScreen: true
  })
  overlay.setAlwaysOnTop(true, 'screen-saver')
  overlay.once('ready-to-show', () => { overlay?.setBounds(display.bounds); overlay?.show(); overlay?.focus() })
  overlay.on('closed', () => { overlay = null; shot = null })
}

/** The frozen screen for the overlay to draw. */
export function captureImage(): string | null {
  return shot ? shot.image.toDataURL() : null
}

/** The overlay's answer: a rectangle in its CSS pixels, or null (cancelled). */
export async function captureDone(rect: { x: number; y: number; width: number; height: number } | null): Promise<void> {
  const current = shot
  overlay?.close()
  if (!rect || !current || rect.width < 4 || rect.height < 4) return
  const size = current.image.getSize()
  const kx = size.width / current.bounds.width
  const ky = size.height / current.bounds.height
  const crop = current.image.crop({
    x: Math.max(0, Math.round(rect.x * kx)), y: Math.max(0, Math.round(rect.y * ky)),
    width: Math.min(size.width, Math.round(rect.width * kx)), height: Math.min(size.height, Math.round(rect.height * ky))
  })
  const name = `capture-${new Date().toISOString().replace(/[:.]/g, '-')}.png`
  const { sessionId } = await deps.addCapture(crop.toPNG(), name)
  deps.onAdded(sessionId)
  if (Notification.isSupported()) {
    const n = new Notification({ title: 'Study: captured', body: 'Making cards from your selection in the current session.', silent: true })
    n.on('click', () => deps.showMain())
    n.show()
  }
}
