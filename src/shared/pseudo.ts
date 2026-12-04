/**
 * BAC pseudocode: parser, step-by-step interpreter and C++ translation.
 *
 * Accepts the exam's notation as printed (box-drawing block lines ┌ │ └■) or as plain indentation, with or
 * without diacritics: citește, scrie, ←, dacă … atunci … altfel, cât timp … execută, pentru i←a,b[,pas] execută,
 * repetă … până când, execută … cât timp, x↔y, [x] (integer part), %, ≠ ≤ ≥, și, sau, not, |x|, √x.
 * The interpreter is deterministic, so a trace table can be checked exactly (no AI involved).
 */

export type Val = number | boolean | string

export type Expr =
  | { t: 'num'; v: number; real: boolean }
  | { t: 'str'; v: string }
  | { t: 'var'; name: string }
  | { t: 'un'; op: 'neg' | 'not' | 'floor' | 'abs' | 'sqrt'; e: Expr }
  | { t: 'bin'; op: string; a: Expr; b: Expr }

export type Stmt =
  | { t: 'read'; line: number; vars: string[] }
  | { t: 'write'; line: number; items: Expr[] }
  | { t: 'assign'; line: number; name: string; e: Expr; src: string }
  | { t: 'swap'; line: number; a: string; b: string }
  | { t: 'if'; line: number; cond: Expr; src: string; then: Stmt[]; else: Stmt[] | null }
  | { t: 'while'; line: number; cond: Expr; src: string; body: Stmt[] }
  | { t: 'for'; line: number; name: string; from: Expr; to: Expr; step: Expr | null; toSrc: string; body: Stmt[] }
  | { t: 'until'; line: number; body: Stmt[]; cond: Expr; src: string; condLine: number }
  | { t: 'dowhile'; line: number; body: Stmt[]; cond: Expr; src: string; condLine: number }

export interface Program {
  body: Stmt[]
  /** The source lines as given (line numbers in steps are 1-based indexes into this). */
  lines: string[]
  /** Variables in order of first appearance. */
  vars: string[]
  /** Variables read as real numbers ("citește x (număr real)"). */
  realVars: string[]
}

export class PseudoError extends Error {
  line: number
  constructor(message: string, line: number) {
    super(line ? `Line ${line}: ${message}` : message)
    this.line = line
  }
}

// ---------------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------------

/** Lower case without diacritics, one character for one character (so indexes match the original). */
export function fold(s: string): string {
  let out = ''
  for (const ch of s) out += ch.length === 1 ? (ch.normalize('NFD')[0] ?? ch).toLowerCase() : ch
  return out
}

interface Line { n: number; ind: number; text: string; key: string; close: boolean; realRead: boolean }

const BOX_PREFIX = /^[\s│┃|┌┍┎┏└┕┖┗├┝╎■▪]*/
const NOTE_WORDS = /\b(numar|numere|natural|naturale|intreg|intregi|real|reale|nenul|nenule|cifra|cifre|valori|valoare|pozitiv|pozitive)\b/

function splitLines(src: string): Line[] {
  const raw = src.replace(/\r/g, '').replace(/\t/g, '    ').split('\n')
  const box = /[│┃┌└]/.test(src)
  const out: Line[] = []
  raw.forEach((r, i) => {
    const prefix = BOX_PREFIX.exec(r)![0]
    let text = r.slice(prefix.length).replace(/\/\/.*$/, '').replace(/[■▪]\s*$/, '').trim()
    let realRead = false
    text = text.replace(/\(([^()]*)\)/g, (m, inner: string) => {
      const k = fold(inner)
      if (!NOTE_WORDS.test(k)) return m
      if (/\breal/.test(k)) realRead = true
      return ''
    }).trim()
    const key = fold(text)
    const close = (box && /[└┕┖┗]/.test(prefix) && !text) || /^(sfarsit|sf\.?|end)\b/.test(key) || (!text && /■/.test(r))
    if (!text && !close) return
    const ind = box ? [...prefix].filter((c) => '│┃|├┝╎'.includes(c)).length : prefix.length - prefix.trimStart().length
    out.push({ n: i + 1, ind, text, key, close, realRead })
  })
  return out
}

// ---------------------------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------------------------

type Tok = { k: 'num'; v: number; real: boolean } | { k: 'str'; v: string } | { k: 'id'; v: string; key: string } | { k: 'op'; v: string }

const OPS = ['<->', '<=>', '<=', '>=', '!=', '<>', '==', '&&', '||', '<-', ':=', '≤', '≥', '≠', '←', '↔', '=', '<', '>', '+', '-', '−', '*', '×', '·', '/', '÷', '%', '(', ')', '[', ']', '|', '√', ',', '!']
const OP_ALIAS: Record<string, string> = { '<=': '≤', '>=': '≥', '!=': '≠', '<>': '≠', '==': '=', '−': '-', '×': '*', '·': '*', '÷': '/', '&&': 'si', '||': 'sau', '!': 'not', '<-': '←', ':=': '←', '<->': '↔', '<=>': '↔' }
const QUOTES: Record<string, string> = { "'": "'’", '‘': "'’", '’': "'’", '"': '"”“', '“': '"”', '”': '"”', '„': '"”“' }

function tokenize(s: string, line: number): Tok[] {
  const toks: Tok[] = []
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (/\s/.test(c)) { i++; continue }
    if (/\d/.test(c)) {
      const m = /^\d+(\.\d+)?/.exec(s.slice(i))!
      toks.push({ k: 'num', v: Number(m[0]), real: !!m[1] })
      i += m[0].length
      continue
    }
    if (QUOTES[c]) {
      const end = QUOTES[c]
      let j = i + 1
      while (j < s.length && !end.includes(s[j])) j++
      if (j >= s.length) throw new PseudoError(`a text in quotes is not closed: ${s.slice(i)}`, line)
      toks.push({ k: 'str', v: s.slice(i + 1, j) })
      i = j + 1
      continue
    }
    const id = /^[A-Za-z_À-ɏ][A-Za-z0-9_À-ɏ]*/.exec(s.slice(i))
    if (id) {
      toks.push({ k: 'id', v: id[0], key: fold(id[0]) })
      i += id[0].length
      continue
    }
    const op = OPS.find((o) => s.startsWith(o, i))
    if (!op) throw new PseudoError(`unexpected character “${c}”`, line)
    toks.push({ k: 'op', v: OP_ALIAS[op] ?? op })
    i += op.length
  }
  return toks
}

class ExprParser {
  private i = 0
  private toks: Tok[]
  private line: number
  private src: string
  constructor(toks: Tok[], line: number, src: string) {
    this.toks = toks
    this.line = line
    this.src = src
  }

  static parse(src: string, line: number): Expr {
    const p = new ExprParser(tokenize(src, line), line, src)
    const e = p.or()
    if (p.i < p.toks.length) p.fail()
    return e
  }

  private peek(): Tok | undefined { return this.toks[this.i] }
  private isOp(v: string): boolean { const t = this.peek(); return !!t && t.k === 'op' && t.v === v }
  private isWord(...w: string[]): boolean { const t = this.peek(); return !!t && t.k === 'id' && w.includes(t.key) }
  private fail(): never {
    const t = this.peek()
    throw new PseudoError(t ? `I can't read the expression “${this.src}” (stuck at “${'v' in t ? t.v : ''}”)` : `the expression “${this.src}” ends too early`, this.line)
  }
  private expectOp(v: string): void { if (!this.isOp(v)) this.fail(); this.i++ }

  or(): Expr {
    let a = this.and()
    while (this.isWord('sau') || this.isOp('sau')) { this.i++; a = { t: 'bin', op: 'sau', a, b: this.and() } }
    return a
  }
  private and(): Expr {
    let a = this.not()
    while (this.isWord('si') || this.isOp('si')) { this.i++; a = { t: 'bin', op: 'si', a, b: this.not() } }
    return a
  }
  private not(): Expr {
    if (this.isWord('not', 'non') || this.isOp('not')) { this.i++; return { t: 'un', op: 'not', e: this.not() } }
    return this.cmp()
  }
  private cmp(): Expr {
    const a = this.add()
    const t = this.peek()
    if (t && t.k === 'op' && ['=', '≠', '<', '≤', '>', '≥'].includes(t.v)) { this.i++; return { t: 'bin', op: t.v, a, b: this.add() } }
    return a
  }
  private add(): Expr {
    let a = this.mul()
    for (;;) {
      if (this.isOp('+') || this.isOp('-')) { const op = (this.toks[this.i++] as { v: string }).v; a = { t: 'bin', op, a, b: this.mul() } }
      else return a
    }
  }
  private mul(): Expr {
    let a = this.unary()
    for (;;) {
      if (this.isOp('*') || this.isOp('/') || this.isOp('%')) { const op = (this.toks[this.i++] as { v: string }).v; a = { t: 'bin', op, a, b: this.unary() } }
      else if (this.isWord('mod', 'div')) { const op = (this.toks[this.i++] as { key: string }).key === 'mod' ? '%' : 'div'; a = { t: 'bin', op, a, b: this.unary() } }
      else return a
    }
  }
  private unary(): Expr {
    if (this.isOp('-')) { this.i++; return { t: 'un', op: 'neg', e: this.unary() } }
    if (this.isOp('+')) { this.i++; return this.unary() }
    if (this.isOp('√')) { this.i++; return { t: 'un', op: 'sqrt', e: this.unary() } }
    return this.primary()
  }
  private primary(): Expr {
    const t = this.peek()
    if (!t) this.fail()
    if (t.k === 'num') { this.i++; return { t: 'num', v: t.v, real: t.real } }
    if (t.k === 'str') { this.i++; return { t: 'str', v: t.v } }
    if (t.k === 'id') {
      this.i++
      if ((t.key === 'abs' || t.key === 'sqrt' || t.key === 'radical') && this.isOp('(')) {
        this.i++
        const e = this.or()
        this.expectOp(')')
        return { t: 'un', op: t.key === 'abs' ? 'abs' : 'sqrt', e }
      }
      return { t: 'var', name: t.v }
    }
    if (t.v === '(') { this.i++; const e = this.or(); this.expectOp(')'); return e }
    if (t.v === '[') { this.i++; const e = this.or(); this.expectOp(']'); return { t: 'un', op: 'floor', e } }
    if (t.v === '|') { this.i++; const e = this.add(); this.expectOp('|'); return { t: 'un', op: 'abs', e } }
    return this.fail()
  }
}

/** Splits on a separator outside quotes, parentheses and brackets. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let cur = ''
  for (const ch of s) {
    if (quote) { if (QUOTES[quote]?.includes(ch)) quote = ''; cur += ch; continue }
    if (QUOTES[ch]) { quote = ch; cur += ch; continue }
    if (ch === '(' || ch === '[') depth++
    if (ch === ')' || ch === ']') depth--
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out.map((x) => x.trim())
}

/** Position of the assignment / swap arrow outside quotes, or -1. */
function findArrow(s: string, arrows: string[]): [number, string] {
  let quote = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quote) { if (QUOTES[quote]?.includes(ch)) quote = ''; continue }
    if (QUOTES[ch]) { quote = ch; continue }
    for (const a of arrows) if (s.startsWith(a, i)) return [i, a]
  }
  return [-1, '']
}

// ---------------------------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------------------------

const IDENT = /^[A-Za-z_À-ɏ][A-Za-z0-9_À-ɏ]*$/

class Parser {
  i = 0
  vars: string[] = []
  realVars: string[] = []
  private ls: Line[]
  constructor(ls: Line[]) {
    this.ls = ls
  }

  private note(name: string, line: number): string {
    if (!IDENT.test(name)) throw new PseudoError(`“${name}” is not a variable name`, line)
    if (!this.vars.includes(name)) this.vars.push(name)
    return name
  }

  /** Statements of a block whose header is at indentation `parent` (-1 = the whole program). */
  body(parent: number): Stmt[] {
    const out: Stmt[] = []
    while (this.i < this.ls.length) {
      const l = this.ls[this.i]
      if (l.close) {
        if (parent >= 0 && l.ind >= parent) { this.i++; return out }
        if (parent < 0) { this.i++; continue } // stray closer at top level
        return out
      }
      if (parent >= 0 && /^(altfel|pana\s+cand)\b/.test(l.key) && l.ind >= parent) return out
      if (parent >= 0 && /^cat\s+timp\b/.test(l.key) && !/\bexecuta\b/.test(l.key) && l.ind >= parent) return out
      if (l.ind <= parent) return out
      out.push(...this.statement())
    }
    return out
  }

  /** One source line (may hold several statements separated by ";" or a block header). */
  private statement(): Stmt[] {
    const l = this.ls[this.i++]
    const { key, text, n } = l
    const at = (re: RegExp): string[] | null => {
      const m = re.exec(key)
      if (!m) return null
      return (m.indices ?? []).map((ix) => (ix ? text.slice(ix[0], ix[1]).trim() : ''))
    }
    let m: string[] | null
    const inlineOr = (rest: string, ind: number): Stmt[] => (rest ? this.simpleList(rest, n) : this.body(ind))

    if ((m = at(/^daca\s+(.*?)(?:\s+atunci\b\s*(.*))?$/d))) {
      const cond = ExprParser.parse(m[1], n)
      const thenBody = inlineOr(m[2], l.ind)
      let elseBody: Stmt[] | null = null
      const nx = this.ls[this.i]
      if (nx && !nx.close && /^altfel\b/.test(nx.key) && nx.ind >= l.ind) {
        this.i++
        const r = nx.text.slice(/^altfel\s*/.exec(nx.key)![0].length).trim()
        if (/^daca\b/.test(fold(r))) {
          // "altfel dacă …": an if inside the else branch, at the same level.
          this.ls.splice(this.i, 0, { ...nx, text: r, key: fold(r) })
          elseBody = this.statement()
        } else elseBody = inlineOr(r, l.ind)
      }
      return [{ t: 'if', line: n, cond, src: m[1], then: thenBody, else: elseBody }]
    }
    if ((m = at(/^cat\s+timp\s+(.*?)\s+executa\b\s*(.*)$/d))) {
      return [{ t: 'while', line: n, cond: ExprParser.parse(m[1], n), src: m[1], body: inlineOr(m[2], l.ind) }]
    }
    if ((m = at(/^pentru\s+(.*?)\s+executa\b\s*(.*)$/d))) {
      const [ai, arrow] = findArrow(m[1], ['←', '<-', ':=', '='])
      if (ai < 0) throw new PseudoError(`write the loop as “pentru i←a,b execută”`, n)
      const name = this.note(m[1].slice(0, ai).trim(), n)
      const parts = splitTop(m[1].slice(ai + arrow.length), ',')
      if (parts.length < 2 || parts.length > 3) throw new PseudoError('a “pentru” loop needs a start and an end value: pentru i←a,b', n)
      const body = inlineOr(m[2], l.ind)
      return [{ t: 'for', line: n, name, from: ExprParser.parse(parts[0], n), to: ExprParser.parse(parts[1], n), step: parts[2] ? ExprParser.parse(parts[2], n) : null, toSrc: parts[1], body }]
    }
    if ((m = at(/^repeta\b\s*(.*)$/d))) {
      const body = m[1] ? this.simpleList(m[1], n) : this.body(l.ind)
      const end = this.ls[this.i]
      if (!end || !/^pana\s+cand\b/.test(end.key)) throw new PseudoError('“repetă” needs a matching “până când …”', n)
      this.i++
      const src = end.text.slice(/^pana\s+cand\s*/.exec(end.key)![0].length).trim()
      return [{ t: 'until', line: n, body, cond: ExprParser.parse(src, end.n), src, condLine: end.n }]
    }
    if ((m = at(/^executa\b\s*(.*)$/d))) {
      const body = m[1] ? this.simpleList(m[1], n) : this.body(l.ind)
      const end = this.ls[this.i]
      if (!end || !/^cat\s+timp\b/.test(end.key)) throw new PseudoError('“execută” needs a matching “cât timp …” at its end', n)
      this.i++
      const src = end.text.slice(/^cat\s+timp\s*/.exec(end.key)![0].length).trim()
      return [{ t: 'dowhile', line: n, body, cond: ExprParser.parse(src, end.n), src, condLine: end.n }]
    }
    if (/^altfel\b/.test(key)) throw new PseudoError('“altfel” without a “dacă” before it', n)
    if (/^pana\s+cand\b/.test(key)) throw new PseudoError('“până când” without a “repetă” before it', n)
    const stmts = this.simpleList(text, n)
    if (l.realRead) for (const s of stmts) if (s.t === 'read') for (const v of s.vars) if (!this.realVars.includes(v)) this.realVars.push(v)
    return stmts
  }

  private blockHeader(key: string): boolean { return /^(daca|cat\s+timp|pentru|repeta|executa)\b/.test(key) }

  private simpleList(text: string, n: number): Stmt[] {
    return splitTop(text, ';').filter(Boolean).map((s) => this.simple(s, n))
  }

  private simple(s: string, n: number): Stmt {
    const key = fold(s)
    let m: RegExpExecArray | null
    if ((m = /^citeste\b\s*/.exec(key))) {
      const vars = splitTop(s.slice(m[0].length), ',').filter(Boolean).map((v) => this.note(v, n))
      if (!vars.length) throw new PseudoError('“citește” needs at least one variable', n)
      return { t: 'read', line: n, vars }
    }
    if ((m = /^(scrie|afiseaza)\b\s*/.exec(key))) {
      const items = splitTop(s.slice(m[0].length), ',').filter(Boolean).map((e) => ExprParser.parse(e, n))
      return { t: 'write', line: n, items }
    }
    if (this.blockHeader(key)) throw new PseudoError(`a block (“${s}”) can't follow other statements on the same line`, n)
    const [si, sa] = findArrow(s, ['↔', '<->', '<=>'])
    if (si >= 0) return { t: 'swap', line: n, a: this.note(s.slice(0, si).trim(), n), b: this.note(s.slice(si + sa.length).trim(), n) }
    const [ai, arrow] = findArrow(s, ['←', '<-', ':='])
    if (ai >= 0) {
      const name = this.note(s.slice(0, ai).trim(), n)
      const src = s.slice(ai + arrow.length).trim()
      return { t: 'assign', line: n, name, e: ExprParser.parse(src, n), src }
    }
    throw new PseudoError(`I don't understand “${s}”`, n)
  }
}

export function parsePseudo(src: string): Program {
  const p = new Parser(splitLines(src))
  const body = p.body(-1)
  if (!body.length) throw new PseudoError('there is no pseudocode to run', 0)
  return { body, lines: src.replace(/\r/g, '').split('\n'), vars: p.vars, realVars: p.realVars }
}

// ---------------------------------------------------------------------------------------------
// Interpreter
// ---------------------------------------------------------------------------------------------

export interface Step {
  /** 1-based source line. */
  line: number
  kind: 'read' | 'assign' | 'write' | 'cond' | 'swap'
  /** Variable(s) changed by this step. */
  names: string[]
  /** New value (read/assign), the printed text (write) or the condition's value (cond). */
  value: Val
  /** What happens, e.g. "s ← s + i", "i ≤ n", "scrie s". */
  text: string
  /** All variables after the step. */
  vars: Record<string, Val>
  /** Everything printed so far. */
  out: string
}

export interface RunResult { steps: Step[]; output: string; error: string | null; errorLine: number }

export function fmtVal(v: Val | undefined): string {
  if (v === undefined) return ''
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'string') return v
  if (Number.isInteger(v)) return String(v)
  return String(Number.parseFloat(v.toFixed(6)))
}

export function parseInputs(s: string): number[] {
  return s.split(/[\s,;]+/).filter(Boolean).map((x) => {
    const v = Number(x)
    if (!Number.isFinite(v)) throw new PseudoError(`the input “${x}” is not a number`, 0)
    return v
  })
}

class Halt extends Error {}

export function runPseudo(prog: Program, inputs: number[], maxSteps = 3000): RunResult {
  const vars: Record<string, Val> = {}
  const steps: Step[] = []
  let out = ''
  let pos = 0

  const num = (v: Val, line: number): number => {
    if (typeof v === 'boolean') return v ? 1 : 0
    if (typeof v !== 'number') throw new PseudoError('text can only be printed, not used in a calculation', line)
    return v
  }
  const truthy = (v: Val): boolean => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : v !== '')
  const eq = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9

  const ev = (e: Expr, line: number): Val => {
    switch (e.t) {
      case 'num': return e.v
      case 'str': return e.v
      case 'var': {
        if (!(e.name in vars)) throw new PseudoError(`${e.name} is used before it gets a value`, line)
        return vars[e.name]
      }
      case 'un': {
        if (e.op === 'not') return !truthy(ev(e.e, line))
        const x = num(ev(e.e, line), line)
        if (e.op === 'neg') return -x
        if (e.op === 'floor') return Math.floor(x + 1e-12)
        if (e.op === 'abs') return Math.abs(x)
        if (x < 0) throw new PseudoError(`square root of a negative number (${fmtVal(x)})`, line)
        return Math.sqrt(x)
      }
      case 'bin': {
        if (e.op === 'si') return truthy(ev(e.a, line)) && truthy(ev(e.b, line))
        if (e.op === 'sau') return truthy(ev(e.a, line)) || truthy(ev(e.b, line))
        const a = num(ev(e.a, line), line)
        const b = num(ev(e.b, line), line)
        switch (e.op) {
          case '+': return a + b
          case '-': return a - b
          case '*': return a * b
          case '/': if (b === 0) throw new PseudoError('division by zero', line); return a / b
          case 'div': if (b === 0) throw new PseudoError('division by zero', line); return Math.trunc(a / b)
          case '%': if (b === 0) throw new PseudoError('remainder of a division by zero', line); return a % b
          case '=': return eq(a, b)
          case '≠': return !eq(a, b)
          case '<': return a < b && !eq(a, b)
          case '≤': return a < b || eq(a, b)
          case '>': return a > b && !eq(a, b)
          case '≥': return a > b || eq(a, b)
        }
        throw new PseudoError(`unknown operator ${e.op}`, line)
      }
    }
  }

  const push = (s: Omit<Step, 'vars' | 'out'>): void => {
    if (steps.length >= maxSteps) throw new Halt()
    steps.push({ ...s, vars: { ...vars }, out })
  }
  const cond = (e: Expr, src: string, line: number): boolean => {
    const v = truthy(ev(e, line))
    push({ line, kind: 'cond', names: [], value: v, text: src })
    return v
  }

  const exec = (list: Stmt[]): void => {
    for (const s of list) {
      switch (s.t) {
        case 'read':
          for (const v of s.vars) {
            if (pos >= inputs.length) throw new PseudoError(`no input value left to read into ${v} (give more inputs)`, s.line)
            vars[v] = inputs[pos++]
            push({ line: s.line, kind: 'read', names: [v], value: vars[v], text: `citește ${v}` })
          }
          break
        case 'write': {
          const txt = s.items.map((e) => { const v = ev(e, s.line); return typeof v === 'boolean' ? (v ? '1' : '0') : fmtVal(v) }).join('')
          out += txt
          push({ line: s.line, kind: 'write', names: [], value: txt, text: 'scrie' })
          break
        }
        case 'assign':
          vars[s.name] = num(ev(s.e, s.line), s.line)
          push({ line: s.line, kind: 'assign', names: [s.name], value: vars[s.name], text: `${s.name} ← ${s.src}` })
          break
        case 'swap': {
          for (const v of [s.a, s.b]) if (!(v in vars)) throw new PseudoError(`${v} is used before it gets a value`, s.line)
          const t = vars[s.a]; vars[s.a] = vars[s.b]; vars[s.b] = t
          push({ line: s.line, kind: 'swap', names: [s.a, s.b], value: vars[s.a], text: `${s.a} ↔ ${s.b}` })
          break
        }
        case 'if':
          if (cond(s.cond, s.src, s.line)) exec(s.then)
          else if (s.else) exec(s.else)
          break
        case 'while':
          while (cond(s.cond, s.src, s.line)) exec(s.body)
          break
        case 'for': {
          const from = num(ev(s.from, s.line), s.line)
          const to = num(ev(s.to, s.line), s.line)
          const step = s.step ? num(ev(s.step, s.line), s.line) : 1
          if (step === 0) throw new PseudoError('the step of a “pentru” loop is 0', s.line)
          vars[s.name] = from
          push({ line: s.line, kind: 'assign', names: [s.name], value: from, text: `${s.name} ← ${fmtVal(from)}` })
          const test = `${s.name} ${step > 0 ? '≤' : '≥'} ${s.toSrc}`
          for (;;) {
            const i = num(vars[s.name], s.line)
            const go = step > 0 ? i <= to + 1e-9 : i >= to - 1e-9
            push({ line: s.line, kind: 'cond', names: [], value: go, text: test })
            if (!go) break
            exec(s.body)
            vars[s.name] = num(vars[s.name], s.line) + step
            push({ line: s.line, kind: 'assign', names: [s.name], value: vars[s.name], text: `${s.name} ← ${s.name} ${step > 0 ? '+' : '-'} ${Math.abs(step)}` })
          }
          break
        }
        case 'until':
          do exec(s.body)
          while (!cond(s.cond, s.src, s.condLine))
          break
        case 'dowhile':
          do exec(s.body)
          while (cond(s.cond, s.src, s.condLine))
          break
      }
    }
  }

  try {
    exec(prog.body)
    return { steps, output: out, error: null, errorLine: 0 }
  } catch (e) {
    if (e instanceof Halt) return { steps, output: out, error: `Stopped after ${maxSteps} steps: the algorithm may never stop for these inputs.`, errorLine: 0 }
    if (e instanceof PseudoError) return { steps, output: out, error: e.message, errorLine: e.line }
    throw e
  }
}

// ---------------------------------------------------------------------------------------------
// C++ translation
// ---------------------------------------------------------------------------------------------

type Ty = 'int' | 'real' | 'bool' | 'str'
const PREC: Record<string, number> = { sau: 1, si: 2, '=': 3, '≠': 3, '<': 4, '≤': 4, '>': 4, '≥': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, div: 6 }
const CPP_OP: Record<string, string> = { sau: '||', si: '&&', '=': '==', '≠': '!=', '≤': '<=', '≥': '>=', div: '/' }
const NEGATE: Record<string, string> = { '=': '≠', '≠': '=', '<': '≥', '≥': '<', '>': '≤', '≤': '>' }

/** Translates the program to a C++ program a BAC grader would accept (int / double, cin / cout). */
export function toCpp(prog: Program): string {
  const real = new Set(prog.realVars)
  const ty = (e: Expr): Ty => {
    switch (e.t) {
      case 'num': return e.real ? 'real' : 'int'
      case 'str': return 'str'
      case 'var': return real.has(e.name) ? 'real' : 'int'
      case 'un': return e.op === 'not' ? 'bool' : e.op === 'floor' ? 'int' : e.op === 'sqrt' ? 'real' : ty(e.e)
      case 'bin':
        if (PREC[e.op] <= 4) return 'bool'
        if (e.op === '/') return 'real'
        if (e.op === 'div') return 'int'
        return ty(e.a) === 'real' || ty(e.b) === 'real' ? 'real' : 'int'
    }
  }
  // Real division or a real value spreads to the variables it is assigned to.
  const assigns: [string, Expr][] = []
  const walk = (list: Stmt[]): void => {
    for (const s of list) {
      if (s.t === 'assign') assigns.push([s.name, s.e])
      if (s.t === 'for') { assigns.push([s.name, s.from]); if (s.step) assigns.push([s.name, s.step]); walk(s.body) }
      if (s.t === 'if') { walk(s.then); if (s.else) walk(s.else) }
      if (s.t === 'while' || s.t === 'until' || s.t === 'dowhile') walk(s.body)
    }
  }
  walk(prog.body)
  for (let changed = true; changed;) {
    changed = false
    for (const [n, e] of assigns) if (!real.has(n) && ty(e) === 'real') { real.add(n); changed = true }
  }
  let needMath = false

  const ex = (e: Expr, parent = 0): string => {
    switch (e.t) {
      case 'num': return String(e.v)
      case 'str': return e.v.length === 1 ? `'${e.v === "'" ? "\\'" : e.v === '\\' ? '\\\\' : e.v}'` : JSON.stringify(e.v)
      case 'var': return e.name
      case 'un':
        if (e.op === 'neg') return `-${ex(e.e, 7)}`
        if (e.op === 'not') return `!(${ex(e.e)})`
        if (e.op === 'abs') { needMath = true; return `abs(${ex(e.e)})` }
        if (e.op === 'sqrt') { needMath = true; return `sqrt(${ex(e.e)})` }
        // [x]: integer part. [a/b] of whole numbers is C++'s integer division.
        if (e.e.t === 'bin' && e.e.op === '/' && ty(e.e.a) === 'int' && ty(e.e.b) === 'int') return wrap(`${ex(e.e.a, 6)} / ${ex(e.e.b, 7)}`, 6, parent)
        if (ty(e.e) === 'int') return ex(e.e, parent)
        needMath = true
        return `(int)floor(${ex(e.e)})`
      case 'bin': {
        const p = PREC[e.op]
        if (e.op === '/' && ty(e.a) === 'int' && ty(e.b) === 'int') return wrap(`1.0 * ${ex(e.a, 6)} / ${ex(e.b, 7)}`, 6, parent)
        if (e.op === '%' && (ty(e.a) === 'real' || ty(e.b) === 'real')) { needMath = true; return `fmod(${ex(e.a)}, ${ex(e.b)})` }
        return wrap(`${ex(e.a, p)} ${CPP_OP[e.op] ?? e.op} ${ex(e.b, p + 1)}`, p, parent)
      }
    }
  }
  const wrap = (s: string, p: number, parent: number): string => (p < parent ? `(${s})` : s)
  const negated = (e: Expr): string => (e.t === 'bin' && NEGATE[e.op] ? ex({ ...e, op: NEGATE[e.op] }) : e.t === 'un' && e.op === 'not' ? ex(e.e) : `!(${ex(e)})`)

  const lines: string[] = []
  const emit = (list: Stmt[], d: number): void => {
    const pad = '    '.repeat(d)
    for (const s of list) {
      switch (s.t) {
        case 'read': lines.push(`${pad}cin >> ${s.vars.join(' >> ')};`); break
        case 'write': lines.push(`${pad}cout << ${s.items.map((e) => ex(e, 5)).join(' << ')};`); break // << binds looser than + but tighter than comparisons
        case 'assign': lines.push(`${pad}${s.name} = ${ex(s.e)};`); break
        case 'swap': lines.push(`${pad}swap(${s.a}, ${s.b});`); break
        case 'if':
          lines.push(`${pad}if (${ex(s.cond)}) {`)
          emit(s.then, d + 1)
          if (s.else) { lines.push(`${pad}} else {`); emit(s.else, d + 1) }
          lines.push(`${pad}}`)
          break
        case 'while':
          lines.push(`${pad}while (${ex(s.cond)}) {`)
          emit(s.body, d + 1)
          lines.push(`${pad}}`)
          break
        case 'for': {
          const st = s.step ? (s.step.t === 'num' ? s.step.v : s.step.t === 'un' && s.step.op === 'neg' && s.step.e.t === 'num' ? -s.step.e.v : null) : 1
          const down = st !== null && st < 0
          const inc = st === 1 ? `${s.name}++` : st === -1 ? `${s.name}--` : st === null ? `${s.name} = ${s.name} + ${ex(s.step!, 5)}` : down ? `${s.name} -= ${-st}` : `${s.name} += ${st}`
          lines.push(`${pad}for (${s.name} = ${ex(s.from)}; ${s.name} ${down ? '>=' : '<='} ${ex(s.to, 5)}; ${inc}) {`)
          emit(s.body, d + 1)
          lines.push(`${pad}}`)
          break
        }
        case 'until':
          lines.push(`${pad}do {`)
          emit(s.body, d + 1)
          lines.push(`${pad}} while (${negated(s.cond)});`)
          break
        case 'dowhile':
          lines.push(`${pad}do {`)
          emit(s.body, d + 1)
          lines.push(`${pad}} while (${ex(s.cond)});`)
          break
      }
    }
  }
  emit(prog.body, 1)

  const ints = prog.vars.filter((v) => !real.has(v))
  const reals = prog.vars.filter((v) => real.has(v))
  const decl = [ints.length ? `    int ${ints.join(', ')};` : '', reals.length ? `    double ${reals.join(', ')};` : ''].filter(Boolean)
  return [
    '#include <iostream>',
    ...(needMath ? ['#include <cmath>'] : []),
    'using namespace std;',
    '',
    'int main() {',
    ...decl,
    ...lines,
    '    return 0;',
    '}',
    ''
  ].join('\n')
}

/** Whether a statement contains BAC pseudocode (an assignment arrow, or reading and writing). */
export function looksLikePseudocode(text: string): boolean {
  const k = fold(text)
  return /←/.test(text) || (/\bciteste\b/.test(k) && /\bscrie\b/.test(k)) || /\bcat\s+timp\b[^\n]*\bexecuta\b/.test(k)
}
