/**
 * Ink model and geometry for the whiteboard.
 *
 * A stroke is a list of input points (x, y, pressure) in world units (1 unit = 1 CSS px at 100% zoom).
 * Its look comes from perfect-freehand, which turns the points into a filled outline whose width follows
 * the pen pressure. Erasing works on the points, so a rubbed-out stroke is split into the pieces that
 * survive, each still a normal stroke.
 */
import { getStroke } from 'perfect-freehand'

export interface Stroke {
  id: string
  color: string
  size: number // base width in world units
  pen: boolean // real pen pressure (true) or simulated from speed (mouse/touch)
  pts: number[] // flat [x, y, p, x, y, p, ...]
  // runtime caches (not saved)
  bbox?: [number, number, number, number]
  path?: Path2D
}

export interface BoardData {
  v: 1
  strokes: { id: string; color: string; size: number; pen: boolean; pts: number[] }[]
  view?: { x: number; y: number; zoom: number }
}

let seq = 0
export const newId = (): string => `${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

export function bboxOf(s: Stroke): [number, number, number, number] {
  if (s.bbox) return s.bbox
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i < s.pts.length; i += 3) {
    const x = s.pts[i], y = s.pts[i + 1]
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  const pad = s.size
  s.bbox = [x0 - pad, y0 - pad, x1 + pad, y1 + pad]
  return s.bbox
}

/** perfect-freehand settings: a pen uses its real pressure; a mouse or finger gets pressure from speed. */
function outline(s: Stroke, last: boolean): number[][] {
  const input: number[][] = []
  for (let i = 0; i < s.pts.length; i += 3) input.push([s.pts[i], s.pts[i + 1], s.pts[i + 2]])
  return getStroke(input, {
    size: s.size,
    thinning: s.pen ? 0.62 : 0.5,
    smoothing: 0.55,
    streamline: 0.32,
    simulatePressure: !s.pen,
    last,
    start: { cap: true, taper: 0 },
    end: { cap: true, taper: 0 }
  })
}

function toPath(points: number[][]): Path2D {
  if (!points.length) return new Path2D()
  const d: (string | number)[] = ['M', points[0][0].toFixed(2), points[0][1].toFixed(2), 'Q']
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]
    const [x1, y1] = points[(i + 1) % points.length]
    d.push(x0.toFixed(2), y0.toFixed(2), ((x0 + x1) / 2).toFixed(2), ((y0 + y1) / 2).toFixed(2))
  }
  d.push('Z')
  return new Path2D(d.join(' '))
}

/** The stroke's filled outline (cached for finished strokes). */
export function pathOf(s: Stroke, live = false): Path2D {
  if (live) return toPath(outline(s, false))
  if (!s.path) s.path = toPath(outline(s, true))
  return s.path
}

/**
 * Evens out the point spacing (linear interpolation, pressure included), so the eraser cuts cleanly
 * even where the pen moved fast and the events were far apart.
 */
export function resample(s: Stroke): Stroke {
  const step = Math.max(0.6, s.size * 0.3)
  const p = s.pts
  if (p.length <= 3) return s
  const out: number[] = [p[0], p[1], p[2]]
  for (let i = 3; i < p.length; i += 3) {
    const ax = p[i - 3], ay = p[i - 2], ap = p[i - 1]
    const bx = p[i], by = p[i + 1], bp = p[i + 2]
    const dist = Math.hypot(bx - ax, by - ay)
    const n = Math.floor(dist / step)
    for (let k = 1; k <= n; k++) {
      const t = (k * step) / dist
      if (t >= 1) break
      out.push(ax + (bx - ax) * t, ay + (by - ay) * t, ap + (bp - ap) * t)
    }
    out.push(bx, by, bp)
  }
  return { ...s, pts: out, bbox: undefined, path: undefined }
}

function distSqToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  const qx = ax + t * dx - px, qy = ay + t * dy - py
  return qx * qx + qy * qy
}

/**
 * Rub eraser: removes the parts of strokes within `r` of the eraser's path segment (a→b), splitting a
 * stroke into the runs that survive. Returns the new list, or the same list if nothing was touched.
 */
export function rubOut(strokes: Stroke[], ax: number, ay: number, bx: number, by: number, r: number): Stroke[] {
  const minX = Math.min(ax, bx) - r, maxX = Math.max(ax, bx) + r
  const minY = Math.min(ay, by) - r, maxY = Math.max(ay, by) + r
  let changed = false
  const out: Stroke[] = []
  for (const s of strokes) {
    const [x0, y0, x1, y1] = bboxOf(s)
    if (x1 < minX || x0 > maxX || y1 < minY || y0 > maxY) { out.push(s); continue }
    const reach = r + s.size * 0.45
    const r2 = reach * reach
    const runs: number[][] = []
    let cur: number[] = []
    let removed = false
    for (let i = 0; i < s.pts.length; i += 3) {
      if (distSqToSegment(s.pts[i], s.pts[i + 1], ax, ay, bx, by) <= r2) {
        removed = true
        if (cur.length) { runs.push(cur); cur = [] }
      } else cur.push(s.pts[i], s.pts[i + 1], s.pts[i + 2])
    }
    if (cur.length) runs.push(cur)
    if (!removed) { out.push(s); continue }
    changed = true
    for (const run of runs) if (run.length >= 6) out.push({ id: newId(), color: s.color, size: s.size, pen: s.pen, pts: run })
  }
  return changed ? out : strokes
}

/** Ray-casting point-in-polygon; `poly` is flat [x, y, x, y, ...]. */
function inside(x: number, y: number, poly: number[]): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** Lasso eraser: the strokes mostly (60%+) inside the loop are the ones the student circled. */
export function lassoHits(strokes: Stroke[], poly: number[]): Set<string> {
  const hits = new Set<string>()
  if (poly.length < 6) return hits
  let px0 = Infinity, py0 = Infinity, px1 = -Infinity, py1 = -Infinity
  for (let i = 0; i < poly.length; i += 2) {
    px0 = Math.min(px0, poly[i]); px1 = Math.max(px1, poly[i])
    py0 = Math.min(py0, poly[i + 1]); py1 = Math.max(py1, poly[i + 1])
  }
  for (const s of strokes) {
    const [x0, y0, x1, y1] = bboxOf(s)
    if (x1 < px0 || x0 > px1 || y1 < py0 || y0 > py1) continue
    const n = s.pts.length / 3
    const stride = Math.max(1, Math.floor(n / 60)) // ~60 samples per stroke is plenty
    let total = 0, inCount = 0
    for (let k = 0; k < n; k += stride) {
      total++
      if (inside(s.pts[k * 3], s.pts[k * 3 + 1], poly)) inCount++
    }
    if (total && inCount / total >= 0.6) hits.add(s.id)
  }
  return hits
}

export function contentBounds(strokes: Stroke[]): [number, number, number, number] | null {
  if (!strokes.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const s of strokes) {
    const b = bboxOf(s)
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3])
  }
  return [x0, y0, x1, y1]
}

/** Saved form: coordinates rounded to 0.1 and pressure to 0.01 keep the JSON small. */
export function serialize(strokes: Stroke[], view: BoardData['view']): string {
  const data: BoardData = {
    v: 1,
    strokes: strokes.map((s) => ({
      id: s.id, color: s.color, size: s.size, pen: s.pen,
      pts: s.pts.map((v, i) => (i % 3 === 2 ? Math.round(v * 100) / 100 : Math.round(v * 10) / 10))
    })),
    view
  }
  return JSON.stringify(data)
}

export function deserialize(json: string | null): { strokes: Stroke[]; view?: BoardData['view'] } {
  if (!json) return { strokes: [] }
  try {
    const d = JSON.parse(json) as BoardData
    return { strokes: (d.strokes ?? []).map((s) => ({ ...s })), view: d.view }
  } catch {
    return { strokes: [] }
  }
}
