import { useEffect, useRef, useState } from 'react'
import type { Attempt, Card, CardPart } from '@shared/types'
import { useLive } from '@/lib/hooks'
import { Rich } from './Rich'
import { MathField, MathTextInput } from './MathInput'
import { FileView } from './FileViewer'
import { CodeWorkspace } from './CodeWorkspace'

interface Props {
  cardId: number
  onClose: () => void
  onError: (e: unknown) => void
}

export function CardDetail({ cardId, onClose, onError }: Props) {
  const [card] = useLive(() => window.api.getCard(cardId), [cardId], null as Card | null)
  const [files] = useLive(() => (card ? window.api.listFiles(card.session_id) : Promise.resolve([])), [card?.session_id], [])
  const [showSource, setShowSource] = useState(false)
  const source = card?.file_id ? files.find((f) => f.id === card.file_id) : undefined

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !document.activeElement?.closest('math-field, textarea, input')) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!card) return null
  const isEx = card.kind === 'exercise'

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head">
          <span className={`kind ${card.kind}`}>{isEx ? 'Exercise' : 'Material'}</span>
          <h3>{card.title}</h3>
          <span className="muted">{[card.subject_name, card.topic].filter(Boolean).join(' · ')}</span>
          <div className="grow" />
          {source && (
            <div className="seg">
              <button className={showSource ? '' : 'on'} onClick={() => setShowSource(false)}>Card</button>
              <button className={showSource ? 'on' : ''} onClick={() => setShowSource(true)}>Source file{card.source_page && source.mime === 'application/pdf' ? ` · p. ${card.source_page}` : ''}</button>
            </div>
          )}
          <button className="btn ghost" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div className={`detail-left ${showSource && source ? 'with-source' : ''}`}>
            {showSource && source ? <FileView file={source} page={card.source_page} compact /> : isEx ? <ExerciseSide card={card} onError={onError} /> : (
              <>
                <section><div className="panel-title">Summary</div><Rich text={card.summary} /></section>
                <section><div className="panel-title">Explanation</div><Rich text={card.explanation} /></section>
              </>
            )}
          </div>
          <div className="detail-right">
            <TutorChat card={card} onError={onError} />
          </div>
        </div>
      </div>
    </div>
  )
}

/** The shared intro of a statement, i.e. everything before its first "a)" sub-part marker. */
function introOf(problem: string): string {
  const m = /(^|\n|\.\s)\s*(\*\*)?\(?a\)(\*\*)?\s/i.exec(problem)
  return m ? problem.slice(0, m.index + (m[1] === '. ' ? 1 : 0)).trim() : problem
}

function AttemptList({ attempts, code }: { attempts: Attempt[]; code?: boolean }) {
  return (
    <div className="attempts">
      {attempts.slice().reverse().map((a) => (
        <div key={a.id} className={`attempt ${a.verdict}`}>
          <div className="attempt-head">
            <span className={`pill ${a.verdict === 'correct' ? 'ok' : a.verdict === 'partial' ? 'warn' : 'bad'}`}>{a.verdict}</span>
            {code
              ? <details className="attempt-code"><summary className="small muted">code checked {new Date(a.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</summary><Rich text={'```cpp\n' + a.answer_latex + '\n```'} /></details>
              : <Rich text={`$${a.answer_latex}$`} inline />}
          </div>
          <Rich text={a.feedback} />
        </div>
      ))}
    </div>
  )
}

/** Answer box + Check for the whole exercise (part = null) or for one sub-part. */
function AttemptBox({ cardId, part, onError }: { cardId: number; part: string | null; onError: (e: unknown) => void }) {
  const [answer, setAnswer] = useState('')
  const [checking, setChecking] = useState(false)
  const check = async (): Promise<void> => {
    if (!answer.trim() || checking) return
    setChecking(true)
    try {
      await window.api.checkAttempt(cardId, answer, part)
      setAnswer('')
    } catch (e) {
      onError(e)
    } finally {
      setChecking(false)
    }
  }
  return (
    <div className="attempt-row">
      <MathField value={answer} onChange={setAnswer} onEnter={check} placeholder={part ? `\\text{answer for ${part})}` : '\\text{your answer}'} />
      <button className="btn primary" onClick={check} disabled={checking || !answer.trim()}>
        {checking ? <><span className="spinner" /> Checking…</> : 'Check'}
      </button>
    </div>
  )
}

function PartSection({ card, part, attempts, onError }: { card: Card; part: CardPart; attempts: Attempt[]; onError: (e: unknown) => void }) {
  const mine = attempts.filter((a) => a.part === part.label)
  const solved = mine.some((a) => a.verdict === 'correct')
  const shown = !!part.revealed_at || !!card.answer_revealed_at
  return (
    <section className={`part ${solved ? 'solved' : mine.length ? 'tried' : ''}`}>
      <div className="part-head">
        <span className="part-label">{part.label})</span>
        <div className="part-statement"><Rich text={part.statement} /></div>
        {solved && <span className="pill ok">✓</span>}
      </div>
      <AttemptBox cardId={card.id} part={part.label} onError={onError} />
      <AttemptList attempts={mine} />
      {part.final_answer && (
        <div className={`answer small-answer ${shown ? 'shown' : 'blurred'}`} onClick={() => !shown && window.api.revealPart(card.id, part.label)}>
          <span className="answer-label">Answer {part.label})</span>
          <div className="answer-content"><Rich text={part.final_answer} /></div>
          {!shown && <span className="reveal-hint">Click to reveal</span>}
        </div>
      )}
    </section>
  )
}

function ExerciseSide({ card, onError }: { card: Card; onError: (e: unknown) => void }) {
  const [attempts] = useLive(() => window.api.listAttempts(card.id), [card.id], [] as Attempt[])
  const [splitting, setSplitting] = useState(false)
  const answerShown = !!card.answer_revealed_at
  const stepsShown = !!card.steps_revealed_at
  const parts = card.parts ?? []

  // Cards made before sub-parts existed are split the first time they are opened.
  useEffect(() => {
    if (card.parts !== null) return
    setSplitting(true)
    window.api.ensureParts(card.id).catch(onError).finally(() => setSplitting(false))
  }, [card.id, card.parts === null]) // eslint-disable-line react-hooks/exhaustive-deps

  const wholeAttempts = attempts.filter((a) => !a.part)
  const isCode = card.code_lang === 'cpp'
  // The student's code is saved as they type (debounced), so it survives closing the card or the app.
  const [code, setCode] = useState(card.user_code ?? card.starter_code ?? '')
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => setCode(card.user_code ?? card.starter_code ?? ''), [card.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const changeCode = (c: string): void => {
    setCode(c)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => window.api.saveUserCode(card.id, c), 500)
  }

  return (
    <>
      <section>
        <div className="panel-title">Problem</div>
        <Rich text={parts.length ? introOf(card.problem_latex) : card.problem_latex} />
      </section>

      {splitting && <section className="muted small"><span className="spinner" /> Splitting into sub-parts a), b), c)…</section>}

      {isCode && (
        <section>
          <div className="panel-title">Your program <span className="muted small">(C++ · Ctrl+Enter runs · Check with AI reviews it without giving the solution away)</span></div>
          <CodeWorkspace code={code} onCode={changeCode} tests={card.tests} inputFile={card.input_file} starter={card.starter_code}
            onCheck={async (c) => { try { await window.api.saveUserCode(card.id, c); await window.api.checkAttempt(card.id, c, null) } catch (e) { onError(e) } }} />
          <AttemptList attempts={wholeAttempts} code />
        </section>
      )}

      {isCode ? null : parts.length > 0 ? (
        <>
          <div className="panel-title">Your answers <span className="muted small">(each sub-part is checked on its own, without giving the answer away)</span></div>
          {parts.map((p) => <PartSection key={p.label} card={card} part={p} attempts={attempts} onError={onError} />)}
          {wholeAttempts.length > 0 && (
            <section>
              <div className="panel-title">Earlier attempts <span className="muted small">(whole exercise)</span></div>
              <AttemptList attempts={wholeAttempts} />
            </section>
          )}
        </>
      ) : !splitting && (
        <section>
          <div className="panel-title">Your attempt <span className="muted small">(optional; the AI checks it without giving the answer away)</span></div>
          <AttemptBox cardId={card.id} part={null} onError={onError} />
          <AttemptList attempts={wholeAttempts} />
        </section>
      )}

      <section>
        <div className="panel-title">Final answer</div>
        <div className={`answer big ${answerShown ? 'shown' : 'blurred'}`} onClick={() => !answerShown && window.api.markRevealed(card.id, 'answer')}>
          <div className="answer-content"><Rich text={card.final_answer} /></div>
          {!answerShown && <span className="reveal-hint">Click to reveal</span>}
        </div>
      </section>

      <section>
        <div className="panel-title">{card.official_solution ? 'Solution' : 'Worked steps'}</div>
        {stepsShown ? (
          <>
            {card.official_solution && (
              <div className="barem">
                <div className="barem-title">Barem (official solution)</div>
                <Rich text={card.official_solution} />
              </div>
            )}
            {card.official_solution && <div className="panel-title sub">Explained step by step</div>}
            <Rich text={card.steps} />
          </>
        ) : (
          <button className="btn" onClick={() => window.api.markRevealed(card.id, 'steps')}>
            {card.official_solution ? 'Show the barem and worked steps' : 'Show worked steps'}
          </button>
        )}
      </section>
    </>
  )
}

function TutorChat({ card, onError }: { card: Card; onError: (e: unknown) => void }) {
  const [messages] = useLive(() => window.api.listChat(card.id), [card.id], [])
  const [text, setText] = useState('')
  const [streaming, setStreaming] = useState<string | null>(null)
  const [tool, setTool] = useState<string | null>(null)
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => window.api.onChatStream((e) => {
    if (e.cardId !== card.id) return
    if (e.kind === 'delta') setStreaming((s) => (s ?? '') + (e.text ?? ''))
    if (e.kind === 'tool') setTool(e.text ?? null)
    if (e.kind === 'done' || e.kind === 'error') { setStreaming(null); setTool(null) }
  }), [card.id])

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [messages.length, streaming])

  const busy = streaming !== null
  const send = async (msg?: string): Promise<void> => {
    const t = (msg ?? text).trim()
    if (!t || busy) return
    setStreaming('')
    setText('')
    try {
      await window.api.sendChat(card.id, t)
    } catch (e) {
      setStreaming(null)
      onError(e)
    }
  }

  const starters = card.kind === 'exercise'
    ? ['Give me a hint to get started.', 'I am stuck. What should I look at?', 'Why does the method work here?', 'Show me the full solution.']
    : ['Quiz me on this.', 'Explain the key idea from first principles.', 'Draw a diagram of this.']

  return (
    <div className="chat">
      <div className="panel-title">Tutor</div>
      <div className="chat-log">
        {messages.length === 0 && !busy && (
          <div className="chat-empty">
            <div className="muted small">The tutor asks guiding questions and only gives the answer when you ask for it.</div>
            <div className="starters">{starters.map((s) => <button key={s} className="btn small" onClick={() => send(s)}>{s}</button>)}</div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            {m.role === 'error' ? <div className="err">Tutor error: {m.content}</div> : <Rich text={m.content} images={m.images} />}
          </div>
        ))}
        {busy && (
          <div className="msg assistant">
            {streaming ? <Rich text={streaming} /> : null}
            <div className="small muted"><span className="spinner" /> {tool ? `using ${tool}…` : 'thinking…'}</div>
          </div>
        )}
        <div ref={bottom} />
      </div>
      <MathTextInput value={text} onChange={setText} onSubmit={() => send()} rows={2} disabled={busy}
        placeholder="Ask the tutor… (Enter to send, Shift+Enter for a new line, Ctrl+M for math)" />
    </div>
  )
}
