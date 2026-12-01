import { useCallback, useEffect, useRef, useState } from 'react'

/** Loads data and reloads it whenever the main process reports a change. */
export function useLive<T>(load: () => Promise<T>, deps: unknown[], initial: T): [T, () => void] {
  const [data, setData] = useState<T>(initial)
  const loadRef = useRef(load)
  loadRef.current = load
  const reload = useCallback(() => {
    loadRef.current().then(setData).catch(console.error)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => {
    reload()
    return window.api.onDataChanged(reload)
  }, [reload])
  return [data, reload]
}

export function useNow(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!enabled) return
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs, enabled])
  return now
}

export function fmtDuration(sec: number): string {
  sec = Math.max(0, Math.floor(sec))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function fmtMinutes(min: number): string {
  if (min < 60) return `${Math.round(min)}m`
  return `${Math.floor(min / 60)}h ${Math.round(min % 60)}m`
}

/** "1:30:00", "90m", "1h 30m", "45" (minutes) -> seconds; null if unparseable. */
export function parseDuration(s: string): number | null {
  const t = s.trim().toLowerCase()
  if (!t) return null
  if (/^\d+:\d{1,2}(:\d{1,2})?$/.test(t)) {
    const p = t.split(':').map(Number)
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 3600 + p[1] * 60
  }
  const hm = t.match(/^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?$/)
  if (hm && (hm[1] || hm[2])) return Math.round((Number(hm[1] ?? 0) * 60 + Number(hm[2] ?? 0)) * 60)
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 60)
  return null
}

export function elapsedOf(s: { duration_sec: number; running_since: string | null }, now: number): number {
  return s.duration_sec + (s.running_since ? Math.max(0, (now - Date.parse(s.running_since)) / 1000) : 0)
}
