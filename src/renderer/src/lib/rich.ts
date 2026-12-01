import katex from 'katex'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/core'
import hljsCpp from 'highlight.js/lib/languages/cpp'
import 'highlight.js/styles/atom-one-dark.css'

hljs.registerLanguage('cpp', hljsCpp)
const CPP_LANGS = new Set(['cpp', 'c++', 'c', 'cc', 'cxx', 'h', 'hpp'])

marked.setOptions({ gfm: true, breaks: true })

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// ---------------------------------------------------------------------------------------------
// Math rendering with copy support
// ---------------------------------------------------------------------------------------------

const toHex = (s: string): string => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('')
const fromHex = (h: string): string => new TextDecoder().decode(new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16))))

/**
 * Matrix environments, with their \left( ... \right) wrapper when both sides are present
 * (e.g. \left(\begin{array}{cc}..\end{array}\right)).
 */
const MATRIX_RE =
  /(\\left\s*(?:\(|\[|\\\{|\||\\lvert|\\vert|\\lVert)\s*)?\\begin\{(pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|matrix|smallmatrix|array)\}([\s\S]*?)\\end\{\2\}(\s*\\right\s*(?:\)|\]|\\\}|\||\\rvert|\\vert|\\rVert))?/g

/**
 * Tags every matrix in a formula with \htmlData{mx=<hex of its LaTeX>}, so each one can be copied on
 * its own (click it), even when several share one equation.
 */
function tagMatrices(src: string): string {
  return src.replace(MATRIX_RE, (whole, left: string | undefined, env: string, _body: string, right: string | undefined) => {
    if (left && !right) {
      // \left( without a matching \right) here: keep the \left outside so the pair stays balanced.
      const inner = whole.slice(left.length)
      return `${left}\\htmlData{mx=${toHex(inner.trim())}}{${inner}}`
    }
    void env
    return `\\htmlData{mx=${toHex(whole.trim())}}{${whole}}`
  })
}

function tex(src: string, display: boolean): string {
  const opts = {
    displayMode: display, throwOnError: false, strict: 'ignore' as const, output: 'htmlAndMathml' as const,
    trust: (ctx: { command: string }) => ctx.command === '\\htmlData'
  }
  let html: string
  try {
    html = katex.renderToString(tagMatrices(src), opts)
  } catch {
    try {
      html = katex.renderToString(src, opts)
    } catch {
      return `<code>${escapeHtml(src)}</code>`
    }
  }
  // data-tex keeps the clean source for copying (see the copy handler below).
  return `<span class="math" data-tex="${escapeHtml(src)}" data-display="${display ? 1 : 0}">${html}</span>`
}

/** Puts LaTeX on the clipboard: raw for math fields (MathLive reads application/x-latex), $..$ for text boxes. */
export function copyLatex(latex: string, display = false): void {
  const onCopy = (e: ClipboardEvent): void => {
    e.clipboardData?.setData('text/plain', display ? `$$${latex}$$` : `$${latex}$`)
    e.clipboardData?.setData('application/x-latex', latex)
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  document.addEventListener('copy', onCopy, { capture: true, once: true })
  document.execCommand('copy')
  document.removeEventListener('copy', onCopy, { capture: true })
}

export const matrixLatex = (el: Element): string | null => {
  const hex = el.closest('[data-mx]')?.getAttribute('data-mx')
  return hex ? fromHex(hex) : null
}

/**
 * Copying a selection that touches rendered math gives the LaTeX source instead of KaTeX's flattened
 * text (a 3x3 matrix would otherwise come out column by column: "2a−1 0 0 2 −1 2 1 −a 2a").
 * Partly selected formulas are copied whole.
 */
function onDocumentCopy(e: ClipboardEvent): void {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !e.clipboardData) return
  const range = sel.getRangeAt(0).cloneRange()
  const mathOf = (n: Node | null): Element | null => (n instanceof Element ? n : n?.parentElement ?? null)?.closest('.math') ?? null
  const startMath = mathOf(range.startContainer)
  const endMath = mathOf(range.endContainer)
  if (startMath) range.setStartBefore(startMath)
  if (endMath) range.setEndAfter(endMath)
  const frag = range.cloneContents()
  const maths = [...frag.querySelectorAll('.math')]
  if (!maths.length) return
  for (const m of maths) {
    const src = m.getAttribute('data-tex') ?? ''
    m.replaceWith(document.createTextNode(m.getAttribute('data-display') === '1' ? `$$${src}$$` : `$${src}$`))
  }
  const text = (frag.textContent ?? '').replace(/​/g, '')
  e.clipboardData.setData('text/plain', text)
  // A single formula on its own also goes out as raw LaTeX for math fields.
  if (maths.length === 1 && text.trim().replace(/^\$+|\$+$/g, '') === (maths[0].getAttribute('data-tex') ?? '').trim()) {
    e.clipboardData.setData('application/x-latex', maths[0].getAttribute('data-tex') ?? '')
  }
  e.preventDefault()
}
document.addEventListener('copy', onDocumentCopy)

/**
 * Markdown + LaTeX ($..$, $$..$$, \(..\), \[..\]) + ```mermaid blocks + ![[file|width]] embeds -> safe HTML.
 * `images` maps a file name to its absolute path (diagrams the tutor wrote).
 */
export function renderRich(text: string, images: string[] = []): string {
  const slots: string[] = []
  const put = (html: string): string => `\u0000${slots.push(html) - 1}\u0000`
  let s = text ?? ''

  // 1. code (so $ inside code is not math)
  s = s.replace(/```(\w*)[^\n]*\n([\s\S]*?)```/g, (_m, lang: string, code: string) =>
    lang === 'mermaid'
      ? put(`<div class="mermaid-block" data-src="${escapeHtml(encodeURIComponent(code))}"></div>`)
      : CPP_LANGS.has(lang.toLowerCase())
        ? put(`<pre class="hljs code-block"><code>${hljs.highlight(code, { language: 'cpp' }).value}</code></pre>`)
        : put(`<pre><code>${escapeHtml(code)}</code></pre>`)
  )
  s = s.replace(/`([^`\n]+)`/g, (_m, code: string) => put(`<code>${escapeHtml(code)}</code>`))

  // 2. math
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, m: string) => put(tex(m.trim(), true)))
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, m: string) => put(tex(m.trim(), true)))
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_m, m: string) => put(tex(m.trim(), false)))
  s = s.replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_m, pre: string, m: string) => pre + put(tex(m, false)))

  // 3. Obsidian-style embeds written by the tutor: ![[viz-x.svg|500]]
  s = s.replace(/!\[\[([^\]|]+)(?:\|(\d+))?\]\]/g, (_m, name: string, width?: string) => {
    const path = images.find((p) => p.replace(/\\/g, '/').split('/').pop() === name.trim())
    if (!path) return put(`<span class="muted">[diagram ${escapeHtml(name)}]</span>`)
    return put(`<img class="viz" src="${window.api.fileUrl(path)}" style="max-width:${width ? Number(width) : 500}px" alt="${escapeHtml(name)}" />`)
  })

  // 4. markdown, then restore slots, then sanitize
  let html = marked.parse(s, { async: false }) as string
  for (let i = 0; i < 3 && html.includes('\u0000'); i++) html = html.replace(/\u0000(\d+)\u0000/g, (_m, i2: string) => slots[Number(i2)])
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ['data-src', 'target'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|study-file|data|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i
  })
}

/** Names of images already embedded in the text, so the rest can be appended below. */
export function embeddedNames(text: string): Set<string> {
  return new Set([...(text ?? '').matchAll(/!\[\[([^\]|]+)/g)].map((m) => m[1].trim()))
}

let mermaidReady: Promise<typeof import('mermaid').default> | null = null
let mermaidId = 0
export async function renderMermaidIn(root: HTMLElement): Promise<void> {
  const blocks = root.querySelectorAll<HTMLElement>('.mermaid-block:not([data-done])')
  if (!blocks.length) return
  mermaidReady ??= import('mermaid').then((m) => {
    m.default.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict' })
    return m.default
  })
  const mermaid = await mermaidReady
  for (const b of blocks) {
    b.dataset.done = '1'
    const src = decodeURIComponent(b.dataset.src ?? '')
    try {
      const { svg } = await mermaid.render(`mmd-${++mermaidId}`, src)
      b.innerHTML = svg
    } catch {
      b.innerHTML = `<pre><code>${escapeHtml(src)}</code></pre>`
    }
  }
}
