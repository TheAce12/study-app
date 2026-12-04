import { useEffect, useMemo, useRef, useState } from 'react'
import hljs from 'highlight.js/lib/core'
import hljsCpp from 'highlight.js/lib/languages/cpp'
import { ALGOS, randomArray, splitCode, type Algo, type ArrayView, type Frame, type TreeNode } from '@/lib/algos'
import { Icon } from './Icon'

hljs.registerLanguage('cpp', hljsCpp)

const GROUPS: Algo['group'][] = ['Sorting', 'Searching', 'Arrays', 'Numbers', 'Recursion', 'Backtracking']
const SPEEDS: [string, number][] = [['0.5×', 1600], ['1×', 850], ['2×', 420], ['4×', 160]]

/** Step-by-step animations of the syllabus algorithms, on the student's own input, with the C++ line that runs. */
export function AlgoViz() {
  const [algoId, setAlgoId] = useState(ALGOS[0].id)
  const algo = ALGOS.find((a) => a.id === algoId)!
  const [params, setParams] = useState<Record<string, Record<string, string>>>({})
  const values = useMemo(() => ({ ...Object.fromEntries(algo.params.map((p) => [p.key, p.def])), ...params[algo.id] }), [algo, params])
  const [pos, setPos] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)

  const { frames, error } = useMemo((): { frames: Frame[]; error: string | null } => {
    try {
      return { frames: algo.run(values), error: null }
    } catch (e) {
      return { frames: [], error: (e as Error).message }
    }
  }, [algo, values])

  useEffect(() => { setPos(0); setPlaying(false) }, [frames])
  useEffect(() => {
    if (!playing) return
    if (pos >= frames.length - 1) { setPlaying(false); return }
    const t = setTimeout(() => setPos((p) => p + 1), SPEEDS[speed][1])
    return () => clearTimeout(t)
  }, [playing, pos, frames.length, speed])

  // ← → step, Space plays (unless typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, button, math-field, .modal')) return
      if (e.key === 'ArrowRight') { setPlaying(false); setPos((p) => Math.min(frames.length - 1, p + 1)) }
      else if (e.key === 'ArrowLeft') { setPlaying(false); setPos((p) => Math.max(0, p - 1)) }
      else if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p) }
      else return
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [frames.length])

  const frame = frames[Math.min(pos, frames.length - 1)]
  const code = useMemo(() => splitCode(algo.code), [algo])
  const highlighted = useMemo(() => code.lines.map((l) => hljs.highlight(l, { language: 'cpp' }).value), [code])
  const curLine = frame ? code.at[frame.line] ?? -1 : -1
  const set = (key: string, v: string): void => setParams((p) => ({ ...p, [algo.id]: { ...values, [key]: v } }))
  // Bar heights stay on one scale for the whole run.
  const maxAbs = useMemo(() => Math.max(1, ...frames.flatMap((f) => f.arrays ?? []).flatMap((a) => a.values).map((v) => Math.abs(v ?? 0))), [frames])
  const last = frames.length - 1

  return (
    <div className="viz">
      <aside className="viz-list">
        {GROUPS.map((g) => (
          <div key={g} className="viz-group">
            <div className="viz-group-title">{g}</div>
            {ALGOS.filter((a) => a.group === g).map((a) => (
              <button key={a.id} className={`viz-item ${a.id === algo.id ? 'on' : ''}`} onClick={() => setAlgoId(a.id)}>
                <span>{a.name}</span>
                <span className="viz-item-ro">{a.ro}</span>
              </button>
            ))}
          </div>
        ))}
      </aside>

      <div className="viz-main">
        <div className="viz-head">
          <h3>{algo.name} <span className="muted">· {algo.ro}</span></h3>
          <p className="muted small">{algo.about}</p>
        </div>

        <div className="viz-params">
          {algo.params.map((p) => (
            <label key={p.key} className={`viz-param ${p.kind}`}>
              <span>{p.label}</span>
              <input value={values[p.key]} spellCheck={false} onChange={(e) => set(p.key, e.target.value)} />
              {p.kind === 'array' && <button className="btn small ghost" title="Random values" onClick={() => set(p.key, randomArray(Math.min(p.maxLen ?? 16, 9)))}>Random</button>}
            </label>
          ))}
        </div>

        {error ? (
          <div className="tr-error"><Icon name="warning" size={15} /> {error}</div>
        ) : frame && (
          <>
            <div className="viz-stage">
              {frame.arrays?.map((a, i) => <ArrayRow key={a.label} view={a} bars={algo.group === 'Sorting' && i === 0} maxAbs={maxAbs} />)}
              {frame.tree && <Tree nodes={frame.tree} all={frames[last].tree ?? frame.tree} />}
              {frame.stack && <Stack stack={frame.stack} solutions={frame.solutions ?? []} />}
              {frame.grid && (
                <div className="viz-grid">
                  {frame.grid.map((c) => <div key={c.v} className={`viz-gcell ${c.state}`}>{c.v}</div>)}
                </div>
              )}
            </div>

            <div className="viz-caption">{frame.caption}</div>
            {Object.keys(frame.vars).length > 0 && (
              <div className="tr-vars">{Object.entries(frame.vars).map(([k, v]) => <span key={k}><b>{k}</b> = {v}</span>)}</div>
            )}

            <div className="tr-controls">
              <button className="btn small" onClick={() => { setPlaying(false); setPos(0) }} disabled={pos === 0} title="Back to the start">⏮</button>
              <button className="btn small" onClick={() => { setPlaying(false); setPos((p) => Math.max(0, p - 1)) }} disabled={pos === 0} title="One step back (←)">◀</button>
              <button className="btn small primary tr-play" onClick={() => { if (pos >= last) setPos(0); setPlaying((p) => !p) }} title="Play / pause (Space)">
                {playing ? 'Pause' : pos >= last ? 'Replay' : 'Play'}
              </button>
              <button className="btn small" onClick={() => { setPlaying(false); setPos((p) => Math.min(last, p + 1)) }} disabled={pos >= last} title="One step forward (→)">▶</button>
              <button className="btn small" onClick={() => { setPlaying(false); setPos(last) }} disabled={pos >= last} title="To the end">⏭</button>
              <input type="range" className="tr-range" min={0} max={last} value={pos} onChange={(e) => { setPlaying(false); setPos(Number(e.target.value)) }} />
              <span className="muted small viz-count">{pos + 1} / {frames.length}</span>
              <div className="seg">
                {SPEEDS.map(([label], i) => <button key={label} className={speed === i ? 'on' : ''} onClick={() => setSpeed(i)}>{label}</button>)}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="viz-code">
        <div className="tr-code-head"><span>C++</span></div>
        <pre className="hljs">
          {highlighted.map((h, i) => (
            <div key={i} className={`viz-line ${i === curLine ? 'cur' : ''}`}>
              <span className="tr-ln">{i + 1}</span>
              <code dangerouslySetInnerHTML={{ __html: h || ' ' }} />
            </div>
          ))}
        </pre>
      </div>
    </div>
  )
}

function ArrayRow({ view, bars, maxAbs }: { view: ArrayView; bars: boolean; maxAbs: number }) {
  const base = view.base ?? 0
  return (
    <div className="viz-array">
      <div className="viz-array-label">{view.label}</div>
      <div className="viz-cells">
        {view.values.map((x, i) => (
          <div key={i} className={`viz-cell ${view.marks[i] ?? ''} ${x === null ? 'empty' : ''}`}>
            <div className="viz-ptr">{view.pointers[i + base]?.join(' ') ?? ''}</div>
            {bars && <div className="viz-bar-wrap"><div className="viz-bar" style={{ height: `${x === null ? 0 : 8 + (92 * Math.abs(x)) / maxAbs}%` }} /></div>}
            <div className="viz-box">{x ?? ''}</div>
            <div className="viz-idx">{i + base}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Call tree, laid out once from the finished run so nodes never jump: leaves left to right, parents centred. */
function Tree({ nodes, all }: { nodes: TreeNode[]; all: TreeNode[] }) {
  const layout = useMemo(() => {
    const kids = new Map<number | null, number[]>()
    for (const n of all) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n.id])
    const pos = new Map<number, { x: number; y: number }>()
    let leaf = 0
    let depth = 0
    const place = (id: number, d: number): number => {
      depth = Math.max(depth, d)
      const c = kids.get(id) ?? []
      const x = c.length ? c.map((k) => place(k, d + 1)).reduce((a, b) => a + b, 0) / c.length : leaf++
      pos.set(id, { x, y: d })
      return x
    }
    for (const root of kids.get(null) ?? []) place(root, 0)
    return { pos, width: Math.max(1, leaf), depth }
  }, [all])
  const W = 84, H = 66, NW = 76, NH = 28
  const width = layout.width * W
  const height = (layout.depth + 1) * H + 10
  const at = (id: number): { x: number; y: number } => { const p = layout.pos.get(id)!; return { x: p.x * W + W / 2, y: p.y * H + NH / 2 + 6 } }
  return (
    <div className="viz-tree">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
        {nodes.filter((n) => n.parent !== null).map((n) => {
          const a = at(n.parent!), b = at(n.id)
          return <line key={`e${n.id}`} x1={a.x} y1={a.y + NH / 2} x2={b.x} y2={b.y - NH / 2} className={`viz-edge ${n.state}`} />
        })}
        {nodes.map((n) => {
          const p = at(n.id)
          return (
            <g key={n.id} className={`viz-node ${n.state}`}>
              <rect x={p.x - NW / 2} y={p.y - NH / 2} width={NW} height={NH} rx={9} />
              <text x={p.x} y={p.y + 4.5} textAnchor="middle">{n.label}</text>
              {n.ret !== undefined && <text className="viz-ret" x={p.x} y={p.y + NH / 2 + 14} textAnchor="middle">= {n.ret}</text>}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function Stack({ stack, solutions }: { stack: NonNullable<Frame['stack']>; solutions: string[] }) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }) }, [solutions.length])
  const levels = stack.values.map((v, i) => ({ v, level: i + 1 })).reverse()
  return (
    <div className="viz-bkt">
      <div className="viz-stack">
        <div className="viz-array-label">st</div>
        {levels.map(({ v, level }) => (
          <div key={level} className={`viz-level ${level === stack.p ? (stack.bad ? 'bad' : 'cur') : ''} ${v === null ? 'empty' : ''}`}>
            <span className="viz-level-n">{level}</span>
            <span className="viz-level-v">{v ?? ''}</span>
          </div>
        ))}
      </div>
      <div className="viz-sols">
        <div className="viz-array-label">Solutions ({solutions.length})</div>
        <div className="viz-sols-list" ref={list}>
          {solutions.map((s, i) => <div key={i} className={i === solutions.length - 1 ? 'new' : ''}><span className="muted">{i + 1}.</span> {s}</div>)}
        </div>
      </div>
    </div>
  )
}
