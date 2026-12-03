import { useEffect, useMemo, useRef } from 'react'
import type { MouseEvent } from 'react'
import { copyLatex, embeddedNames, matrixLatex, renderMermaidIn, renderRich } from '@/lib/rich'

interface Props {
  text: string
  images?: string[]
  className?: string
  inline?: boolean
  /** Click a matrix to copy it as LaTeX. Off in card tiles, where a click opens the card. */
  copyMatrices?: boolean
}

function flash(x: number, y: number, message: string): void {
  const el = document.createElement('div')
  el.className = 'copy-flash'
  el.textContent = message
  el.style.left = `${x}px`
  el.style.top = `${y}px`
  document.body.appendChild(el)
  setTimeout(() => el.remove(), 1200)
}

/** Renders Markdown + KaTeX + mermaid; tutor images not embedded in the text are shown after it. */
export function Rich({ text, images = [], className, inline, copyMatrices = true }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const hover = useRef<HTMLDivElement>(null)
  const html = useMemo(() => renderRich(text, images), [text, images])
  const extra = useMemo(() => {
    const used = embeddedNames(text)
    return images.filter((p) => !used.has(p.replace(/\\/g, '/').split('/').pop() ?? ''))
  }, [text, images])

  useEffect(() => {
    if (!ref.current) return
    renderMermaidIn(ref.current)
    if (copyMatrices) for (const m of ref.current.querySelectorAll('[data-mx]')) m.setAttribute('title', 'Click to copy this matrix')
  }, [html, copyMatrices])

  // KaTeX splits a tagged matrix into several spans (delimiters, columns), so one highlight box is drawn
  // around all of them instead of styling each span.
  const onMouseOver = (e: MouseEvent): void => {
    const box = hover.current
    const root = ref.current
    if (!copyMatrices || !box || !root) return
    const hex = (e.target as Element).closest('[data-mx]')?.getAttribute('data-mx')
    if (!hex) { box.style.display = 'none'; return }
    // KaTeX's outer spans are shorter than the rows they hold, so measure everything inside them too.
    const parts = [...root.querySelectorAll(`[data-mx="${hex}"]`)].flatMap((el) => [el, ...el.querySelectorAll('*')])
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
    if (!parts.length) return
    const base = root.getBoundingClientRect()
    const left = Math.min(...parts.map((r) => r.left)), top = Math.min(...parts.map((r) => r.top))
    const right = Math.max(...parts.map((r) => r.right)), bottom = Math.max(...parts.map((r) => r.bottom))
    Object.assign(box.style, { display: 'block', left: `${left - base.left - 3}px`, top: `${top - base.top - 3}px`, width: `${right - left + 6}px`, height: `${bottom - top + 6}px` })
  }
  const onMouseLeave = (): void => { if (hover.current) hover.current.style.display = 'none' }

  const onClick = (e: MouseEvent): void => {
    if (!copyMatrices) return
    const latex = matrixLatex(e.target as Element)
    if (!latex) return
    // A drag that selected text is a selection, not a click on the matrix.
    if (window.getSelection()?.isCollapsed === false) return
    e.stopPropagation()
    copyLatex(latex)
    flash(e.clientX, e.clientY, 'Matrix copied')
  }

  return (
    <div className={`rich ${inline ? 'rich-inline' : ''} ${copyMatrices ? 'copy-matrices' : ''} ${className ?? ''}`}>
      <div className="rich-body" ref={ref} onClick={onClick} onMouseOver={onMouseOver} onMouseLeave={onMouseLeave} dangerouslySetInnerHTML={{ __html: html }} />
      {copyMatrices && <div ref={hover} className="mx-hover" />}
      {extra.map((p) => (
        <img key={p} className="viz" src={window.api.fileUrl(p)} alt="picture" title="Click to open full size"
          onClick={() => window.api.openPath(p)} />
      ))}
    </div>
  )
}
