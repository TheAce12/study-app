import { useEffect, useRef, useState } from 'react'
import type { CompilerStatus, RunResult, TestCase, TestResult } from '@shared/types'
import { CodeEditor, type CodeEditorHandle } from './CodeEditor'
import { Icon } from './Icon'

interface Props {
  code: string
  onCode: (code: string) => void
  tests?: TestCase[] | null
  /** File the program reads (e.g. bac.txt); '' = keyboard. Editable. */
  inputFile?: string | null
  starter?: string | null
  onCheck?: (code: string) => Promise<void>
  height?: number
}

interface Diagnostic { line: number; col: number; kind: 'error' | 'warning' | 'note'; text: string }

/** g++ messages like "main.cpp:7:5: error: expected ';' before 'return'". */
function parseDiagnostics(messages: string): Diagnostic[] {
  const out: Diagnostic[] = []
  for (const m of messages.matchAll(/main\.cpp:(\d+):(\d+):\s+(error|warning|note):\s+(.*)/g)) {
    out.push({ line: Number(m[1]), col: Number(m[2]), kind: m[3] as Diagnostic['kind'], text: m[4] })
  }
  return out
}

let compilerCache: CompilerStatus | null = null

/** Editor + input + output + tests: a small C++ IDE wired to the local g++. */
export function CodeWorkspace({ code, onCode, tests, inputFile, starter, onCheck, height }: Props) {
  const editor = useRef<CodeEditorHandle>(null)
  const [input, setInput] = useState(tests?.[0]?.input ?? '')
  const [file, setFile] = useState(inputFile ?? '')
  const [busy, setBusy] = useState<'run' | 'tests' | 'check' | null>(null)
  const [result, setResult] = useState<RunResult | null>(null)
  const [testResults, setTestResults] = useState<TestResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [compiler, setCompiler] = useState<CompilerStatus | null>(compilerCache)

  useEffect(() => {
    if (!compilerCache) window.api.compilerStatus().then((c) => { compilerCache = c; setCompiler(c) })
  }, [])
  useEffect(() => setFile(inputFile ?? ''), [inputFile])

  const run = async (): Promise<void> => {
    if (busy) return
    setBusy('run'); setError(null); setTestResults(null)
    try {
      setResult(await window.api.runCode(code, input, file))
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(null)
    }
  }
  const runAllTests = async (): Promise<void> => {
    if (busy || !tests?.length) return
    setBusy('tests'); setError(null)
    try {
      const r = await window.api.runTests(code, tests, file)
      setTestResults(r)
      setResult(r[0]?.run ?? null)
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(null)
    }
  }
  const check = async (): Promise<void> => {
    if (busy || !onCheck || !code.trim()) return
    setBusy('check')
    try { await onCheck(code) } finally { setBusy(null) }
  }

  const diags = result ? parseDiagnostics(result.compileMessages) : []
  const passed = testResults?.filter((t) => t.passed).length ?? 0

  return (
    <div className="ide">
      <div className="ide-toolbar">
        <button className="btn small run-btn" onClick={run} disabled={!!busy} title="Compile and run (Ctrl+Enter)">
          {busy === 'run' ? <span className="spinner" /> : <Icon name="play" size={13} />} Run
        </button>
        {!!tests?.length && (
          <button className="btn small" onClick={runAllTests} disabled={!!busy} title="Run the statement's examples and compare the output">
            {busy === 'tests' ? <span className="spinner" /> : '✓'} Run tests ({tests.length})
          </button>
        )}
        {onCheck && (
          <button className="btn small primary" onClick={check} disabled={!!busy || !code.trim()} title="The AI reviews your code without giving the solution away">
            {busy === 'check' ? <><span className="spinner" /> Checking…</> : 'Check with AI'}
          </button>
        )}
        {starter && (
          <button className="btn small ghost" onClick={() => { if (confirm('Replace your code with the starter template?')) onCode(starter) }}>Reset</button>
        )}
        <div className="grow" />
        <span className="ide-compiler small" title={compiler?.path}>
          {compiler ? (compiler.found ? `g++ ${compiler.version.match(/\d+\.\d+\.\d+/)?.[0] ?? ''} · C++17` : 'g++ not found (see Settings)') : '…'}
        </span>
      </div>

      <CodeEditor ref={editor} value={code} onChange={onCode} onRun={run} height={height} />

      <div className="ide-io">
        <div className="ide-pane">
          <div className="ide-pane-head">
            <span>Input</span>
            <input className="ide-file" value={file} onChange={(e) => setFile(e.target.value)} placeholder="keyboard (stdin)" title="File name the program reads, e.g. bac.txt. Empty = keyboard." />
          </div>
          <textarea className="ide-text" value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false}
            placeholder={file ? `contents of ${file}` : 'what the program reads with cin'} />
        </div>
        <div className="ide-pane">
          <div className="ide-pane-head">
            <span>Output</span>
            {result?.compiled && (
              <span className={`small ${result.timedOut || result.exitCode !== 0 ? 'err' : 'muted'}`}>
                {result.timedOut ? 'stopped: time limit (5 s)' : `exit ${result.exitCode} · ${result.runMs} ms`}{result.compileMs ? ` · compiled in ${(result.compileMs / 1000).toFixed(1)} s` : ''}
              </span>
            )}
          </div>
          <div className="ide-out">
            {error && <div className="err">{error}</div>}
            {busy === 'run' && !result && <span className="muted">Compiling…</span>}
            {result && !result.compiled && <div className="err">Compilation failed</div>}
            {diags.map((d, i) => (
              <div key={i} className={`diag ${d.kind}`} onClick={() => editor.current?.gotoLine(d.line, d.col)} title="Go to this line">
                <span className="diag-pos">{d.line}:{d.col}</span> <span className="diag-kind">{d.kind}</span> {d.text}
              </div>
            ))}
            {result && !result.compiled && !diags.length && <pre>{result.compileMessages}</pre>}
            {result?.compiled && <pre className="stdout">{result.stdout}{result.truncated ? '\n… (output cut at 256 KB)' : ''}</pre>}
            {result?.compiled && result.stderr && <pre className="stderr">{result.stderr}</pre>}
          </div>
        </div>
      </div>

      {testResults && (
        <div className="ide-tests">
          <div className={`ide-tests-head ${passed === testResults.length ? 'ok-text' : 'err'}`}>
            Tests: {passed} / {testResults.length} passed
          </div>
          {testResults.map((t, i) => (
            <div key={i} className={`test ${t.passed ? 'pass' : 'fail'}`}>
              <div className="test-head">{t.passed ? '✓' : '✗'} Test {i + 1}{t.error ? ` · ${t.error}` : ''}</div>
              {!t.passed && (
                <div className="test-grid">
                  <div><div className="test-label">Input</div><pre>{t.input}</pre></div>
                  <div><div className="test-label">Expected</div><pre>{t.expected}</pre></div>
                  <div><div className="test-label">Your output</div><pre>{t.actual}</pre></div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
