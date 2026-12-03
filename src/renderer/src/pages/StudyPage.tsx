import { useEffect, useRef, useState } from 'react'
import type { Card, Session } from '@shared/types'
import { useLive, useNow, fmtDuration, parseDuration, elapsedOf } from '@/lib/hooks'
import { MathTextInput } from '@/components/MathInput'
import { CardTile } from '@/components/CardTile'
import { openCard } from '@/lib/api'
import { LectureAudio } from '@/components/LectureAudio'
import { SubjectPicker } from '@/components/SubjectPicker'
import { FileViewer } from '@/components/FileViewer'
import type { StudyFile } from '@shared/types'
import { Icon } from '@/components/Icon'

interface Props {
  sessionId: number | null
  setSessionId: (id: number | null) => void
  onPick: () => void
  onError: (e: unknown) => void
}

export function StudyPage({ sessionId, setSessionId, onPick, onError }: Props) {
  const [session] = useLive(() => (sessionId ? window.api.getSession(sessionId) : Promise.resolve(null)), [sessionId], null)
  const [files] = useLive(() => (sessionId ? window.api.listFiles(sessionId) : Promise.resolve([])), [sessionId], [])
  const [cards] = useLive(() => (sessionId ? window.api.listCards(sessionId) : Promise.resolve([] as Card[])), [sessionId], [] as Card[])
  const [viewing, setViewing] = useState<StudyFile | null>(null)
  const [lecture, setLecture] = useState(false)
  const deleteCard = async (c: Card): Promise<void> => {
    const work = (c.attempt_count ?? 0) > 0 ? ` and its ${c.attempt_count} attempt${c.attempt_count === 1 ? '' : 's'}` : ''
    if (!confirm(`Delete "${c.title}"${work}, together with its tutor chat? This cannot be undone.`)) return
    try {
      await window.api.deleteCard(c.id)
    } catch (e) {
      onError(e)
    }
  }

  if (!sessionId || !session) return <NewSession onCreated={setSessionId} onPick={onPick} onError={onError} />

  const processing = files.filter((f) => f.status === 'processing').length

  return (
    <div className="page study">
      <SessionHeader session={session} onNew={() => setSessionId(null)} onError={onError} />
      <section className="panel">
        <div className="panel-title">Notes</div>
        <NotesEditor session={session} />
      </section>

      <section className="panel">
        <div className="panel-title row">
          <span>Files</span>
          <div className="grow" />
          <span className="muted small">Drag & drop, paste a screenshot (Ctrl+V), or</span>
          <button className="btn small" onClick={onPick}>Add files…</button>
          <button className="btn small" onClick={() => setLecture(true)} title="Transcribe a recorded lesson on this computer and turn it into cards">Lecture audio…</button>
        </div>
        {lecture && <LectureAudio onClose={() => setLecture(false)} onError={onError} />}
        {files.length === 0 && <div className="dropzone" onClick={onPick}>Drop a PDF or image here, or paste a screenshot. The AI turns it into cards.</div>}
        {files.filter((f) => f.status === 'duplicate').map((f) => (
          <div key={f.id} className="dup-warning">
            <div className="dup-icon">!</div>
            <div className="dup-text">
              <b>You already did this {f.doc_key?.startsWith('bac|') ? 'practice test' : 'document'}.</b>{' '}
              <span className="doc-title">{f.doc_title ?? f.original_name}</span> was done on{' '}
              {f.duplicate_info ? new Date(f.duplicate_info.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : 'an earlier date'}
              . It has not been processed again.
            </div>
            <div className="dup-actions">
              {f.duplicate_info && f.duplicate_info.session_id !== session.id && (
                <button className="btn small" onClick={() => setSessionId(f.duplicate_info!.session_id)}>Open that session</button>
              )}
              <button className="btn small" onClick={() => window.api.processAnyway(f.id)}>Study it again</button>
              <button className="btn small ghost" onClick={() => window.api.removeFile(f.id)}>Remove</button>
            </div>
          </div>
        ))}
        <div className="files">
          {files.filter((f) => f.status !== 'duplicate').map((f) => (
            <div key={f.id} className={`file ${f.status} clickable`} onClick={() => setViewing(f)} title="View in the app">
              {f.mime.startsWith('image/') ? <img src={window.api.fileUrl(f.stored_path)} alt="" /> : <div className="pdf-icon"><Icon name="doc" size={20} /><span>PDF</span></div>}
              <div className="file-info">
                <div className="file-name" title={f.doc_title ? `${f.doc_title}\n${f.original_name}` : f.original_name}>{f.doc_title ?? f.original_name}</div>
                <div className="small muted">
                  {f.status === 'processing' && <><span className="spinner" /> {!f.doc_title ? 'Detecting the title…' : f.role === 'answer_key' ? 'Matching the solutions to the exercises…' : 'Reading the exercises…'}</>}
                  {f.status === 'done' && f.role === 'answer_key' && (
                    f.attached_cards
                      ? <span className="ok-text">Barem · solutions attached to {f.attached_cards} exercise{f.attached_cards === 1 ? '' : 's'}</span>
                      : <span title="Add the subject PDF of the same test and its solutions attach automatically">Barem · waiting for this test's exercises</span>
                  )}
                  {f.status === 'done' && f.role !== 'answer_key' && <>{f.content_type === 'material' ? 'Study material' : 'Exercises'}{f.doc_title && <> · {f.original_name}</>}</>}
                  {f.status === 'error' && <span className="err" title={f.error ?? ''}>Failed: {f.error?.slice(0, 80)}</span>}
                </div>
              </div>
              <div className="file-actions">
                {f.status === 'error' && <button className="btn small" onClick={(e) => { e.stopPropagation(); window.api.retryFile(f.id) }}>Retry</button>}
                <button className="btn small ghost" onClick={(e) => { e.stopPropagation(); setViewing(f) }}>View</button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="section-title">Cards {cards.length > 0 && <span className="muted">({cards.length})</span>} {processing > 0 && <span className="muted small"><span className="spinner" /> processing {processing} file{processing > 1 ? 's' : ''}…</span>}</div>
        <div className="cards">
          {cards.map((c) => <CardTile key={c.id} card={c} onOpen={() => openCard(c.id)} onDelete={() => deleteCard(c)} />)}
        </div>
      </section>
      {viewing && <FileViewer file={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}

function NewSession({ onCreated, onPick, onError }: { onCreated: (id: number) => void; onPick: () => void; onError: (e: unknown) => void }) {
  const [subjectId, setSubjectId] = useState<number | null>(null)
  const [topic, setTopic] = useState('')
  const [recent] = useLive(() => window.api.listSessions(''), [], [] as Session[])
  const start = async (run: boolean): Promise<void> => {
    try {
      const s = await window.api.createSession({ subjectId, topic, start: run })
      onCreated(s.id)
    } catch (e) {
      onError(e)
    }
  }
  return (
    <div className="page center">
      <div className="new-session panel">
        <h2>New study session</h2>
        <label>Subject<SubjectPicker value={subjectId} onChange={setSubjectId} allowNone /></label>
        <label>Topic<input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Integration by parts" /></label>
        <div className="row gap">
          <button className="btn primary big" onClick={() => start(true)}><Icon name="play" size={16} /> Start session</button>
          <button className="btn" onClick={() => start(false)}>Create without timer</button>
        </div>
        <div className="dropzone" onClick={onPick}>
          Or drop a PDF / image here, or paste a screenshot. A session starts automatically and the AI picks the subject.
        </div>
        {recent.length > 0 && (
          <div className="recent">
            <div className="panel-title">Recent sessions</div>
            {recent.slice(0, 5).map((s) => (
              <button key={s.id} className="recent-item" onClick={() => onCreated(s.id)}>
                <span>{s.subject_name ?? 'No subject'}{s.topic ? ` · ${s.topic}` : ''}</span>
                <span className="muted small">{new Date(s.started_at).toLocaleDateString()} · {s.card_count} cards</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function SessionHeader({ session, onNew, onError }: { session: Session; onNew: () => void; onError: (e: unknown) => void }) {
  const running = !!session.running_since
  const now = useNow(1000, running)
  const [editing, setEditing] = useState(false)
  const [durText, setDurText] = useState('')
  const [topic, setTopic] = useState(session.topic)
  useEffect(() => setTopic(session.topic), [session.id, session.topic])

  const saveDuration = async (): Promise<void> => {
    const sec = parseDuration(durText)
    setEditing(false)
    if (sec === null) return onError('Could not read that duration. Use h:mm:ss, "1h 20m" or minutes.')
    await window.api.updateSession(session.id, { duration_sec: sec })
  }

  return (
    <div className="session-header panel">
      <div className="session-meta">
        <SubjectPicker value={session.subject_id} onChange={(id) => window.api.updateSession(session.id, { subject_id: id })} allowNone />
        {session.subject_auto === 1 && <span className="badge" title="Picked by the AI from your files; change it any time">AI</span>}
        <input className="topic-input" value={topic} placeholder="Topic" onChange={(e) => setTopic(e.target.value)}
          onBlur={() => topic !== session.topic && window.api.updateSession(session.id, { topic })} />
      </div>
      <div className="timer-box">
        {editing ? (
          <input className="timer-edit" autoFocus value={durText} onChange={(e) => setDurText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') saveDuration(); if (e.key === 'Escape') setEditing(false) }} onBlur={saveDuration} />
        ) : (
          <button className={`timer ${running ? 'running' : ''}`} title="Click to edit the duration"
            onClick={() => { setDurText(fmtDuration(elapsedOf(session, Date.now()))); setEditing(true) }}>
            {fmtDuration(elapsedOf(session, now))}
          </button>
        )}
        {running ? (
          <button className="btn stop" onClick={() => window.api.stopSession(session.id)}><Icon name="stop" size={14} /> Stop</button>
        ) : (
          <button className="btn primary" onClick={() => window.api.startSession(session.id)}><Icon name="play" size={14} /> {session.duration_sec ? 'Resume' : 'Start'}</button>
        )}
        <button className="btn ghost" onClick={onNew} title="Start another session"><Icon name="plus" size={16} /> New</button>
      </div>
      <div className="small muted session-date">{new Date(session.started_at).toLocaleString()}</div>
    </div>
  )
}

function NotesEditor({ session }: { session: Session }) {
  const [notes, setNotes] = useState(session.notes)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(notes)
  useEffect(() => { setNotes(session.notes); latest.current = session.notes }, [session.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const change = (v: string): void => {
    setNotes(v)
    latest.current = v
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => window.api.updateSession(session.id, { notes: latest.current }), 600)
  }
  return <MathTextInput value={notes} onChange={change} rows={4} placeholder="Notes for this session. Ctrl+M inserts math." />
}
