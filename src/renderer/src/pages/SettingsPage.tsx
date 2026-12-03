import { useEffect, useState } from 'react'
import type { AiStatus, CompilerStatus } from '@shared/types'
import { api } from '@/lib/api'
import { InboxSettings, ObsidianSettings, ReviewSettings } from '@/components/FeatureSettings'

type SetFn = (key: string, value: string) => void

/** Turns a keydown into an Electron accelerator ("CommandOrControl+Shift+S"); null for a lone modifier. */
function accelerator(e: React.KeyboardEvent): string | null {
  const k = e.key
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null
  let key = k.length === 1 ? k.toUpperCase() : k
  if (/^F\d{1,2}$/.test(k)) key = k
  else if (k === ' ') key = 'Space'
  else if (k.startsWith('Arrow')) key = k.slice(5)
  else if (k.length !== 1 && !['PrintScreen', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Delete'].includes(k)) return null
  const mods = [e.ctrlKey ? 'CommandOrControl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : ''].filter(Boolean)
  if (!mods.length && !/^F\d/.test(key) && key !== 'PrintScreen') return null // a bare letter would block typing everywhere
  return [...mods, key].join('+')
}
const pretty = (a: string): string => a.replace('CommandOrControl', 'Ctrl').replace(/\+/g, ' + ')

function QuickCaptureSettings({ settings, set }: { settings: Record<string, string>; set: SetFn }) {
  const [status, setStatus] = useState<{ hotkey: string; ok: boolean; error: string } | null>(null)
  const [recording, setRecording] = useState(false)
  useEffect(() => {
    // After the main process re-registers the shortcut.
    const t = setTimeout(() => { api.capture.status().then(setStatus) }, 250)
    return () => clearTimeout(t)
  }, [settings.captureHotkey])
  return (
    <section className="panel">
      <div className="panel-title">Quick capture</div>
      <p className="muted small">Press the shortcut anywhere in Windows, drag over an exercise on screen, and it becomes cards in the running session (one starts if none is running).</p>
      <div className="row">
        <button className={`btn hotkey ${recording ? 'recording' : ''}`} onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (!recording) return
            e.preventDefault()
            if (e.key === 'Escape') { setRecording(false); return }
            const a = accelerator(e)
            if (a) { set('captureHotkey', a); setRecording(false) }
          }}>
          {recording ? 'Press the new shortcut…' : pretty(status?.hotkey || settings.captureHotkey || 'CommandOrControl+Shift+S')}
        </button>
        <button className="btn" onClick={() => api.capture.start()}>Try it now</button>
        <button className="btn" onClick={() => set('captureHotkey', '')} title="Back to Ctrl + Shift + S">Reset</button>
      </div>
      {status && !status.ok && <div className="status bad small">{status.error || 'The shortcut is not active.'}</div>}
      <div className="toggle-row">
        <div>
          <div>Keep running in the tray</div>
          <div className="muted small">Closing the window hides Study to the tray, so the shortcut and reminders keep working. Quit from the tray icon's menu.</div>
        </div>
        <button className={`switch ${(settings.closeToTray ?? 'on') !== 'off' ? 'on' : ''}`} role="switch" aria-checked={(settings.closeToTray ?? 'on') !== 'off'}
          onClick={() => set('closeToTray', (settings.closeToTray ?? 'on') === 'off' ? 'on' : 'off')} />
      </div>
    </section>
  )
}

export function SettingsPage() {
  const [settings, setSettings] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [testing, setTesting] = useState(false)
  const [compiler, setCompiler] = useState<CompilerStatus | null>(null)

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    window.api.aiStatus().then(setStatus)
    window.api.compilerStatus().then(setCompiler)
  }, [])

  const set = (key: string, value: string): void => {
    setSettings((s) => ({ ...s, [key]: value }))
    window.api.setSetting(key, value)
  }

  const test = async (): Promise<void> => {
    setTesting(true)
    try {
      setStatus(await window.api.testAi())
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="page narrow">
      <h2>Settings</h2>
      <section className="panel">
        <div className="panel-title">Appearance</div>
        <div className="toggle-row">
          <div>
            <div>Translucent window</div>
            <div className="muted small">Frosted glass that lets your desktop show through (Windows 11). Turn it off for a solid background.</div>
          </div>
          <button className={`switch ${(settings.glass ?? 'on') !== 'off' ? 'on' : ''}`} role="switch" aria-checked={(settings.glass ?? 'on') !== 'off'}
            onClick={() => {
              const on = (settings.glass ?? 'on') === 'off'
              set('glass', on ? 'on' : 'off')
              document.body.classList.toggle('glass', on)
              document.body.classList.toggle('solid', !on)
            }} />
        </div>
      </section>
      <QuickCaptureSettings settings={settings} set={set} />
      <ReviewSettings settings={settings} set={set} />
      <ObsidianSettings settings={settings} set={set} />
      <InboxSettings />
      <section className="panel">
        <div className="panel-title">AI (Claude Code)</div>
        <p className="muted small">All AI calls go through your logged-in Claude Code subscription. No API key is used; any ANTHROPIC_API_KEY in the environment is removed before Claude Code starts.</p>
        {status && (
          <div className={`status ${status.ok ? 'ok' : 'bad'}`}>
            <div><b>{status.ok ? 'Connected' : 'Not connected'}</b> · engine: {status.engine}{status.model ? ` · model: ${status.model}` : ''}</div>
            <div className="small">{status.detail}</div>
            <div className="small">Tutor skills found: {status.skills.length ? status.skills.join(', ') : 'none (check ~/.claude/skills)'}</div>
          </div>
        )}
        <button className="btn" onClick={test} disabled={testing}>{testing ? <><span className="spinner" /> Testing…</> : 'Test with a real request'}</button>

        <label>Engine
          <select value={settings.engine || 'auto'} onChange={(e) => set('engine', e.target.value)}>
            <option value="auto">Auto (Agent SDK, fall back to claude -p)</option>
            <option value="sdk">Agent SDK only</option>
            <option value="cli">claude -p (headless CLI) only</option>
          </select>
        </label>
        <label>Model for reading files and checking answers
          <input value={settings.model ?? ''} placeholder="Claude Code default (e.g. claude-sonnet-5-5, claude-opus-5-5)" onChange={(e) => set('model', e.target.value)} />
        </label>
        <label>Model for the tutor
          <input value={settings.tutorModel ?? ''} placeholder="Same as above" onChange={(e) => set('tutorModel', e.target.value)} />
        </label>
      </section>

      <section className="panel">
        <div className="panel-title">C++ compiler</div>
        {compiler && (
          <div className={`status ${compiler.found ? 'ok' : 'bad'}`}>
            <div><b>{compiler.found ? 'Found' : 'Not found'}</b>{compiler.found ? ` · ${compiler.version}` : ''}</div>
            <div className="small">{compiler.found ? compiler.path : 'Install MSYS2 (pacman -S mingw-w64-ucrt-x86_64-gcc) or MinGW-w64, or enter the path to g++.exe below.'}</div>
            <div className="small">Flags: {compiler.flags}</div>
          </div>
        )}
        <label>Path to g++.exe (optional; empty = find it automatically)
          <input value={settings.gpp ?? ''} placeholder="C:\msys64\ucrt64\bin\g++.exe" onChange={(e) => set('gpp', e.target.value)}
            onBlur={() => window.api.compilerStatus().then(setCompiler)} />
        </label>
      </section>
    </div>
  )
}
