import { useEffect, useRef, useState } from 'react'
import type { Exam, PlanItem, StudyPlan, Subject } from '@shared/types'
import { useLive } from '@/lib/hooks'
import { api } from '@/lib/api'
import { Icon } from '@/components/Icon'

const KIND: Record<PlanItem['kind'], { label: string; cls: string }> = {
  review: { label: 'Review', cls: 'k-review' },
  practice: { label: 'Practice', cls: 'k-practice' },
  learn: { label: 'Learn', cls: 'k-learn' },
  mock: { label: 'Mock test', cls: 'k-mock' },
  rest: { label: 'Rest', cls: 'k-rest' }
}

const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const dayName = (iso: string): string => {
  if (iso === today()) return 'Today'
  return new Date(iso + 'T12:00:00').toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })
}

/** Exam dates per subject, and a 7-day plan built from weak topics, mastery and the review queue. */
export function PlannerPage({ onError, go }: { onError: (e: unknown) => void; go: (page: 'review' | 'mock') => void }) {
  const [exams] = useLive(() => api.exams.list(), [], [] as Exam[])
  const [subjects] = useLive(() => window.api.listSubjects(), [], [] as Subject[])
  const [plan, setPlan] = useState<StudyPlan | null>(null)
  const [making, setMaking] = useState(false)
  const [note, setNote] = useState('')
  const [edit, setEdit] = useState<{ id?: number; subject_id: number | null; title: string; exam_date: string; notes: string } | null>(null)

  const make = async (n = note): Promise<void> => {
    setMaking(true)
    try {
      setPlan(await api.plan.make(n))
    } catch (e) {
      onError(e)
    } finally {
      setMaking(false)
    }
  }

  // Load the stored plan; remake it once a day when it is out of date (and there is something to plan for).
  const tried = useRef(false)
  useEffect(() => {
    api.plan.latest().then((p) => {
      setPlan(p)
      if (!tried.current && (!p || p.made_on !== today()) && (exams.length || subjects.length)) { tried.current = true; void make('') }
    }).catch(onError)
  }, [exams.length, subjects.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (): Promise<void> => {
    if (!edit) return
    try {
      await api.exams.save(edit)
      setEdit(null)
    } catch (e) {
      onError(e)
    }
  }

  return (
    <div className="page">
      <h2>Planner</h2>
      <p className="muted page-sub">Enter your exams; the plan balances them with your weak topics, how well you know each topic and the flashcards coming due.</p>

      <section className="panel">
        <div className="row">
          <div className="panel-title">Exams</div>
          <div className="grow" />
          <button className="btn small" onClick={() => setEdit({ subject_id: subjects[0]?.id ?? null, title: '', exam_date: '', notes: '' })}><Icon name="plus" size={14} /> Add exam</button>
        </div>
        {exams.length === 0 && !edit && <div className="muted small">No exams yet. Add the BAC dates (e.g. Matematică, Română, Informatică) to get a plan that counts down to them.</div>}
        <div className="exam-list">
          {exams.map((e) => (
            <div key={e.id} className={`exam ${e.days_left < 0 ? 'past' : e.days_left <= 21 ? 'soon' : ''}`}>
              <span className="dot inline" style={{ background: e.subject_color ?? '#888' }} />
              <div className="exam-main">
                <strong>{e.title}</strong>
                <span className="muted small">{e.subject_name ?? 'No subject'} · {new Date(e.exam_date + 'T12:00:00').toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}</span>
              </div>
              <div className="exam-days">{e.days_left < 0 ? 'done' : e.days_left === 0 ? 'today' : <><b>{e.days_left}</b> days</>}</div>
              <button className="btn small" onClick={() => setEdit({ id: e.id, subject_id: e.subject_id, title: e.title, exam_date: e.exam_date, notes: e.notes })}>Edit</button>
            </div>
          ))}
        </div>
        {edit && (
          <div className="exam-form">
            <select value={edit.subject_id ?? ''} onChange={(ev) => setEdit({ ...edit, subject_id: ev.target.value ? Number(ev.target.value) : null })}>
              <option value="">No subject</option>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input placeholder="Exam (e.g. BAC Matematică)" value={edit.title} onChange={(ev) => setEdit({ ...edit, title: ev.target.value })} />
            <input type="date" value={edit.exam_date} onChange={(ev) => setEdit({ ...edit, exam_date: ev.target.value })} />
            <input placeholder="Notes (optional, e.g. which topics it covers)" value={edit.notes} onChange={(ev) => setEdit({ ...edit, notes: ev.target.value })} />
            <div className="row">
              <button className="btn primary" onClick={save}>Save</button>
              <button className="btn" onClick={() => setEdit(null)}>Cancel</button>
              {edit.id && <button className="btn danger" onClick={async () => { await api.exams.remove(edit.id!); setEdit(null) }}>Delete</button>}
            </div>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="row">
          <div className="panel-title">This week's plan {plan && <span className="muted small">· made {plan.made_on === today() ? 'today' : plan.made_on}</span>}</div>
          <div className="grow" />
          <input className="small-input plan-note" placeholder="Wishes for the plan (optional): e.g. free on Saturday, more geometry" value={note} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void make() }} />
          <button className="btn small" onClick={() => make()} disabled={making}>{making ? <><span className="spinner" /> Planning…</> : <><Icon name="sparkles" size={14} /> Remake plan</>}</button>
        </div>
        {plan?.note && <p className="plan-summary">{plan.note}</p>}
        {!plan ? (
          <div className="muted small">{making ? 'Making your plan…' : 'No plan yet.'}</div>
        ) : (
          <div className="plan-days">
            {plan.days.filter((d) => d.date >= today()).map((d) => (
              <div key={d.date} className={`plan-day ${d.date === today() ? 'today' : ''}`}>
                <div className="plan-day-head"><strong>{dayName(d.date)}</strong><span className="muted small">{d.items.reduce((a, i) => a + i.minutes, 0)} min</span></div>
                {d.items.map((it, i) => (
                  <div key={i} className="plan-item" title={it.why}>
                    <span className={`kind-tag ${KIND[it.kind]?.cls ?? ''}`}>{KIND[it.kind]?.label ?? it.kind}</span>
                    <div className="plan-item-main">
                      <div>{it.topic || it.subject}</div>
                      <div className="muted small">{it.subject} · {it.minutes} min</div>
                    </div>
                    {d.date === today() && it.kind === 'review' && <button className="btn small" onClick={() => go('review')}>Start</button>}
                    {d.date === today() && it.kind === 'mock' && <button className="btn small" onClick={() => go('mock')}>Start</button>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
