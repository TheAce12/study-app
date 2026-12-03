import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { DayMinutes, DoneDocument, Stats, SubjectTime } from '@shared/types'
import { useLive, fmtMinutes } from '@/lib/hooks'
import { MasteryMap } from '@/components/MasteryMap'

const EMPTY: Stats = { byWeek: [], byMonth: [], days: [], currentStreak: 0, longestStreak: 0, totalMinutes: 0, weakTopics: [] }

export function StatsPage() {
  const [stats] = useLive(() => window.api.getStats(), [], EMPTY)
  const [mode, setMode] = useState<'week' | 'month'>('week')

  return (
    <div className="page">
      <h2>Stats</h2>
      <div className="stat-tiles">
        <div className="tile"><div className="tile-value">{stats.currentStreak} <span className="unit">day{stats.currentStreak === 1 ? '' : 's'}</span></div><div className="tile-label">Current streak</div></div>
        <div className="tile"><div className="tile-value">{stats.longestStreak} <span className="unit">day{stats.longestStreak === 1 ? '' : 's'}</span></div><div className="tile-label">Longest streak</div></div>
        <div className="tile"><div className="tile-value">{fmtMinutes(stats.totalMinutes)}</div><div className="tile-label">Total study time</div></div>
        <div className="tile"><div className="tile-value">{stats.days.filter((d) => d.minutes > 0).length}</div><div className="tile-label">Days studied</div></div>
      </div>

      <section className="panel">
        <div className="panel-title row">
          <span>Time per subject</span>
          <div className="grow" />
          <div className="seg">
            <button className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>Week</button>
            <button className={mode === 'month' ? 'on' : ''} onClick={() => setMode('month')}>Month</button>
          </div>
        </div>
        <SubjectChart rows={mode === 'week' ? stats.byWeek : stats.byMonth} mode={mode} />
      </section>

      <section className="panel">
        <div className="panel-title">Activity (last 12 months)</div>
        <Heatmap days={stats.days} />
      </section>

      <MasteryMap />

      <DoneTests />

      <section className="panel">
        <div className="panel-title">Weak topics <span className="muted small">(cards revealed without a correct attempt, wrong attempts, and hints used; a hint counts half)</span></div>
        {stats.weakTopics.length === 0 ? <div className="muted">Nothing yet. Topics show up here once you reveal answers without solving them or submit wrong attempts.</div> : (
          <table className="table">
            <thead><tr><th>Topic</th><th>Subject</th><th>Exercises</th><th>Revealed, not solved</th><th>Wrong attempts</th><th>Hints</th><th>Score</th></tr></thead>
            <tbody>
              {stats.weakTopics.map((w) => (
                <tr key={`${w.subject}|${w.topic}`}>
                  <td>{w.topic}</td><td>{w.subject ?? '-'}</td><td>{w.cards}</td><td>{w.revealed_without_correct}</td><td>{w.wrong_attempts}</td><td>{w.hints_used}</td>
                  <td><div className="bar"><div style={{ width: `${Math.min(100, (w.score / stats.weakTopics[0].score) * 100)}%` }} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}

function DoneTests() {
  const [docs] = useLive(() => window.api.listDoneDocuments(), [], [] as DoneDocument[])
  const [filter, setFilter] = useState('')
  const shown = docs.filter((d) => d.doc_title.toLowerCase().includes(filter.toLowerCase()))
  const bac = docs.filter((d) => d.doc_key.startsWith('bac|')).length
  return (
    <section className="panel">
      <div className="panel-title row">
        <span>Practice tests done <span className="muted small">({bac} BAC test{bac === 1 ? '' : 's'}{docs.length > bac ? `, ${docs.length - bac} other document${docs.length - bac === 1 ? '' : 's'}` : ''})</span></span>
        <div className="grow" />
        {docs.length > 0 && <input className="search small-input" placeholder="Filter, e.g. 2024 or Varianta 3" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      </div>
      {docs.length === 0 ? <div className="muted">Nothing yet. Every PDF or screenshot with a recognisable title (BAC papers, simulations, numbered training tests) is listed here, and adding it again warns you.</div> : (
        <table className="table">
          <thead><tr><th>Document</th><th>Subject</th><th>Done on</th><th>Exercises solved</th></tr></thead>
          <tbody>
            {shown.map((d) => (
              <tr key={d.file_id}>
                <td>{d.doc_key.startsWith('bac|') && <span className="badge">BAC</span>} {d.doc_title}</td>
                <td>{d.subject_name ?? '-'}</td>
                <td>{new Date(d.created_at).toLocaleDateString()}</td>
                <td>{d.exercises ? `${d.solved} / ${d.exercises}` : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function lastPeriods(mode: 'week' | 'month', n: number): string[] {
  const out: string[] = []
  const d = new Date()
  for (let i = n - 1; i >= 0; i--) {
    if (mode === 'month') {
      const m = new Date(d.getFullYear(), d.getMonth() - i, 1)
      out.push(`${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`)
    } else {
      const w = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i * 7)
      const t = new Date(Date.UTC(w.getFullYear(), w.getMonth(), w.getDate()))
      const day = t.getUTCDay() || 7
      t.setUTCDate(t.getUTCDate() + 4 - day)
      const ys = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
      out.push(`${t.getUTCFullYear()}-W${String(Math.ceil(((t.getTime() - ys.getTime()) / 86400000 + 1) / 7)).padStart(2, '0')}`)
    }
  }
  return out
}

function SubjectChart({ rows, mode }: { rows: SubjectTime[]; mode: 'week' | 'month' }) {
  const { data, subjects } = useMemo(() => {
    const periods = lastPeriods(mode, mode === 'week' ? 12 : 12)
    const subjects = new Map<string, string>()
    for (const r of rows) subjects.set(r.subject, r.color)
    const data = periods.map((p) => {
      const row: Record<string, string | number> = { period: mode === 'week' ? p.slice(5) : new Date(p + '-01T12:00').toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) }
      for (const r of rows) if (r.period === p) row[r.subject] = Math.round(r.minutes)
      return row
    })
    return { data, subjects: [...subjects.entries()] }
  }, [rows, mode])

  if (!subjects.length) return <div className="muted">No study time recorded yet.</div>
  return (
    <div style={{ width: '100%', height: 300 }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="rgba(255,255,255,0.07)" vertical={false} />
          <XAxis dataKey="period" stroke="rgba(235,235,245,0.42)" fontSize={12} tickLine={false} axisLine={{ stroke: 'rgba(255,255,255,0.12)' }} />
          <YAxis stroke="rgba(235,235,245,0.42)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(v: number) => (v >= 60 ? `${+(v / 60).toFixed(1)}h` : `${v}m`)} />
          <Tooltip formatter={(v) => fmtMinutes(Number(v))} contentStyle={{ background: 'rgba(44,44,50,0.92)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, boxShadow: '0 12px 32px rgba(0,0,0,0.4)', backdropFilter: 'blur(20px)' }} labelStyle={{ color: 'rgba(235,235,245,0.64)' }} cursor={{ fill: 'rgba(255,255,255,0.05)', radius: 6 }} />
          <Legend />
          {subjects.map(([name, color], i) => <Bar key={name} dataKey={name} stackId="a" fill={color} maxBarSize={56} radius={i === subjects.length - 1 ? [7, 7, 0, 0] : 0} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function Heatmap({ days }: { days: DayMinutes[] }) {
  const map = useMemo(() => new Map(days.map((d) => [d.day, d.minutes])), [days])
  const cell = 13
  const gap = 3
  const today = new Date()
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 52 * 7 - today.getDay())
  const cells: { x: number; y: number; day: string; min: number }[] = []
  const months: { x: number; label: string }[] = []
  let lastMonth = -1
  for (let i = 0; ; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    if (d > today) break
    const col = Math.floor(i / 7)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    cells.push({ x: col * (cell + gap), y: d.getDay() * (cell + gap), day: key, min: map.get(key) ?? 0 })
    if (d.getDay() === 0 && d.getMonth() !== lastMonth) {
      lastMonth = d.getMonth()
      // Skip a label that would collide with the previous one (the partial first month).
      if (months.length && col * (cell + gap) - months[months.length - 1].x < 3 * (cell + gap)) months.pop()
      months.push({ x: col * (cell + gap), label: d.toLocaleDateString(undefined, { month: 'short' }) })
    }
  }
  const level = (m: number): number => (m <= 0 ? 0 : m < 30 ? 1 : m < 60 ? 2 : m < 120 ? 3 : 4)
  // Apple green ramp, from an empty day to two hours or more.
  const colors = ['rgba(255,255,255,0.07)', '#11452A', '#17713F', '#22A353', '#30D158']
  const width = 53 * (cell + gap)
  return (
    <div className="heatmap">
      <svg width={width + 30} height={7 * (cell + gap) + 22}>
        <g transform="translate(30, 18)">
          {months.map((m, i) => <text key={i} x={m.x} y={-6} className="hm-label">{m.label}</text>)}
          {['Mon', 'Wed', 'Fri'].map((l, i) => <text key={l} x={-30} y={(i * 2 + 1) * (cell + gap) + 10} className="hm-label">{l}</text>)}
          {cells.map((c) => (
            <rect key={c.day} x={c.x} y={c.y} width={cell} height={cell} rx={2} fill={colors[level(c.min)]}>
              <title>{`${c.day}: ${c.min ? fmtMinutes(c.min) : 'no study'}`}</title>
            </rect>
          ))}
        </g>
      </svg>
      <div className="hm-legend small muted">Less {colors.map((c) => <span key={c} style={{ background: c }} />)} More</div>
    </div>
  )
}
