import { useEffect, useState } from 'react'
import type { AiStatus, CompilerStatus } from '@shared/types'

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
