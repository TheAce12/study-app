import { useEffect, useRef, useState } from 'react'
import type { TraceInput } from '@shared/types'
import { Tracer } from '@/components/Tracer'
import { AlgoViz } from '@/components/AlgoViz'
import { Icon } from '@/components/Icon'
import { api } from '@/lib/api'

/** BAC-style practice programs for the trace table (Subiectul II style). */
const SAMPLES: { name: string; code: string; inputs: TraceInput[] }[] = [
  {
    name: 'Suma cifrelor pare',
    code: `citește n (număr natural)
s←0
┌cât timp n>0 execută
│ c←n%10
│┌dacă c%2=0 atunci
││ s←s+c
│└■
│ n←[n/10]
└■
scrie s`,
    inputs: [{ label: 'exemplu', values: '52864' }]
  },
  {
    name: 'Oglinditul unui număr',
    code: `citește n (număr natural)
og ← 0
cât timp n ≠ 0 execută
    og ← og * 10 + n % 10
    n ← [n / 10]
scrie og`,
    inputs: [{ label: 'exemplu', values: '1203' }]
  },
  {
    name: 'Cmmdc prin scăderi repetate',
    code: `citește a, b (numere naturale nenule)
cât timp a ≠ b execută
    dacă a > b atunci
        a ← a - b
    altfel
        b ← b - a
scrie a`,
    inputs: [{ label: 'a)', values: '24 18' }, { label: 'b)', values: '7 35' }]
  },
  {
    name: 'Număr prim',
    code: `citește n (număr natural, n ≥ 2)
p ← 1
pentru d ← 2, [n / 2] execută
    dacă n % d = 0 atunci
        p ← 0
scrie p`,
    inputs: [{ label: 'a)', values: '15' }, { label: 'b)', values: '13' }]
  },
  {
    name: 'Repetă până când',
    code: `citește x (număr natural)
k ← 0
repetă
    x ← [x / 2]
    k ← k + 1
până când x = 0
scrie k`,
    inputs: [{ label: 'exemplu', values: '37' }]
  },
  {
    name: 'Pentru cu pas negativ',
    code: `citește a, b (numere naturale, a < b)
┌pentru i←b,a,-1 execută
│┌dacă i%3=0 sau i%5=0 atunci
││ scrie i,' '
│└■
└■`,
    inputs: [{ label: 'exemplu', values: '4 16' }]
  }
]

export function AlgorithmsPage({ onError }: { onError: (e: unknown) => void }) {
  const [tab, setTab] = useState<'trace' | 'viz'>('trace')
  const [code, setCode] = useState<string | null>(null)
  const [inputs, setInputs] = useState<TraceInput[]>([])
  const [cleaning, setCleaning] = useState(false)
  const [version, setVersion] = useState(0) // remounts the tracer when a new program is loaded
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    window.api.getSettings().then((s) => {
      setCode(s.trace_code ?? SAMPLES[0].code)
      try { setInputs(s.trace_inputs ? JSON.parse(s.trace_inputs) : SAMPLES[0].inputs) } catch { setInputs([]) }
    })
  }, [])

  const load = (c: string, i: TraceInput[]): void => {
    setCode(c)
    setInputs(i)
    setVersion((v) => v + 1)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      window.api.setSetting('trace_code', c)
      window.api.setSetting('trace_inputs', JSON.stringify(i))
    }, 300)
  }

  const cleanUp = async (): Promise<void> => {
    if (!code?.trim()) return
    setCleaning(true)
    try {
      const r = await api.trace.cleanUp(code)
      load(r.code, r.inputs.length ? r.inputs : inputs)
    } catch (e) {
      onError(e)
    } finally {
      setCleaning(false)
    }
  }

  return (
    <div className="page">
      <div className="row">
        <h2>Algorithms</h2>
        <div className="seg">
          <button className={tab === 'trace' ? 'on' : ''} onClick={() => setTab('trace')}>Trace table</button>
          <button className={tab === 'viz' ? 'on' : ''} onClick={() => setTab('viz')}>Visualize</button>
        </div>
        <div className="grow" />
        {tab === 'trace' ? (
          <>
            <select className="small-input" value="" onChange={(e) => { const s = SAMPLES[Number(e.target.value)]; if (s) load(s.code, s.inputs) }}>
              <option value="">Load an example…</option>
              {SAMPLES.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}
            </select>
            <button className="btn small" onClick={() => load('', [])}>New</button>
            <button className="btn small" onClick={cleanUp} disabled={cleaning || !code?.trim()} title="Pasted from a PDF and the layout broke? The AI rewrites it in clean notation, without changing the algorithm.">
              {cleaning ? <><span className="spinner" /> Cleaning up…</> : <><Icon name="sparkles" size={13} /> Clean up with AI</>}
            </button>
          </>
        ) : <span className="muted small">← → step · Space plays</span>}
      </div>

      {tab === 'trace' ? (
        code !== null && (
          <>
            <p className="muted small tr-intro">
              Type or paste BAC pseudocode (box lines ┌ │ └■ or indentation both work), give the inputs, then fill in the trace table one row at a time.
              Exercises with pseudocode also get a <b>Trace</b> tab on their card.
            </p>
            <Tracer key={version} code={code} inputs={inputs} startEditing={!code.trim()} onCode={(c) => load(c, inputs)} />
          </>
        )
      ) : <AlgoViz />}
    </div>
  )
}
