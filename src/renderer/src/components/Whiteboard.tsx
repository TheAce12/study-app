import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import {
  bboxOf, contentBounds, deserialize, lassoHits, newId, pathOf, resample, rubOut, serialize, type Stroke
} from '@/lib/ink'

type Tool = 'pen' | 'eraser' | 'hand'
type EraseMode = 'rub' | 'lasso'
interface Cam { x: number; y: number; zoom: number }

const COLORS = ['#F5F5F7', '#0A84FF', '#FF453A', '#30D158', '#FFD60A']
const COLOR_NAMES = ['White', 'Blue', 'Red', 'Green', 'Yellow']
const PEN_SIZES = [2.5, 4, 7] // world units (1 = 1px at 100%)
const ERASER_SIZES = [8, 16, 30] // screen px radius
const BG = '#1C1C1F'
const MIN_ZOOM = 0.1
const MAX_ZOOM = 8
const HISTORY_LIMIT = 200
const SNAP_MAX = 1600 // longest side of the picture sent to the tutor, in px
const DEFAULT_ASK = 'Here is my work on the whiteboard. Can you check it?'
type SnapArea = 'all' | 'view'

// When the board last left full screen. If the browser handles Esc itself (it leaves full screen before
// the page sees the key), the card sheet checks this so the same Esc doesn't also close the card.
let boardFullscreenExitedAt = 0
const fullscreenRef = { on: false }
export const boardFullscreenJustExited = (): boolean => Date.now() - boardFullscreenExitedAt < 400

/**
 * A per-card handwriting board: pressure-sensitive pen, rub and lasso erasers, infinite canvas with
 * zoom and pan, undo/redo, autosave. All drawing happens on one <canvas>; strokes are vectors, so
 * zooming in stays sharp and zooming out reveals more room.
 */
export function Whiteboard({ cardId }: { cardId: number }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // UI state
  const [tool, setTool] = useState<Tool>('pen')
  const [eraseMode, setEraseMode] = useState<EraseMode>('rub')
  const [color, setColor] = useState(COLORS[0])
  const [penSize, setPenSize] = useState(1)
  const [eraserSize, setEraserSize] = useState(1)
  const [zoomPct, setZoomPct] = useState(100)
  const [hist, setHist] = useState({ undo: false, redo: false })
  const [empty, setEmpty] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [panning, setPanning] = useState(false)
  const [spaceHeld, setSpaceHeld] = useState(false)

  // Drawing state lives in refs: pointer events arrive far faster than React renders.
  const strokes = useRef<Stroke[]>([])
  const preview = useRef<Stroke[] | null>(null) // strokes while a rub gesture is in progress
  const live = useRef<Stroke | null>(null)
  const lasso = useRef<number[] | null>(null)
  const hits = useRef<Set<string>>(new Set())
  const cam = useRef<Cam>({ x: 0, y: 0, zoom: 1 })
  const cursor = useRef<{ x: number; y: number; eraserTip: boolean } | null>(null)
  const history = useRef<{ stack: Stroke[][]; index: number }>({ stack: [[]], index: 0 })
  const ui = useRef({ tool, eraseMode, color, penSize, eraserSize, spaceHeld })
  ui.current = { tool, eraseMode, color, penSize, eraserSize, spaceHeld }

  // ---------------------------------------------------------------- drawing
  const frame = useRef(0)
  const draw = useCallback(() => {
    frame.current = 0
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    const w = c.width / dpr, h = c.height / dpr
    const { x: cx, y: cy, zoom: z } = cam.current

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = BG
    ctx.fillRect(0, 0, w, h)

    // Dot grid: spacing doubles or halves with zoom so it never gets too dense or too sparse.
    let step = 24
    while (step * z < 16) step *= 2
    while (step * z > 64) step /= 2
    ctx.fillStyle = 'rgba(255,255,255,0.10)'
    const startX = Math.floor(cx / step) * step
    const startY = Math.floor(cy / step) * step
    const dot = Math.max(1, Math.min(2, 1.4 * Math.sqrt(z)))
    for (let wx = startX; (wx - cx) * z < w + step * z; wx += step) {
      for (let wy = startY; (wy - cy) * z < h + step * z; wy += step) {
        ctx.fillRect((wx - cx) * z - dot / 2, (wy - cy) * z - dot / 2, dot, dot)
      }
    }

    // Strokes, in world coordinates.
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -cx * z * dpr, -cy * z * dpr)
    const vx0 = cx, vy0 = cy, vx1 = cx + w / z, vy1 = cy + h / z
    const list = preview.current ?? strokes.current
    for (const s of list) {
      const b = bboxOf(s)
      if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue
      ctx.fillStyle = hits.current.has(s.id) ? 'rgba(255,69,58,0.45)' : s.color
      ctx.fill(pathOf(s))
    }
    if (live.current) {
      ctx.fillStyle = live.current.color
      ctx.fill(pathOf(live.current, true))
    }
    if (lasso.current && lasso.current.length >= 4) {
      const p = lasso.current
      ctx.beginPath()
      ctx.moveTo(p[0], p[1])
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1])
      ctx.closePath()
      ctx.fillStyle = 'rgba(10,132,255,0.08)'
      ctx.fill()
      ctx.setLineDash([6 / z, 5 / z])
      ctx.lineWidth = 1.5 / z
      ctx.strokeStyle = 'rgba(10,132,255,0.95)'
      ctx.stroke()
      ctx.setLineDash([])
    }

    // Eraser ring under the pointer (screen coordinates).
    const cur = cursor.current
    const u = ui.current
    if (cur && ((u.tool === 'eraser' && u.eraseMode === 'rub') || cur.eraserTip)) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.beginPath()
      ctx.arc(cur.x, cur.y, ERASER_SIZES[u.eraserSize], 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255,255,255,0.08)'
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'
      ctx.stroke()
    }
  }, [])

  const requestDraw = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(draw)
  }, [draw])

  // ---------------------------------------------------------------- saving and history
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveNow = useCallback(() => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null }
    window.api.saveWhiteboard(cardId, serialize(strokes.current, { ...cam.current })).catch(() => {})
  }, [cardId])
  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(saveNow, 600)
  }, [saveNow])

  const syncUi = useCallback(() => {
    const h = history.current
    setHist({ undo: h.index > 0, redo: h.index < h.stack.length - 1 })
    setEmpty(strokes.current.length === 0)
    setZoomPct(Math.round(cam.current.zoom * 100))
  }, [])

  const commit = useCallback((next: Stroke[]) => {
    const h = history.current
    h.stack = h.stack.slice(0, h.index + 1)
    h.stack.push(next)
    if (h.stack.length > HISTORY_LIMIT) h.stack.shift()
    h.index = h.stack.length - 1
    strokes.current = next
    syncUi()
    scheduleSave()
    requestDraw()
  }, [syncUi, scheduleSave, requestDraw])

  const undo = useCallback(() => {
    const h = history.current
    if (h.index === 0) return
    h.index--
    strokes.current = h.stack[h.index]
    syncUi(); scheduleSave(); requestDraw()
  }, [syncUi, scheduleSave, requestDraw])
  const redo = useCallback(() => {
    const h = history.current
    if (h.index >= h.stack.length - 1) return
    h.index++
    strokes.current = h.stack[h.index]
    syncUi(); scheduleSave(); requestDraw()
  }, [syncUi, scheduleSave, requestDraw])

  // ---------------------------------------------------------------- camera
  const size = (): { w: number; h: number } => {
    const c = canvasRef.current
    return { w: c?.clientWidth ?? 1, h: c?.clientHeight ?? 1 }
  }
  const zoomAt = useCallback((sx: number, sy: number, factor: number) => {
    const c = cam.current
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom * factor))
    const wx = sx / c.zoom + c.x, wy = sy / c.zoom + c.y
    cam.current = { x: wx - sx / z, y: wy - sy / z, zoom: z }
    setZoomPct(Math.round(z * 100))
    scheduleSave(); requestDraw()
  }, [scheduleSave, requestDraw])
  const zoomCenter = (factor: number): void => { const { w, h } = size(); zoomAt(w / 2, h / 2, factor) }
  const resetZoom = (): void => zoomCenter(1 / cam.current.zoom)
  const fit = useCallback(() => {
    const { w, h } = size()
    const b = contentBounds(strokes.current)
    if (!b) { cam.current = { x: 0, y: 0, zoom: 1 } } else {
      const pad = 60
      const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(w / (b[2] - b[0] + pad * 2), h / (b[3] - b[1] + pad * 2), 2)))
      cam.current = { x: (b[0] + b[2]) / 2 - w / 2 / z, y: (b[1] + b[3]) / 2 - h / 2 / z, zoom: z }
    }
    setZoomPct(Math.round(cam.current.zoom * 100))
    scheduleSave(); requestDraw()
  }, [scheduleSave, requestDraw])

  // ---------------------------------------------------------------- load
  useEffect(() => {
    let alive = true
    window.api.getWhiteboard(cardId).then((json) => {
      if (!alive) return
      const d = deserialize(json)
      strokes.current = d.strokes
      history.current = { stack: [d.strokes], index: 0 }
      if (d.view) cam.current = d.view
      setLoaded(true)
      syncUi(); requestDraw()
    })
    return () => {
      alive = false
      if (saveTimer.current) saveNow() // flush unsaved work when the card closes
    }
  }, [cardId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Canvas follows its container's size, at the screen's pixel density.
  useEffect(() => {
    const wrap = wrapRef.current, c = canvasRef.current
    if (!wrap || !c) return
    const ro = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1
      c.width = Math.max(1, Math.round(wrap.clientWidth * dpr))
      c.height = Math.max(1, Math.round(wrap.clientHeight * dpr))
      requestDraw()
    })
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [requestDraw])

  // ---------------------------------------------------------------- input
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const touches = new Map<number, { x: number; y: number }>()
    let penSeen = false // once a pen is used, touch only moves the board (palm rejection)
    let mode: 'draw' | 'rub' | 'lasso' | 'pan' | 'pinch' | null = null
    let active = -1
    let last = { x: 0, y: 0 } // last world point (rub) or screen point (pan)
    let pinch: { d0: number; z0: number; wx: number; wy: number } | null = null

    const local = (e: PointerEvent): { x: number; y: number } => {
      const r = c.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const toWorld = (p: { x: number; y: number }): { x: number; y: number } => ({
      x: p.x / cam.current.zoom + cam.current.x, y: p.y / cam.current.zoom + cam.current.y
    })
    const pressureOf = (e: PointerEvent): number => (e.pointerType === 'pen' ? Math.max(0.05, e.pressure || 0.5) : 0.5)
    const isEraserTip = (e: PointerEvent): boolean => e.pointerType === 'pen' && ((e.buttons & 32) !== 0 || e.button === 5)

    const startPinch = (): void => {
      const [a, b] = [...touches.values()]
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const wm = toWorld(mid)
      pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: cam.current.zoom, wx: wm.x, wy: wm.y }
      // A second finger means a gesture, not ink: drop whatever the first finger started.
      live.current = null; lasso.current = null; hits.current = new Set(); preview.current = null
      mode = 'pinch'
    }

    const down = (e: PointerEvent): void => {
      if (!loaded) return
      if (e.pointerType === 'pen') penSeen = true
      const p = local(e)
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, p)
        if (touches.size === 2) { startPinch(); c.setPointerCapture(e.pointerId); return }
        if (touches.size > 2) return
      }
      if (mode) return // one gesture at a time
      c.setPointerCapture(e.pointerId)
      active = e.pointerId
      const u = ui.current
      const wantsPan = e.button === 1 || u.spaceHeld || u.tool === 'hand' || (e.pointerType === 'touch' && penSeen)
      if (wantsPan) { mode = 'pan'; last = p; setPanning(true); return }
      if (e.button !== 0 && e.pointerType === 'mouse') return
      const w = toWorld(p)
      if (isEraserTip(e) || (u.tool === 'eraser' && u.eraseMode === 'rub')) {
        mode = 'rub'
        last = w
        preview.current = rubOut(strokes.current, w.x, w.y, w.x, w.y, ERASER_SIZES[u.eraserSize] / cam.current.zoom)
      } else if (u.tool === 'eraser') {
        mode = 'lasso'
        lasso.current = [w.x, w.y]
      } else {
        mode = 'draw'
        live.current = { id: newId(), color: u.color, size: PEN_SIZES[u.penSize], pen: e.pointerType === 'pen', pts: [w.x, w.y, pressureOf(e)] }
      }
      requestDraw()
    }

    const move = (e: PointerEvent): void => {
      const p = local(e)
      cursor.current = { x: p.x, y: p.y, eraserTip: isEraserTip(e) }
      if (e.pointerType === 'touch' && touches.has(e.pointerId)) touches.set(e.pointerId, p)
      if (mode === 'pinch' && pinch && touches.size >= 2) {
        const [a, b] = [...touches.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.z0 * (d / pinch.d0)))
        cam.current = { x: pinch.wx - mid.x / z, y: pinch.wy - mid.y / z, zoom: z }
        setZoomPct(Math.round(z * 100))
        requestDraw()
        return
      }
      if (e.pointerId !== active) { requestDraw(); return }
      const events = e.getCoalescedEvents?.() ?? [e]
      if (mode === 'pan') {
        cam.current = { ...cam.current, x: cam.current.x - (p.x - last.x) / cam.current.zoom, y: cam.current.y - (p.y - last.y) / cam.current.zoom }
        last = p
      } else if (mode === 'draw' && live.current) {
        const s = live.current
        for (const ev of events) {
          const w = toWorld(local(ev))
          const n = s.pts.length
          if (Math.hypot(w.x - s.pts[n - 3], w.y - s.pts[n - 2]) < 0.4 / cam.current.zoom) continue
          s.pts.push(w.x, w.y, pressureOf(ev))
        }
      } else if (mode === 'rub') {
        const r = ERASER_SIZES[ui.current.eraserSize] / cam.current.zoom
        let list = preview.current ?? strokes.current
        for (const ev of events) {
          const w = toWorld(local(ev))
          list = rubOut(list, last.x, last.y, w.x, w.y, r)
          last = w
        }
        preview.current = list
      } else if (mode === 'lasso' && lasso.current) {
        const w = toWorld(p)
        const l = lasso.current
        if (Math.hypot(w.x - l[l.length - 2], w.y - l[l.length - 1]) * cam.current.zoom > 2) {
          l.push(w.x, w.y)
          hits.current = lassoHits(strokes.current, l)
        }
      }
      requestDraw()
    }

    const finish = (e: PointerEvent, cancelled: boolean): void => {
      if (e.pointerType === 'touch') touches.delete(e.pointerId)
      if (mode === 'pinch') {
        if (touches.size < 2) { mode = null; pinch = null; active = -1; scheduleSave() }
        return
      }
      if (e.pointerId !== active) return
      if (mode === 'draw' && live.current) {
        const s = live.current
        live.current = null
        if (!cancelled) commit([...strokes.current, resample(s)])
      } else if (mode === 'rub') {
        const next = preview.current
        preview.current = null
        if (!cancelled && next && next !== strokes.current) commit(next)
      } else if (mode === 'lasso') {
        const gone = hits.current
        lasso.current = null
        hits.current = new Set()
        if (!cancelled && gone.size) commit(strokes.current.filter((s) => !gone.has(s.id)))
      } else if (mode === 'pan') {
        setPanning(false)
        scheduleSave()
      }
      mode = null
      active = -1
      requestDraw()
    }
    const up = (e: PointerEvent): void => finish(e, false)
    const cancel = (e: PointerEvent): void => finish(e, true)
    const leave = (): void => { cursor.current = null; requestDraw() }

    // Scroll moves the board; Ctrl+scroll (and a touchpad pinch) zooms around the pointer.
    const wheel = (e: WheelEvent): void => {
      e.preventDefault()
      const r = c.getBoundingClientRect()
      if (e.ctrlKey) {
        zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006))
      } else {
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX
        const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY
        cam.current = { ...cam.current, x: cam.current.x + dx / cam.current.zoom, y: cam.current.y + dy / cam.current.zoom }
        scheduleSave(); requestDraw()
      }
    }

    c.addEventListener('pointerdown', down)
    c.addEventListener('pointermove', move)
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', cancel)
    c.addEventListener('pointerleave', leave)
    c.addEventListener('wheel', wheel, { passive: false })
    const noMenu = (e: Event): void => e.preventDefault()
    c.addEventListener('contextmenu', noMenu)
    return () => {
      c.removeEventListener('pointerdown', down)
      c.removeEventListener('pointermove', move)
      c.removeEventListener('pointerup', up)
      c.removeEventListener('pointercancel', cancel)
      c.removeEventListener('pointerleave', leave)
      c.removeEventListener('wheel', wheel)
      c.removeEventListener('contextmenu', noMenu)
    }
  }, [loaded, commit, requestDraw, scheduleSave, zoomAt])

  // ---------------------------------------------------------------- full screen
  // The board element itself goes full screen (toolbar, zoom and Check my work come along); the
  // canvas follows through its ResizeObserver. Esc leaves full screen without closing the card.
  const [fullscreen, setFullscreen] = useState(false)
  const toggleFullscreen = useCallback(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    if (document.fullscreenElement === wrap) void document.exitFullscreen().catch(() => {})
    else void wrap.requestFullscreen().catch(() => {})
  }, [])
  useEffect(() => {
    const onChange = (): void => {
      const on = !!wrapRef.current && document.fullscreenElement === wrapRef.current
      if (!on && fullscreenRef.on) boardFullscreenExitedAt = Date.now()
      fullscreenRef.on = on
      setFullscreen(on)
    }
    // Capture phase, before the card sheet's Escape-to-close listener.
    const onEscape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.fullscreenElement !== wrapRef.current) return
      e.stopImmediatePropagation()
      e.preventDefault()
      void document.exitFullscreen().catch(() => {})
    }
    document.addEventListener('fullscreenchange', onChange)
    window.addEventListener('keydown', onEscape, true)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      window.removeEventListener('keydown', onEscape, true)
      if (document.fullscreenElement === wrapRef.current) void document.exitFullscreen().catch(() => {})
    }
  }, [])

  // Keyboard: tools, undo/redo, zoom. Ignored while typing in the chat, an answer box or any field.
  useEffect(() => {
    const typing = (t: EventTarget | null): boolean => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, math-field, [contenteditable="true"]')
    const keydown = (e: KeyboardEvent): void => {
      if (typing(e.target)) return
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
      if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (k === ' ') { e.preventDefault(); setSpaceHeld(true); return }
      if (k === 'p') setTool('pen')
      else if (k === 'e') {
        // E picks the eraser; pressing it again switches between Rub and Lasso.
        if (ui.current.tool === 'eraser') setEraseMode((m) => (m === 'rub' ? 'lasso' : 'rub'))
        else setTool('eraser')
      }
      else if (k === 'h') setTool('hand')
      else if (k === '=' || k === '+') zoomCenter(1.25)
      else if (k === '-') zoomCenter(0.8)
      else if (k === '0') resetZoom()
      else if (k === '1') fit()
      else if (k === 'f') toggleFullscreen()
    }
    const keyup = (e: KeyboardEvent): void => { if (e.key === ' ') setSpaceHeld(false) }
    window.addEventListener('keydown', keydown)
    window.addEventListener('keyup', keyup)
    return () => { window.removeEventListener('keydown', keydown); window.removeEventListener('keyup', keyup) }
  }) // re-bound each render so the handlers see current callbacks

  useEffect(() => { requestDraw() }, [tool, eraseMode, eraserSize, requestDraw])

  const clear = (): void => {
    if (!strokes.current.length) return
    if (confirm('Clear the whole whiteboard? You can undo this with Ctrl+Z while the card is open.')) commit([])
  }

  // ---------------------------------------------------------------- show the tutor
  const [ask, setAsk] = useState<{ open: boolean; text: string; area: SnapArea; sending: boolean; error: string }>(
    { open: false, text: '', area: 'all', sending: false, error: '' })
  const [sentFlash, setSentFlash] = useState(false)

  /** The board as a PNG, drawn as the student sees it (dark board, their ink colours), without the dot grid. */
  const snapshot = async (area: SnapArea): Promise<Uint8Array | string> => {
    let x0: number, y0: number, x1: number, y1: number
    if (area === 'view') {
      const { w, h } = size()
      const c = cam.current
      ;[x0, y0, x1, y1] = [c.x, c.y, c.x + w / c.zoom, c.y + h / c.zoom]
    } else {
      const b = contentBounds(strokes.current)
      if (!b) return 'The board is empty.'
      const pad = 28
      ;[x0, y0, x1, y1] = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad]
    }
    const shown = strokes.current.filter((s) => { const b = bboxOf(s); return !(b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1) })
    if (!shown.length) return 'There is nothing on screen to send. Move to your work, or send the whole board.'
    const bw = x1 - x0, bh = y1 - y0
    const scale = Math.min(2, SNAP_MAX / Math.max(bw, bh))
    if (scale < 0.35) return 'The board is too big to read in one picture. Zoom to the part you want checked and send "What\'s on screen".'
    const cv = document.createElement('canvas')
    cv.width = Math.max(1, Math.round(bw * scale))
    cv.height = Math.max(1, Math.round(bh * scale))
    const ctx = cv.getContext('2d')
    if (!ctx) return 'Could not draw the picture.'
    ctx.fillStyle = BG
    ctx.fillRect(0, 0, cv.width, cv.height)
    ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale)
    for (const s of shown) { ctx.fillStyle = s.color; ctx.fill(pathOf(s)) }
    const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/png'))
    return blob ? new Uint8Array(await blob.arrayBuffer()) : 'Could not draw the picture.'
  }

  const sendToTutor = async (): Promise<void> => {
    if (ask.sending) return
    setAsk((a) => ({ ...a, sending: true, error: '' }))
    try {
      const png = await snapshot(ask.area)
      if (typeof png === 'string') { setAsk((a) => ({ ...a, sending: false, error: png })); return }
      await window.api.sendChat(cardId, ask.text.trim() || DEFAULT_ASK, png)
      setAsk({ open: false, text: '', area: ask.area, sending: false, error: '' })
      setSentFlash(true)
      setTimeout(() => setSentFlash(false), 2200)
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      setAsk((a) => ({ ...a, sending: false, error: msg }))
    }
  }

  const cursorStyle = panning ? 'grabbing' : spaceHeld || tool === 'hand' ? 'grab' : tool === 'eraser' && eraseMode === 'rub' ? 'none' : 'crosshair'
  const sizes = tool === 'eraser' ? ERASER_SIZES : PEN_SIZES
  const sizeIndex = tool === 'eraser' ? eraserSize : penSize

  return (
    <div className="wb" ref={wrapRef}>
      <canvas ref={canvasRef} className="wb-canvas" style={{ cursor: cursorStyle }} />

      <div className="wb-toolbar">
        <button className={`wb-tool ${tool === 'pen' ? 'on' : ''}`} onClick={() => setTool('pen')} title="Pen (P)"><Icon name="pen" size={18} /></button>
        <button className={`wb-tool ${tool === 'eraser' ? 'on' : ''}`} onClick={() => setTool('eraser')} title="Eraser (E, press again to switch mode)"><Icon name="eraser" size={18} /></button>
        <button className={`wb-tool ${tool === 'hand' ? 'on' : ''}`} onClick={() => setTool('hand')} title="Move the board (H, or hold Space)"><Icon name="hand" size={18} /></button>
        <span className="wb-sep" />
        {tool === 'eraser' ? (
          <div className="seg wb-seg">
            <button className={eraseMode === 'rub' ? 'on' : ''} onClick={() => setEraseMode('rub')} title="Erase whatever you rub over">Rub</button>
            <button className={eraseMode === 'lasso' ? 'on' : ''} onClick={() => setEraseMode('lasso')} title="Circle what you want deleted">Lasso</button>
          </div>
        ) : (
          COLORS.map((c, i) => (
            <button key={c} className={`wb-color ${color === c ? 'on' : ''}`} style={{ background: c }} title={COLOR_NAMES[i]} aria-label={COLOR_NAMES[i]}
              onClick={() => { setColor(c); if (tool !== 'pen') setTool('pen') }} />
          ))
        )}
        {!(tool === 'eraser' && eraseMode === 'lasso') && (
          <>
            <span className="wb-sep" />
            {sizes.map((s, i) => (
              <button key={s} className={`wb-size ${sizeIndex === i ? 'on' : ''}`} title={['Fine', 'Medium', 'Bold'][i]}
                onClick={() => (tool === 'eraser' ? setEraserSize(i) : setPenSize(i))}>
                <span style={{ width: 4 + i * 4, height: 4 + i * 4 }} />
              </button>
            ))}
          </>
        )}
        <span className="wb-sep" />
        <button className="wb-tool" onClick={undo} disabled={!hist.undo} title="Undo (Ctrl+Z)"><Icon name="undo" size={17} /></button>
        <button className="wb-tool" onClick={redo} disabled={!hist.redo} title="Redo (Ctrl+Y)"><Icon name="redo" size={17} /></button>
        <button className="wb-tool" onClick={clear} disabled={empty} title="Clear the board"><Icon name="trash" size={17} /></button>
      </div>

      <div className="wb-zoom">
        <button className="wb-tool" onClick={() => zoomCenter(0.8)} title="Zoom out (−)"><Icon name="minus" size={16} /></button>
        <button className="wb-zoom-pct" onClick={resetZoom} title="Back to 100% (0)">{zoomPct}%</button>
        <button className="wb-tool" onClick={() => zoomCenter(1.25)} title="Zoom in (+)"><Icon name="plus" size={16} /></button>
        <button className="wb-tool" onClick={fit} title="Show everything (1)"><Icon name="fit" size={16} /></button>
        <span className="wb-sep" />
        <button className={`wb-tool ${fullscreen ? 'on' : ''}`} onClick={toggleFullscreen}
          title={fullscreen ? 'Exit full screen (F or Esc)' : 'Full screen (F)'}>
          <Icon name={fullscreen ? 'collapse' : 'expand'} size={16} />
        </button>
      </div>

      <div className="wb-ask-wrap">
        {ask.open && (
          <form className="wb-ask-pop" onSubmit={(e) => { e.preventDefault(); void sendToTutor() }}
            onKeyDown={(e) => { if (e.key === 'Escape') setAsk((a) => ({ ...a, open: false, error: '' })) }}>
            <div className="wb-ask-title">Show the tutor your work</div>
            <input autoFocus value={ask.text} placeholder="What should it look at? (optional)" disabled={ask.sending}
              onChange={(e) => setAsk((a) => ({ ...a, text: e.target.value }))} />
            <div className="seg wb-seg">
              <button type="button" className={ask.area === 'all' ? 'on' : ''} onClick={() => setAsk((a) => ({ ...a, area: 'all', error: '' }))}>Whole board</button>
              <button type="button" className={ask.area === 'view' ? 'on' : ''} onClick={() => setAsk((a) => ({ ...a, area: 'view', error: '' }))}>What&apos;s on screen</button>
            </div>
            {ask.error && <div className="wb-ask-err">{ask.error}</div>}
            <div className="wb-ask-actions">
              <button type="button" className="btn small" onClick={() => setAsk((a) => ({ ...a, open: false, error: '' }))}>Cancel</button>
              <button type="submit" className="btn small primary" disabled={ask.sending}>{ask.sending ? 'Sending…' : 'Send'}</button>
            </div>
          </form>
        )}
        <button className={`wb-ask ${ask.open ? 'on' : ''}`} disabled={empty && !ask.open}
          title="Send a picture of your board to the tutor, who checks your working"
          onClick={() => setAsk((a) => ({ ...a, open: !a.open, error: '' }))}>
          {sentFlash ? <><Icon name="check" size={16} /> Sent to the tutor</> : <><Icon name="sparkles" size={16} /> Check my work</>}
        </button>
      </div>

      {loaded && empty && (
        <div className="wb-hint">
          <Icon name="pen" size={22} />
          <div>Write here with your pen</div>
          <div className="small">Pinch or Ctrl+scroll to zoom · two fingers, scroll or Space+drag to move</div>
        </div>
      )}
    </div>
  )
}
