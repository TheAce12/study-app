import { useEffect, useState } from 'react'
import type { InboxStatus } from '@shared/types'
import { api } from '@/lib/api'

type SetFn = (key: string, value: string) => void

function Toggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return <button className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} onClick={() => onChange(!on)} />
}

/** Folder setting: shows the path, Choose / Open / Clear. */
function FolderRow({ label, value, onPick, onClear }: { label: string; value: string; onPick: () => void; onClear: () => void }) {
  return (
    <div className="folder-row">
      <div className="folder-path">{value ? <span className="mono small">{value}</span> : <span className="muted small">{label}: not set</span>}</div>
      <button className="btn small" onClick={onPick}>{value ? 'Change…' : 'Choose…'}</button>
      {value && <button className="btn small" onClick={() => api.openFolder(value)}>Open</button>}
      {value && <button className="btn small" onClick={onClear}>Clear</button>}
    </div>
  )
}

export function ReviewSettings({ settings, set }: { settings: Record<string, string>; set: SetFn }) {
  return (
    <section className="panel">
      <div className="panel-title">Review (flashcards)</div>
      <label>New flashcards per day
        <input type="number" min={0} max={200} value={settings.reviewNewPerDay ?? '15'} onChange={(e) => set('reviewNewPerDay', e.target.value)} />
      </label>
      <p className="muted small">Due flashcards always show; this caps how many new ones join each day.</p>
    </section>
  )
}

export function ObsidianSettings({ settings, set }: { settings: Record<string, string>; set: SetFn }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const pick = async (): Promise<void> => {
    const p = await api.pickFolder('Choose your Obsidian vault')
    if (p) set('obsidianVault', p)
  }
  const exportNow = async (): Promise<void> => {
    setBusy(true)
    setMsg(null)
    try {
      const r = await api.obsidianExport()
      setMsg({ ok: true, text: `Exported to ${r.folder}: ${r.written} notes written, ${r.unchanged} unchanged${r.removed ? `, ${r.removed} removed` : ''}.` })
    } catch (e) {
      setMsg({ ok: false, text: String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel">
      <div className="panel-title">Obsidian</div>
      <p className="muted small">Exports sessions, cards, topics and subjects as linked Markdown notes (with LaTeX math) into a folder of your vault. Only that folder is written.</p>
      <FolderRow label="Vault folder" value={settings.obsidianVault ?? ''} onPick={pick} onClear={() => set('obsidianVault', '')} />
      <label>Folder inside the vault
        <input value={settings.obsidianFolder ?? ''} placeholder="Study" onChange={(e) => set('obsidianFolder', e.target.value)} />
      </label>
      <div className="toggle-row">
        <div><div>Export after every session</div><div className="muted small">Updates the notes each time you stop a session's timer.</div></div>
        <Toggle on={settings.obsidianAuto === 'on'} onChange={(on) => set('obsidianAuto', on ? 'on' : 'off')} />
      </div>
      <div className="row">
        <button className="btn" onClick={exportNow} disabled={busy || !settings.obsidianVault}>{busy ? <><span className="spinner" /> Exporting…</> : 'Export now'}</button>
        {settings.obsidianLastExport && <span className="muted small">Last export {new Date(settings.obsidianLastExport).toLocaleString()}</span>}
      </div>
      {msg && <div className={`status ${msg.ok ? 'ok' : 'bad'} small`}>{msg.text}</div>}
    </section>
  )
}

export function InboxSettings() {
  const [st, setSt] = useState<InboxStatus | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const load = (): void => { api.inbox.status().then(setSt) }
    load()
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [])
  const pick = async (): Promise<void> => {
    const p = await api.pickFolder('Choose the folder your phone photos arrive in')
    if (p) setSt(await api.inbox.set(p))
  }
  return (
    <section className="panel">
      <div className="panel-title">Phone photo inbox</div>
      <p className="muted small">Pick the folder your phone's photos land in (OneDrive or Google Drive camera upload, or a folder you copy to). New photos there become cards in the running session (one starts if none is running). Photos already in the folder are left alone. Files are never moved or deleted. Off until a folder is set.</p>
      <FolderRow label="Inbox folder" value={st?.folder ?? ''} onPick={pick} onClear={async () => setSt(await api.inbox.set(''))} />
      {st?.folder && (
        <div className={`status ${st.error ? 'bad' : 'ok'} small`}>
          {st.error || <>Watching · {st.imported} imported{st.lastImport ? `, last ${new Date(st.lastImport).toLocaleString()}` : ''}</>}
          {st.skipped > 0 && (
            <div className="row">
              <span>{st.skipped} photo{st.skipped === 1 ? ' was' : 's were'} already there and skipped.</span>
              <button className="btn small" disabled={busy} onClick={async () => { setBusy(true); try { await api.inbox.importSkipped(); setSt(await api.inbox.status()) } finally { setBusy(false) } }}>Import them</button>
            </div>
          )}
        </div>
      )}
      <p className="muted small">iPhone: set Camera &gt; Formats to “Most Compatible” so photos are JPEG (HEIC is not supported).</p>
    </section>
  )
}

export { Toggle, FolderRow }
