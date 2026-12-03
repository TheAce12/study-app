import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'

/**
 * Full-screen region select over a frozen screenshot (quick capture). Drag a rectangle; release to
 * capture it, Esc or right-click to cancel.
 */
export function CaptureOverlay() {
  const [src, setSrc] = useState<string | null>(null)
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    api.capture.image().then((s) => (s ? setSrc(s) : api.capture.done(null)))
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') void api.capture.done(null) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  const norm = (a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number; w: number; h: number } =>
    ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })

  return (
    <div className="capture"
      onContextMenu={(e) => { e.preventDefault(); void api.capture.done(null) }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
        start.current = { x: e.clientX, y: e.clientY }
        setRect({ x: e.clientX, y: e.clientY, w: 0, h: 0 })
      }}
      onPointerMove={(e) => { if (start.current) setRect(norm(start.current, { x: e.clientX, y: e.clientY })) }}
      onPointerUp={(e) => {
        if (!start.current) return
        const r = norm(start.current, { x: e.clientX, y: e.clientY })
        start.current = null
        if (r.w < 6 || r.h < 6) { setRect(null); return }
        void api.capture.done({ x: r.x, y: r.y, width: r.w, height: r.h })
      }}>
      {src && <img className="capture-shot" src={src} alt="" draggable={false} />}
      {rect && rect.w > 0 ? (
        <div className="capture-sel" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
          <span className="capture-size">{Math.round(rect.w)} × {Math.round(rect.h)}</span>
        </div>
      ) : (
        <div className="capture-dim" />
      )}
      {!rect && <div className="capture-hint">Drag over the exercise to capture it · Esc to cancel</div>}
    </div>
  )
}
