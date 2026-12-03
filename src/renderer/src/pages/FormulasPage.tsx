import { useEffect, useRef, useState } from 'react'
import type { FormulaSheet, Subject } from '@shared/types'
import { useLive } from '@/lib/hooks'
import { api } from '@/lib/api'
import { Rich } from '@/components/Rich'
import { Icon } from '@/components/Icon'

/** One formula sheet per subject, pulled from its cards by the AI; editable, exportable to Markdown or PDF. */
export function FormulasPage({ onError }: { onError: (e: unknown) => void }) {
  const [subjects] = useLive(() => window.api.listSubjects(), [], [] as Subject[])
  const [subjectId, setSubjectId] = useState<number | null>(null)
  const [sheet, setSheet] = useState<FormulaSheet | null>(null)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<'' | 'update' | 'pdf'>('')
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Start on the subject with the most cards.
  useEffect(() => {
    if (subjectId !== null || !subjects.length) return
    Promise.all(subjects.map((s) => api.formulas.get(s.id).then((x) => [s.id, x.pending + x.card_ids.length] as const)))
      .then((counts) => setSubjectId(counts.sort((a, b) => b[1] - a[1])[0][0]))
      .catch(() => setSubjectId(subjects[0].id))
  }, [subjects, subjectId])
  useEffect(() => {
    if (subjectId === null) return
    setEditing(false)
    api.formulas.get(subjectId).then((s) => { setSheet(s); setText(s.content) }).catch(onError)
  }, [subjectId]) // eslint-disable-line react-hooks/exhaustive-deps

  const update = async (): Promise<void> => {
    if (subjectId === null) return
    setBusy('update')
    try {
      const s = await api.formulas.update(subjectId)
      setSheet(s)
      setText(s.content)
    } catch (e) {
      onError(e)
    } finally {
      setBusy('')
    }
  }
  const edit = (v: string): void => {
    setText(v)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { if (subjectId !== null) void api.formulas.save(subjectId, v) }, 500)
  }
  const pdf = async (): Promise<void> => {
    setEditing(false)
    setBusy('pdf')
    document.body.classList.add('printing')
    try {
      await new Promise((r) => setTimeout(r, 300)) // let KaTeX lay out in the print styles
      await api.printPdf(`Formule ${sheet?.subject ?? ''}.pdf`)
    } catch (e) {
      onError(e)
    } finally {
      document.body.classList.remove('printing')
      setBusy('')
    }
  }

  return (
    <div className="page formulas-page">
      <h2>Formulas</h2>
      <p className="muted page-sub">The formulas, properties and definitions your cards use, gathered into one sheet per subject. Edit it freely: updates only add.</p>
      <div className="row">
        <div className="seg">
          {subjects.map((s) => <button key={s.id} className={s.id === subjectId ? 'on' : ''} onClick={() => setSubjectId(s.id)}>{s.name}</button>)}
        </div>
        <div className="grow" />
        {sheet && (
          <>
            <button className="btn small" onClick={update} disabled={!!busy || !sheet.pending} title={sheet.pending ? '' : 'No new cards with solutions or explanations in this subject'}>
              {busy === 'update' ? <><span className="spinner" /> Reading cards…</> : <><Icon name="sparkles" size={14} /> {sheet.content ? `Update from cards${sheet.pending ? ` (${sheet.pending} new)` : ''}` : 'Build from cards'}</>}
            </button>
            <button className="btn small" onClick={() => setEditing(!editing)} disabled={!!busy}>{editing ? 'Done' : 'Edit'}</button>
            <button className="btn small" disabled={!text.trim()} onClick={() => api.saveText(`Formule ${sheet.subject}.md`, `# Formule – ${sheet.subject}\n\n${text}`)}>Export .md</button>
            <button className="btn small" disabled={!text.trim() || !!busy} onClick={pdf}>{busy === 'pdf' ? <><span className="spinner" /> PDF…</> : 'Export PDF'}</button>
          </>
        )}
      </div>
      {sheet && (
        editing ? (
          <div className="formula-edit">
            <textarea value={text} onChange={(e) => edit(e.target.value)} spellCheck={false} />
            <div className="formula-sheet"><Rich text={text} /></div>
          </div>
        ) : text.trim() ? (
          <div className="formula-sheet print-area">
            <h1 className="print-only">Formule – {sheet.subject}</h1>
            <Rich text={text} />
          </div>
        ) : (
          <div className="empty muted">No sheet yet for {sheet.subject}. {sheet.pending ? '“Build from cards” reads the solutions and explanations of its cards and lists every formula they use.' : 'This subject has no cards with solutions or explanations yet.'}</div>
        )
      )}
    </div>
  )
}
