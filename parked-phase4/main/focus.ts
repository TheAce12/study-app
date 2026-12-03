/**
 * Focus mode (warn only): while a session's timer runs, the app watches which window is in front. When it
 * is on the distraction list (an app name or words in the window title, editable in Settings), a Windows
 * notification nudges back to work. Nothing is blocked; no hosts file, no system changes. At most one
 * nudge per app every 5 minutes. Each nudge is logged (the weekly report counts them).
 *
 * The foreground window is read by one small long-running PowerShell process (Win32 GetForegroundWindow),
 * which prints a line only when the window changes, so it costs almost nothing.
 */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { Notification } from 'electron'
import * as db from './db'

export const DEFAULT_DISTRACTIONS = ['YouTube', 'Instagram', 'TikTok', 'Facebook', 'Netflix', 'Twitch', 'Reddit', 'Discord', 'Steam', 'Roblox', 'Fortnite', 'Minecraft', 'League of Legends', 'Valorant', 'Twitter', 'X.com'].join('\n')

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class Fg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
"@
$last = ''
while ($true) {
  $h = [Fg]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 512
  [void][Fg]::GetWindowText($h, $sb, 512)
  $procId = 0
  [void][Fg]::GetWindowThreadProcessId($h, [ref]$procId)
  $name = ''
  try { $name = (Get-Process -Id $procId).ProcessName } catch {}
  $line = "$name|$($sb.ToString())"
  if ($line -ne $last) { [Console]::Out.WriteLine($line); [Console]::Out.Flush(); $last = $line }
  Start-Sleep -Milliseconds 1500
}
`

let proc: ChildProcess | null = null
let current = { app: '', title: '' }
const lastNudge = new Map<string, number>()
let onFocus: () => void = () => {}

export function initFocus(focusChanged: () => void): void {
  onFocus = focusChanged
  sync()
  // Follow the timer (sessions start and stop from many places).
  setInterval(sync, 10_000)
}

const enabled = (): boolean => (db.getSettings().focusMode ?? 'on') !== 'off'
const list = (): string[] =>
  (db.getSettings().focusList ?? DEFAULT_DISTRACTIONS).split(/[\n,]/).map((s) => s.trim()).filter((s) => s.length >= 2)

/** Starts or stops watching to match the timer and the setting. Call after a session starts/stops. */
export function sync(): void {
  const want = process.platform === 'win32' && enabled() && !!db.getActiveSession()
  if (want && !proc) start()
  if (!want && proc) stop()
}

function start(): void {
  proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  proc.stdin?.end(SCRIPT)
  let buf = ''
  proc.stdout?.setEncoding('utf8')
  proc.stdout?.on('data', (chunk: string) => {
    buf += chunk
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      const [app, ...rest] = line.split('|')
      current = { app: app ?? '', title: rest.join('|') }
      check()
    }
  })
  proc.on('exit', () => { proc = null })
}

function stop(): void {
  proc?.kill()
  proc = null
  current = { app: '', title: '' }
}

function check(): void {
  if (!enabled()) return
  const session = db.getActiveSession()
  if (!session) { sync(); return }
  if (/^(Study|electron)$/i.test(current.app)) return
  const hay = `${current.app} ${current.title}`.toLowerCase()
  const hit = list().find((w) => hay.includes(w.toLowerCase()))
  if (!hit) return
  const key = hit.toLowerCase()
  if (Date.now() - (lastNudge.get(key) ?? 0) < 5 * 60_000) return
  lastNudge.set(key, Date.now())
  db.raw().prepare('INSERT INTO focus_events (session_id, app, title) VALUES (?, ?, ?)').run(session.id, hit, current.title.slice(0, 200))
  const mins = Math.round((session.duration_sec + (Date.now() - Date.parse(session.running_since ?? new Date().toISOString())) / 1000) / 60)
  if (Notification.isSupported()) {
    const n = new Notification({
      title: `Focus: ${hit}?`,
      body: `Your ${session.subject_name ?? 'study'} session is running (${mins} min). Back to it?`,
      silent: false
    })
    n.on('click', () => onFocus())
    n.show()
  }
}

/** Distraction nudges between two dates (for the weekly report). */
export function distractions(fromIso: string, toIso: string): { app: string; count: number }[] {
  return db.raw().prepare('SELECT app, COUNT(*) AS count FROM focus_events WHERE at >= ? AND at < ? GROUP BY app ORDER BY count DESC').all(fromIso, toIso) as { app: string; count: number }[]
}
