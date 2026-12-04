import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Card, CardTrace, TraceInput } from '@shared/types'
import { fmtVal, parseInputs, parsePseudo, runPseudo, toCpp, type Program, type RunResult, type Step } from '@shared/pseudo'
import { CodeWorkspace } from './CodeWorkspace'
import { Icon } from './Icon'
import { api } from '@/lib/api'

interface Props {
  code: string
  onCode: (code: string) => void
  inputs: TraceInput[]
  /** Extra buttons in the code panel's header (e.g. "Read again with AI"). */
  extra?: ReactNode
  /** Start with the code open for editing (empty playground). */
  startEditing?: boolean
}

type RowState = { status: 'auto' | 'ok' | 'shown'; tries: number }

/** Each row of a trace table is one step that changes something: a read, an assignment, a test, a write. */
export function Tracer({ code, onCode, inputs, extra, startEditing }: Props) {
  const [inputText, setInputText] = useState(inputs[0]?.values ?? '')
  const [mode, setMode] = useState<'fill' | 'watch'>('fill')
  const [askConds, setAskConds] = useState(false)
  const [editing, setEditing] = useState(!!startEditing)
  const [draft, setDraft] = useState(code)
  const [showCpp, setShowCpp] = useState(false)

  useEffect(() => setDraft(code), [code])
  useEffect(() => setInputText(inputs[0]?.values ?? ''), [inputs])

  const parsed = useMemo((): { prog: Program | null; error: string | null; errorLine: number } => {
    try {
      return { prog: parsePseudo(code), error: null, errorLine: 0 }
    } catch (e) {
      return { prog: null, error: (e as Error).message, errorLine: (e as { line?: number }).line ?? 0 }
    }
  }, [code])

  const run = useMemo((): RunResult | null => {
    if (!parsed.prog) return null
    try {
      return runPseudo(parsed.prog, parseInputs(inputText))
    } catch (e) {
      return { steps: [], output: '', error: (e as Error).message, errorLine: 0 }
    }
  }, [parsed.prog, inputText])

  const reads = useMemo(() => countReads(parsed.prog), [parsed.prog])
  const lines = code.replace(/\r/g, '').split('\n')
  const save = (): void => { onCode(draft); setEditing(false) }

  return (
    <div className="tracer">
      <div className="tr-bar">
        <label className="tr-inputs">
          <span>Inputs</span>
          <input value={inputText} onChange={(e) => setInputText(e.target.value)} placeholder={reads ? 'numbers read by citește, e.g. 12 3' : 'nothing is read'} spellCheck={false} />
        </label>
        {inputs.map((i) => (
          <button key={i.label + i.values} className={`btn small ${inputText === i.values ? 'primary' : ''}`} onClick={() => setInputText(i.values)} title={`Inputs from the statement, ${i.label}`}>
            {i.label}: {i.values}
          </button>
        ))}
        <div className="grow" />
        <div className="seg">
          <button className={mode === 'fill' ? 'on' : ''} onClick={() => setMode('fill')} title="You fill in each row; the app checks it">Fill it in</button>
          <button className={mode === 'watch' ? 'on' : ''} onClick={() => setMode('watch')} title="Step through the run and see every value">Watch</button>
        </div>
      </div>

      <div className="tr-code">
        <div className="tr-code-head">
          <span>Pseudocode</span>
          <div className="grow" />
          {extra}
          {editing
            ? <><button className="btn small ghost" onClick={() => { setDraft(code); setEditing(false) }}>Cancel</button><button className="btn small primary" onClick={save}>Save</button></>
            : <button className="btn small ghost" onClick={() => setEditing(true)} title="Correct the pseudocode by hand"><Icon name="pen" size={13} /> Edit</button>}
          <button className={`btn small ${showCpp ? 'primary' : ''}`} disabled={!parsed.prog} onClick={() => setShowCpp((v) => !v)} title="The same algorithm as a C++ program, in the code editor">
            <Icon name="code" size={13} /> C++
          </button>
        </div>
        {editing ? (
          <textarea className="tr-edit" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} rows={Math.max(8, draft.split('\n').length + 1)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save() }}
            placeholder={'citește n (număr natural)\ns ← 0\ncât timp n > 0 execută\n    s ← s + n % 10\n    n ← [n / 10]\nscrie s'} />
        ) : (
          <TraceMode key={`${code}|${inputText}|${mode}|${askConds}`} mode={mode} lines={lines} run={run} parseError={parsed.error} parseErrorLine={parsed.errorLine}
            prog={parsed.prog} askConds={askConds} setAskConds={setAskConds} />
        )}
      </div>

      {showCpp && parsed.prog && <CppView prog={parsed.prog} input={inputText} expected={run && !run.error ? run.output : null} />}
    </div>
  )
}

function countReads(prog: Program | null): number {
  if (!prog) return 0
  let n = 0
  const walk = (l: Program['body']): void => {
    for (const s of l) {
      if (s.t === 'read') n += s.vars.length
      if (s.t === 'if') { walk(s.then); if (s.else) walk(s.else) }
      if (s.t === 'while' || s.t === 'for' || s.t === 'until' || s.t === 'dowhile') walk(s.body)
    }
  }
  walk(prog.body)
  return n
}

function CppView({ prog, input, expected }: { prog: Program; input: string; expected: string | null }) {
  const [cpp, setCpp] = useState(() => toCpp(prog))
  useEffect(() => setCpp(toCpp(prog)), [prog])
  return (
    <section className="tr-cpp">
      <div className="panel-title">C++ <span className="muted small">translated from the pseudocode line by line · “Run tests” checks it prints what the pseudocode prints</span></div>
      <CodeWorkspace code={cpp} onCode={setCpp} starter={toCpp(prog)} tests={expected !== null ? [{ input: input.replace(/[,;]/g, ' '), output: expected }] : null} height={300} />
    </section>
  )
}

/** Paper-style cell: only what this step changed. */
function changed(step: Step, col: string): string {
  if (col === '$out') return step.kind === 'write' ? step.value as string : ''
  return step.names.includes(col) ? fmtVal(step.vars[col]) : ''
}

function same(user: string, expected: string, isOutput: boolean): boolean {
  if (isOutput) return user.replace(/\s+/g, ' ').trim() === expected.replace(/\s+/g, ' ').trim()
  const u = Number(user.trim().replace(',', '.'))
  const e = Number(expected)
  return user.trim() !== '' && Number.isFinite(u) && Number.isFinite(e) ? Math.abs(u - e) < 1e-6 : user.trim() === expected.trim()
}

interface ModeProps {
  mode: 'fill' | 'watch'
  lines: string[]
  run: RunResult | null
  parseError: string | null
  parseErrorLine: number
  prog: Program | null
  askConds: boolean
  setAskConds: (v: boolean) => void
}

function TraceMode({ mode, lines, run, parseError, parseErrorLine, prog, askConds, setAskConds }: ModeProps) {
  const steps = run?.steps ?? []
  const cols = prog?.vars ?? []
  // Fill mode: which rows the student must answer. Reads come from the inputs; blank writes and (unless asked) tests are filled in.
  const asks = (s: Step): boolean => s.kind === 'assign' || s.kind === 'swap' || (s.kind === 'write' && (s.value as string).trim() !== '') || (s.kind === 'cond' && askConds)
  const [rows, setRows] = useState<RowState[]>([])
  const [answer, setAnswer] = useState<Record<string, string>>({})
  const [wrong, setWrong] = useState(false)
  const [pos, setPos] = useState(0) // watch mode: steps shown
  const [playing, setPlaying] = useState(false)
  const activeRef = useRef<HTMLTableRowElement>(null)
  const firstInput = useRef<HTMLInputElement>(null)
  const tries = useRef(0) // wrong tries on the active row

  // Fill mode: complete the rows that need no answer, up to the next one that does.
  const done = rows.length
  useEffect(() => {
    if (mode !== 'fill' || done >= steps.length || asks(steps[done])) return
    let i = done
    const add: RowState[] = []
    while (i < steps.length && !asks(steps[i])) { add.push({ status: 'auto', tries: 0 }); i++ }
    setRows((r) => [...r, ...add])
  }, [done, steps, mode]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { activeRef.current?.scrollIntoView({ block: 'nearest' }); firstInput.current?.focus() }, [done, pos])

  useEffect(() => {
    if (!playing) return
    if (pos >= steps.length) { setPlaying(false); return }
    const t = setTimeout(() => setPos((p) => p + 1), 650)
    return () => clearTimeout(t)
  }, [playing, pos, steps.length])

  if (parseError) {
    return (
      <>
        <Listing lines={lines} current={parseErrorLine} error />
        <div className="tr-error"><Icon name="warning" size={15} /> {parseError}. Click <b>Edit</b> to correct the pseudocode.</div>
      </>
    )
  }

  const shown = mode === 'fill' ? done : pos
  const active = mode === 'fill' && done < steps.length ? steps[done] : null
  const current = active ? active.line : shown > 0 ? steps[shown - 1].line : 0
  const finished = shown >= steps.length
  const mistakes = rows.reduce((n, r) => n + r.tries, 0)
  const revealed = rows.filter((r) => r.status === 'shown').length
  const asked = rows.filter((r) => r.status !== 'auto').length

  const check = (): void => {
    if (!active) return
    const want = active.kind === 'cond' ? null : active.kind === 'write' ? [['$out', active.value as string]] : active.names.map((n) => [n, fmtVal(active.vars[n])])
    const ok = want ? want.every(([c, v]) => same(answer[c] ?? '', v, c === '$out')) : false
    if (ok) next('ok')
    else miss()
  }
  const miss = (): void => {
    setWrong(true)
    tries.current++
    setTimeout(() => setWrong(false), 450)
  }
  const next = (status: 'ok' | 'shown'): void => {
    const n = tries.current // read now: the updater runs later, after the reset below
    setRows((r) => [...r, { status, tries: n }])
    tries.current = 0
    setAnswer({})
  }
  const pickCond = (v: boolean): void => { if (active && active.value === v) next('ok'); else miss() }
  const finishAll = (): void => setRows((r) => [...r, ...steps.slice(r.length).map((s, i) => ({ status: i === 0 || asks(s) ? 'shown' as const : 'auto' as const, tries: i === 0 ? tries.current : 0 }))])

  const firstCol = active ? (active.kind === 'write' ? '$out' : active.names[0]) : ''
  const inputCell = (col: string): ReactNode => (
    <input ref={col === firstCol ? firstInput : undefined} className={`tr-cell-input ${wrong ? 'wrong' : ''}`} value={answer[col] ?? ''}
      onChange={(e) => setAnswer((a) => ({ ...a, [col]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') check() }}
      placeholder={col === '$out' ? 'printed' : col} spellCheck={false} />
  )

  const cur = shown > 0 ? steps[shown - 1] : null

  return (
    <>
      <Listing lines={lines} current={current} />
      <div className="tr-controls">
        {mode === 'watch' ? (
          <>
            <button className="btn small" onClick={() => { setPlaying(false); setPos(0) }} disabled={pos === 0} title="Back to the start">⏮</button>
            <button className="btn small" onClick={() => { setPlaying(false); setPos((p) => Math.max(0, p - 1)) }} disabled={pos === 0} title="One step back">◀</button>
            <button className="btn small primary tr-play" onClick={() => { if (finished) setPos(0); setPlaying((p) => !p) }}>{playing ? 'Pause' : finished ? 'Replay' : 'Play'}</button>
            <button className="btn small" onClick={() => { setPlaying(false); setPos((p) => Math.min(steps.length, p + 1)) }} disabled={finished} title="One step forward">▶</button>
            <button className="btn small" onClick={() => { setPlaying(false); setPos(steps.length) }} disabled={finished} title="To the end">⏭</button>
            <input type="range" className="tr-range" min={0} max={steps.length} value={pos} onChange={(e) => { setPlaying(false); setPos(Number(e.target.value)) }} />
            <span className="muted small">{pos} / {steps.length}</span>
          </>
        ) : (
          <>
            <label className="tr-check"><input type="checkbox" checked={askConds} onChange={(e) => setAskConds(e.target.checked)} /> Ask me the tests too (true / false)</label>
            <div className="grow" />
            <span className="muted small">{Math.min(done, steps.length)} / {steps.length} rows{mistakes ? ` · ${mistakes} wrong` : ''}{revealed ? ` · ${revealed} shown` : ''}</span>
            {!finished && <button className="btn small ghost" onClick={finishAll} title="Fill in the rest of the table">Fill in the rest</button>}
            {done > 0 && <button className="btn small ghost" onClick={() => { setRows([]); setAnswer({}); tries.current = 0 }}>Restart</button>}
          </>
        )}
      </div>

      <div className="tr-table-wrap">
        <table className="tr-table">
          <thead>
            <tr>
              <th className="tr-n">Line</th>
              <th className="tr-what">Step</th>
              {cols.map((c) => <th key={c}>{c}</th>)}
              <th>Output</th>
            </tr>
          </thead>
          <tbody>
            {steps.slice(0, shown).map((s, i) => {
              const r = mode === 'fill' ? rows[i] : undefined
              return (
                <tr key={i} className={`${s.kind} ${r?.status ?? ''} ${mode === 'watch' && i === shown - 1 ? 'now' : ''}`}>
                  <td className="tr-n">{s.line}</td>
                  <td className="tr-what">{s.kind === 'cond' ? <>{s.text} <span className={`tr-bool ${s.value ? 'yes' : 'no'}`}>{s.value ? 'true' : 'false'}</span></> : s.text}</td>
                  {cols.map((c) => <td key={c} className={s.names.includes(c) ? 'chg' : ''}>{changed(s, c)}</td>)}
                  <td className="tr-out">{s.kind === 'write' ? <span className="tr-printed">{(s.value as string).replace(/ /g, '␣')}</span> : ''}
                    {r?.status === 'shown' && <span className="tr-tag" title="Shown, not answered">shown</span>}
                    {r?.status === 'ok' && r.tries > 0 && <span className="tr-tag bad" title="Wrong tries before the right answer">{r.tries}×</span>}
                  </td>
                </tr>
              )
            })}
            {active && (
              <tr ref={activeRef} className={`active ${active.kind}`}>
                <td className="tr-n">{active.line}</td>
                <td className="tr-what">
                  {active.kind === 'cond' ? (
                    <span className="tr-cond-q">{active.text} ?
                      <button className={`btn small ${wrong ? 'shake' : ''}`} onClick={() => pickCond(true)}>true</button>
                      <button className="btn small" onClick={() => pickCond(false)}>false</button>
                    </span>
                  ) : active.text}
                </td>
                {cols.map((c) => <td key={c}>{(active.kind === 'assign' || active.kind === 'swap') && active.names.includes(c) ? inputCell(c) : ''}</td>)}
                <td className="tr-out">
                  {active.kind === 'write' && inputCell('$out')}
                  <span className="tr-row-btns">
                    {active.kind !== 'cond' && <button className="btn small primary" onClick={check}>Check</button>}
                    <button className="btn small ghost" onClick={() => next('shown')} title="Show this row's answer">Show</button>
                  </span>
                </td>
              </tr>
            )}
            {finished && run?.error && (
              <tr className="tr-err-row"><td className="tr-n">{run.errorLine || ''}</td><td colSpan={cols.length + 2}><Icon name="warning" size={13} /> {run.error}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {mode === 'watch' && cur && !finished && (
        <div className="tr-vars">
          {cols.map((c) => <span key={c} className={cur.names.includes(c) ? 'chg' : ''}><b>{c}</b> = {c in cur.vars ? fmtVal(cur.vars[c]) : '—'}</span>)}
        </div>
      )}

      <div className={`tr-output ${finished ? 'final' : ''}`}>
        <span className="tr-output-label">{finished ? 'Printed' : 'Printed so far'}</span>
        <pre>{(cur?.out ?? '') || <span className="muted">nothing yet</span>}</pre>
      </div>

      {mode === 'fill' && finished && steps.length > 0 && (
        <div className={`tr-summary ${mistakes || revealed ? '' : 'perfect'}`}>
          {asked === 0 ? 'Every row was filled in for you.' : mistakes === 0 && revealed === 0 ? `All ${asked} rows right on the first try.` : `${asked} rows: ${asked - revealed - rows.filter((r) => r.status === 'ok' && r.tries > 0).length} right first time, ${rows.filter((r) => r.status === 'ok' && r.tries > 0).length} after a wrong try, ${revealed} shown.`}
          <button className="btn small" onClick={() => { setRows([]); setAnswer({}); tries.current = 0 }}>Again</button>
        </div>
      )}
    </>
  )
}

function Listing({ lines, current, error }: { lines: string[]; current: number; error?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.querySelector('.cur')?.scrollIntoView({ block: 'nearest' }) }, [current])
  return (
    <div className="tr-listing" ref={ref}>
      {lines.map((l, i) => (
        <div key={i} className={`tr-line ${current === i + 1 ? (error ? 'cur err' : 'cur') : ''}`}>
          <span className="tr-ln">{i + 1}</span>
          <span className="tr-src">{l || ' '}</span>
        </div>
      ))}
    </div>
  )
}

/** The card's Trace tab: the AI lifts the pseudocode out of the statement once, then everything runs locally. */
export function CardTracer({ card, onError }: { card: Card; onError: (e: unknown) => void }) {
  const [trace, setTrace] = useState<CardTrace | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async (redo: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setTrace(await api.trace.card(card.id, redo))
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void load(false) }, [card.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (busy && !trace) return <section className="muted"><span className="spinner" /> Reading the pseudocode from the statement…</section>
  if (error && !trace) return <section><div className="tr-error"><Icon name="warning" size={15} /> {error}</div><button className="btn" onClick={() => load(false)}>Try again</button></section>
  if (!trace) return null

  const redo = (
    <button className="btn small ghost" disabled={busy} onClick={() => { if (!trace.edited || confirm('Replace your corrected pseudocode with a fresh reading of the statement?')) void load(true) }}
      title="Read the pseudocode from the statement again (AI)">
      {busy ? <span className="spinner" /> : <Icon name="sparkles" size={13} />} Read again
    </button>
  )
  return (
    <>
      <div className="muted small tr-intro">Trace the algorithm the way the exam expects: one row per step. Type the new value of each variable (or what gets printed) and press Enter.</div>
      <Tracer code={trace.code} inputs={trace.inputs} extra={redo}
        onCode={(c) => { setTrace({ ...trace, code: c, edited: 1 }); api.trace.save(card.id, c).catch(onError) }} />
    </>
  )
}
