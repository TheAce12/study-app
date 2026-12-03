import { useEffect, useMemo, useRef, useState } from 'react'
import type { MockTest, Subject } from '@shared/types'
import { useLive } from '@/lib/hooks'
import { api, fmtWhen, openCard } from '@/lib/api'
import { Rich } from '@/components/Rich'
import { MathTextInput } from '@/components/MathInput'
import { Icon } from '@/components/Icon'

const fmtClock = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`
}
const VERDICT: Record<string, { label: string; cls: string }> = {
  correct: { label: 'correct', cls: 'ok' }, partial: { label: 'partial', cls: 'warn' }, incorrect: { label: 'wrong', cls: 'bad' }, unanswered: { label: 'no answer', cls: '' }
}

/** Mock test: pick subjects/topics and a size, do a timed set with answers hidden, get a graded report. */
export function MockPage({ onError }: { onError: (e: unknown) => void }) {
  const [test, setTest] = useState<MockTest | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [history] = useLive(() => api.mock.list(), [], [] as MockTest[])

  useEffect(() => { api.mock.running().then((m) => { setTest(m); setLoaded(true) }).catch(onError) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!loaded) return <div className="page muted"><span className="spinner" /> Loading…</div>
  if (test && test.status !== 'done') return <RunningTest test={test} onDone={setTest} onError={onError} />
  return (
    <div className="page">
      <div className="row"><h2>Mock test</h2></div>
      <p className="muted page-sub">A timed set of exercises with the answers hidden, graded at the end like the real exam.</p>
      {test?.status === 'done' && <Report test={test} onClose={() => setTest(null)} />}
      {!test && <Setup onStart={setTest} onError={onError} />}
      {history.filter((h) => h.status === 'done').length > 0 && (
        <section className="panel">
          <div className="panel-title">Past tests</div>
          <table className="table">
            <thead><tr><th>Test</th><th>When</th><th>Questions</th><th>Time</th><th>Score</th><th /></tr></thead>
            <tbody>
              {history.filter((h) => h.status === 'done').map((h) => (
                <tr key={h.id} className="clickable" onClick={() => api.mock.get(h.id).then(setTest)}>
                  <td>{h.title}</td><td>{fmtWhen(h.started_at)}</td><td>{h.questions.length}</td>
                  <td>{fmtClock(h.duration_sec ?? 0)} / {Math.round(h.time_limit_sec / 60)} min</td>
                  <td><b>{h.max_score ? Math.round(((h.score ?? 0) / h.max_score) * 100) : 0}%</b> <span className="muted small">({h.score}/{h.max_score})</span></td>
                  <td><button className="btn small" onClick={(e) => { e.stopPropagation(); if (confirm('Delete this test report?')) api.mock.remove(h.id) }}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

function Setup({ onStart, onError }: { onStart: (t: MockTest) => void; onError: (e: unknown) => void }) {
  const [subjects] = useLive(() => window.api.listSubjects(), [], [] as Subject[])
  const [topics] = useLive(() => api.mock.topics(), [], [] as { subject_id: number | null; subject: string | null; topic: string; cards: number }[])
  const [subjectIds, setSubjectIds] = useState<number[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [count, setCount] = useState(10)
  const [minutes, setMinutes] = useState(60)
  const [generate, setGenerate] = useState(true)
  const [starting, setStarting] = useState(false)

  const shownTopics = useMemo(() => topics.filter((t) => !subjectIds.length || (t.subject_id !== null && subjectIds.includes(t.subject_id))), [topics, subjectIds])
  const available = shownTopics.filter((t) => !picked.length || picked.includes(t.topic)).reduce((a, t) => a + t.cards, 0)
  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  const start = async (): Promise<void> => {
    setStarting(true)
    try {
      onStart(await api.mock.start({ subjectIds, topics: picked, count, minutes, generate }))
    } catch (e) {
      onError(e)
    } finally {
      setStarting(false)
    }
  }

  return (
    <section className="panel mock-setup">
      <div className="panel-title">New test</div>
      <div className="field-label">Subjects <span className="muted small">(none = all)</span></div>
      <div className="chips">
        {subjects.map((s) => (
          <button key={s.id} className={`chip ${subjectIds.includes(s.id) ? 'on' : ''}`} onClick={() => { setSubjectIds(toggle(subjectIds, s.id)); setPicked([]) }}>
            <span className="dot inline" style={{ background: s.color }} /> {s.name}
          </button>
        ))}
      </div>
      <div className="field-label">Topics <span className="muted small">(none = all)</span></div>
      <div className="chips">
        {shownTopics.map((t) => (
          <button key={`${t.subject_id}|${t.topic}`} className={`chip ${picked.includes(t.topic) ? 'on' : ''}`} onClick={() => setPicked(toggle(picked, t.topic))}>
            {t.topic} <span className="chip-count">{t.cards}</span>
          </button>
        ))}
        {!shownTopics.length && <span className="muted small">No exercises yet for this choice.</span>}
      </div>
      <div className="mock-numbers">
        <label>Questions<input type="number" min={1} max={30} value={count} onChange={(e) => setCount(Number(e.target.value))} /></label>
        <label>Time limit (minutes)<input type="number" min={1} max={300} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /></label>
        <div className="toggle-row compact">
          <div><div>Fill with new exercises</div><div className="muted small">If fewer than {count} match ({available} do), the AI writes variants (up to 6).</div></div>
          <button className={`switch ${generate ? 'on' : ''}`} role="switch" aria-checked={generate} onClick={() => setGenerate(!generate)} />
        </div>
      </div>
      <div className="row">
        <button className="btn primary" onClick={start} disabled={starting}>{starting ? <><span className="spinner" /> Putting the test together…</> : <><Icon name="mock" size={15} /> Start test</>}</button>
        <span className="muted small">The timer starts right away and the test counts as a study session.</span>
      </div>
    </section>
  )
}

function RunningTest({ test, onDone, onError }: { test: MockTest; onDone: (t: MockTest) => void; onError: (e: unknown) => void }) {
  const [i, setI] = useState(0)
  const [answers, setAnswers] = useState(() => test.questions.map((q) => q.answer))
  const [now, setNow] = useState(Date.now())
  const [submitting, setSubmitting] = useState(test.status === 'grading')
  const [graded, setGraded] = useState<MockTest | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  const left = test.time_limit_sec - (now - Date.parse(test.started_at)) / 1000

  const submit = async (): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null }
    try {
      await Promise.all(answers.map((a, k) => (a !== test.questions[k].answer ? api.mock.save(test.id, k, a) : null)))
      onDone(await api.mock.submit(test.id))
    } catch (e) {
      onError(e)
      setSubmitting(false)
    }
  }
  // Time's up: hand it in.
  useEffect(() => { if (left <= 0 && !submitting) void submit() }, [left <= 0]) // eslint-disable-line react-hooks/exhaustive-deps
  // While grading, show progress from the stored test.
  useEffect(() => {
    if (!submitting) return
    const t = setInterval(() => api.mock.get(test.id).then((m) => m && setGraded(m)), 1500)
    return () => clearInterval(t)
  }, [submitting, test.id])

  const change = (v: string): void => {
    setAnswers((a) => a.map((x, k) => (k === i ? v : x)))
    if (saveTimer.current) clearTimeout(saveTimer.current)
    const index = i
    saveTimer.current = setTimeout(() => api.mock.save(test.id, index, v), 600)
  }

  const card = test.cards?.[i]
  if (submitting) {
    const done = (graded ?? test).questions.filter((q) => q.verdict).length
    return (
      <div className="page">
        <h2>{test.title}</h2>
        <section className="panel center-text">
          <div><span className="spinner" /> Grading your answers… {done}/{test.questions.length}</div>
          <div className="progress"><div style={{ width: `${(done / test.questions.length) * 100}%` }} /></div>
        </section>
      </div>
    )
  }
  return (
    <div className="page mock-run">
      <div className="row mock-top">
        <h2>{test.title}</h2>
        <div className="grow" />
        <div className={`mock-clock ${left < 300 ? 'low' : ''}`}><Icon name="mock" size={18} /> {fmtClock(left)}</div>
        <button className="btn primary" onClick={() => { if (confirm(`Hand in the test? ${answers.filter((a) => !a.trim()).length} questions have no answer.`)) void submit() }}>Hand in</button>
      </div>
      <div className="mock-nav">
        {test.questions.map((q, k) => (
          <button key={q.card_id} className={`mock-dot ${k === i ? 'on' : ''} ${answers[k]?.trim() ? 'answered' : ''}`} onClick={() => setI(k)}>{k + 1}</button>
        ))}
      </div>
      {card && (
        <section className="panel mock-question">
          <div className="muted small">Question {i + 1} of {test.questions.length} · {card.topic}</div>
          <Rich text={card.problem_latex} />
          <div className="field-label">Your answer <span className="muted small">(write your working for “arătați că”; Ctrl+M for math)</span></div>
          <MathTextInput key={i} value={answers[i] ?? ''} onChange={change} rows={5} placeholder="Answer, or your working…" />
          <div className="row">
            <button className="btn" disabled={i === 0} onClick={() => setI(i - 1)}>Previous</button>
            <div className="grow" />
            <button className="btn" disabled={i === test.questions.length - 1} onClick={() => setI(i + 1)}>Next</button>
          </div>
        </section>
      )}
    </div>
  )
}

function Report({ test, onClose }: { test: MockTest; onClose: () => void }) {
  const pct = test.max_score ? Math.round(((test.score ?? 0) / test.max_score) * 100) : 0
  return (
    <section className="panel mock-report">
      <div className="row">
        <div className="panel-title">{test.title}</div>
        <div className="grow" />
        <button className="btn small" onClick={onClose}>New test</button>
      </div>
      <div className="mock-score">
        <div className={`score-big ${pct >= 80 ? 'ok' : pct >= 50 ? 'warn' : 'bad'}`}>{pct}%</div>
        <div>
          <div><b>{test.score}</b> of {test.max_score} points <span className="muted small">(correct 1, partial ½)</span></div>
          <div className="muted small">Time: {fmtClock(test.duration_sec ?? 0)} of {Math.round(test.time_limit_sec / 60)} min · {fmtWhen(test.started_at)}</div>
          {test.summary && <div className="mock-summary">{test.summary}</div>}
        </div>
      </div>
      <div className="mock-results">
        {test.questions.map((q, k) => {
          const card = test.cards?.find((c) => c.id === q.card_id)
          const v = VERDICT[q.verdict ?? ''] ?? { label: '—', cls: '' }
          return (
            <div key={q.card_id} className="mock-result">
              <div className="mock-result-head">
                <b>{k + 1}.</b> <span>{card?.title}</span> <span className="muted small">{card?.topic}</span>
                <div className="grow" />
                <span className={`pill ${v.cls}`}>{v.label}</span>
                <button className="btn small" onClick={() => openCard(q.card_id)}>Open card</button>
              </div>
              {q.answer && <div className="muted small mock-answer"><Rich text={q.answer} copyMatrices={false} /></div>}
              <Rich text={q.feedback} />
            </div>
          )
        })}
      </div>
    </section>
  )
}
