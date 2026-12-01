import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { cpp } from '@codemirror/lang-cpp'
import { oneDark } from '@codemirror/theme-one-dark'

export interface CodeEditorHandle {
  /** Moves the cursor to a 1-based line (used when clicking a compiler error). */
  gotoLine(line: number, col?: number): void
  focus(): void
}

interface Props {
  value: string
  onChange: (code: string) => void
  onRun?: () => void
  height?: number
}

/** A VS Code-like C++ editor: One Dark colours, line numbers, bracket matching, auto-indent, Tab, Ctrl+Enter = run. */
export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor({ value, onChange, onRun, height = 360 }, ref) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const cb = useRef({ onChange, onRun })
  cb.current = { onChange, onRun }

  useEffect(() => {
    if (!host.current) return
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          keymap.of([
            { key: 'Mod-Enter', run: () => { cb.current.onRun?.(); return true } },
            indentWithTab
          ]),
          basicSetup,
          cpp(),
          oneDark,
          EditorView.theme({
            '&': { height: `${height}px`, fontSize: '14px', borderRadius: '8px' },
            '.cm-scroller': { fontFamily: "'Cascadia Code', Consolas, 'Courier New', monospace", lineHeight: '1.5' }
          }),
          EditorView.updateListener.of((u) => { if (u.docChanged) cb.current.onChange(u.state.doc.toString()) })
        ]
      })
    })
    view.current = v
    return () => v.destroy()
  }, [height]) // eslint-disable-line react-hooks/exhaustive-deps

  // Outside changes (reset to the starter code, another card) replace the document.
  useEffect(() => {
    const v = view.current
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } })
  }, [value])

  useImperativeHandle(ref, () => ({
    gotoLine(line: number, col = 1) {
      const v = view.current
      if (!v) return
      const l = v.state.doc.line(Math.max(1, Math.min(line, v.state.doc.lines)))
      const pos = Math.min(l.from + Math.max(0, col - 1), l.to)
      v.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
      v.focus()
    },
    focus() { view.current?.focus() }
  }))

  return <div ref={host} className="code-editor" />
})
