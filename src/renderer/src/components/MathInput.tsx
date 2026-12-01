import { useEffect, useRef, useState } from 'react'
import type { MathfieldElement } from 'mathlive'
import { Rich } from './Rich'

interface MathFieldProps {
  value: string
  onChange: (latex: string) => void
  onEnter?: () => void
  placeholder?: string
  autoFocus?: boolean
}

/** A MathLive math-field. The virtual keyboard (fractions, radicals, exponents, Greek, ...) opens on focus. */
export function MathField({ value, onChange, onEnter, placeholder, autoFocus }: MathFieldProps) {
  const ref = useRef<MathfieldElement>(null)
  const cb = useRef({ onChange, onEnter })
  cb.current = { onChange, onEnter }

  useEffect(() => {
    const mf = ref.current
    if (!mf) return
    mf.mathVirtualKeyboardPolicy = 'manual'
    mf.smartFence = true
    if (placeholder) mf.placeholder = placeholder
    const onInput = (): void => cb.current.onChange(mf.value)
    const onFocus = (): void => window.mathVirtualKeyboard.show()
    const onBlur = (): void => window.mathVirtualKeyboard.hide()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' && !e.shiftKey && cb.current.onEnter) {
        e.preventDefault()
        cb.current.onEnter()
      }
    }
    mf.addEventListener('input', onInput)
    mf.addEventListener('focusin', onFocus)
    mf.addEventListener('focusout', onBlur)
    mf.addEventListener('keydown', onKey, { capture: true })
    if (autoFocus) setTimeout(() => mf.focus(), 30)
    return () => {
      mf.removeEventListener('input', onInput)
      mf.removeEventListener('focusin', onFocus)
      mf.removeEventListener('focusout', onBlur)
      mf.removeEventListener('keydown', onKey, { capture: true })
    }
  }, [placeholder, autoFocus])

  useEffect(() => {
    const mf = ref.current
    if (mf && mf.value !== value) mf.value = value
  }, [value])

  return <math-field ref={ref as never} class="mf" />
}

interface MathTextProps {
  value: string
  onChange: (v: string) => void
  onSubmit?: () => void
  placeholder?: string
  rows?: number
  preview?: boolean
  disabled?: boolean
}

/**
 * Mixed text + inline math. Text goes in the textarea; the "∑ Math" button (or Ctrl+M) opens a
 * math-field with the virtual keyboard and inserts the result as $...$ at the cursor.
 */
export function MathTextInput({ value, onChange, onSubmit, placeholder, rows = 3, preview = true, disabled }: MathTextProps) {
  const ta = useRef<HTMLTextAreaElement>(null)
  const [mathOpen, setMathOpen] = useState(false)
  const [latex, setLatex] = useState('')
  const caret = useRef<number | null>(null)

  const openMath = (): void => {
    caret.current = ta.current?.selectionStart ?? value.length
    setLatex('')
    setMathOpen(true)
  }
  const insert = (): void => {
    if (latex.trim()) {
      const at = caret.current ?? value.length
      const before = value.slice(0, at)
      const after = value.slice(at)
      const pad = before && !/\s$/.test(before) ? ' ' : ''
      const ins = `${pad}$${latex.trim()}$ `
      onChange(before + ins + after)
      caret.current = at + ins.length
    }
    setMathOpen(false)
    window.mathVirtualKeyboard.hide()
    setTimeout(() => {
      ta.current?.focus()
      if (caret.current != null) ta.current?.setSelectionRange(caret.current, caret.current)
    }, 20)
  }

  return (
    <div className="mathtext">
      <div className="mathtext-row">
        <textarea
          ref={ta}
          rows={rows}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
              e.preventDefault()
              openMath()
            } else if (e.key === 'Enter' && !e.shiftKey && onSubmit) {
              e.preventDefault()
              onSubmit()
            }
          }}
        />
        <div className="mathtext-buttons">
          <button type="button" className="btn small" title="Insert math (Ctrl+M)" onClick={openMath} disabled={disabled}>
            ∑ Math
          </button>
          {onSubmit && (
            <button type="button" className="btn small primary" onClick={onSubmit} disabled={disabled || !value.trim()}>
              Send
            </button>
          )}
        </div>
      </div>
      {mathOpen && (
        <div className="math-popover">
          <MathField value={latex} onChange={setLatex} onEnter={insert} autoFocus placeholder="\text{type math}" />
          <button className="btn small primary" onClick={insert}>Insert</button>
          <button className="btn small" onClick={() => { setMathOpen(false); window.mathVirtualKeyboard.hide() }}>Cancel</button>
        </div>
      )}
      {preview && /\$/.test(value) && (
        <div className="mathtext-preview">
          <Rich text={value} />
        </div>
      )}
    </div>
  )
}
