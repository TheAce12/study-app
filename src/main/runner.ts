/**
 * Compiles and runs the student's C++ with the installed g++ (MSYS2 / MinGW).
 *
 * - Programs are linked statically so they run without the compiler's DLLs on PATH.
 * - Each distinct source is compiled once into run/<hash>/ and reused (running tests is then fast).
 * - Input comes from stdin, or from a named file (BAC problems often read "bac.txt"/"bac.in").
 * - A time limit kills runaway programs (the whole process tree), and output is capped.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { CompilerStatus, RunResult, TestCase, TestResult } from '@shared/types'

const FLAGS = ['-std=c++17', '-O2', '-Wall', '-static']
const OUTPUT_LIMIT = 256 * 1024

let runRoot = ''
let override = '' // Settings > g++ path
let cached: CompilerStatus | null = null

export function initRunner(dataDir: string, gppPath: string): void {
  runRoot = join(dataDir, 'run')
  mkdirSync(runRoot, { recursive: true })
  setCompilerPath(gppPath)
  pruneOldBuilds()
}

export function setCompilerPath(p: string): void {
  if (p !== override) cached = null
  override = p.trim()
}

/** Finds g++: the Settings override, then PATH, then the usual MSYS2/MinGW folders. */
export function compilerStatus(): CompilerStatus {
  if (cached) return cached
  const candidates: string[] = []
  if (override) candidates.push(override)
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['g++'], { encoding: 'utf8', windowsHide: true })
    candidates.push(...found.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
  } catch {
    /* not on PATH */
  }
  candidates.push('C:\\msys64\\ucrt64\\bin\\g++.exe', 'C:\\msys64\\mingw64\\bin\\g++.exe', 'C:\\msys64\\clang64\\bin\\g++.exe', 'C:\\MinGW\\bin\\g++.exe', 'C:\\TDM-GCC-64\\bin\\g++.exe')
  for (const c of candidates) {
    if (!existsSync(c)) continue
    try {
      const v = execFileSync(c, ['--version'], { encoding: 'utf8', windowsHide: true, env: envFor(c) }).split(/\r?\n/)[0]
      cached = { found: true, path: c, version: v, flags: FLAGS.join(' ') }
      return cached
    } catch {
      /* try the next one */
    }
  }
  cached = { found: false, path: '', version: '', flags: FLAGS.join(' ') }
  return cached
}

/** The compiler's own folder goes first on PATH: g++ needs its helper programs and DLLs. */
function envFor(gpp: string): NodeJS.ProcessEnv {
  const sep = process.platform === 'win32' ? ';' : ':'
  return { ...process.env, PATH: `${dirname(gpp)}${sep}${process.env.PATH ?? ''}` }
}

interface Proc { stdout: string; stderr: string; code: number | null; timedOut: boolean; ms: number; truncated: boolean }

function run(cmd: string, args: string[], opts: { cwd: string; input?: string; timeoutMs: number; env?: NodeJS.ProcessEnv }): Promise<Proc> {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, windowsHide: true })
    let stdout = ''
    let stderr = ''
    let truncated = false
    let timedOut = false
    const take = (cur: string, d: Buffer): string => {
      if (cur.length >= OUTPUT_LIMIT) { truncated = true; return cur }
      const next = cur + d.toString('utf8')
      if (next.length > OUTPUT_LIMIT) { truncated = true; return next.slice(0, OUTPUT_LIMIT) }
      return next
    }
    child.stdout.on('data', (d: Buffer) => (stdout = take(stdout, d)))
    child.stderr.on('data', (d: Buffer) => (stderr = take(stderr, d)))
    const timer = setTimeout(() => {
      timedOut = true
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      else child.kill('SIGKILL')
    }, opts.timeoutMs)
    child.on('error', (e) => { stderr += String(e.message) })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ stdout, stderr, code, timedOut, ms: Date.now() - started, truncated })
    })
    child.stdin.on('error', () => {}) // the program may exit without reading its input
    child.stdin.end(opts.input ?? '')
  })
}

/** Compiles once per distinct source; returns the build folder and compiler messages. */
async function build(code: string): Promise<{ ok: boolean; dir: string; exe: string; messages: string; ms: number }> {
  const c = compilerStatus()
  if (!c.found) throw new Error('g++ was not found. Install MinGW-w64 / MSYS2 (or set the path to g++.exe in Settings).')
  const hash = createHash('sha256').update(c.path + FLAGS.join(' ') + code).digest('hex').slice(0, 16)
  const dir = join(runRoot, hash)
  const exe = join(dir, process.platform === 'win32' ? 'main.exe' : 'main')
  const log = join(dir, 'compile.log')
  if (existsSync(exe)) return { ok: true, dir, exe, messages: existsSync(log) ? readLog(log) : '', ms: 0 }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'main.cpp'), code)
  const r = await run(c.path, [...FLAGS, '-o', exe, 'main.cpp'], { cwd: dir, timeoutMs: 60_000, env: envFor(c.path) })
  const messages = (r.stderr + r.stdout).replace(/\r/g, '')
  writeFileSync(log, messages)
  return { ok: r.code === 0 && existsSync(exe), dir, exe, messages: r.timedOut ? messages + '\nCompilation took longer than 60 s and was stopped.' : messages, ms: r.ms }
}

function readLog(p: string): string {
  try { return readFileSync(p, 'utf8') } catch { return '' }
}

export interface RunOptions { code: string; input: string; inputFile?: string; timeoutMs?: number }

export async function runCode(o: RunOptions): Promise<RunResult> {
  const b = await build(o.code)
  if (!b.ok) return { compiled: false, compileMessages: b.messages, compileMs: b.ms, stdout: '', stderr: '', exitCode: null, timedOut: false, runMs: 0, truncated: false }
  // A fresh working folder per run, so a test's input file never leaks into the next run.
  const work = join(b.dir, `w${Date.now()}${Math.random().toString(36).slice(2, 6)}`)
  mkdirSync(work)
  const file = o.inputFile?.trim() ? basename(o.inputFile.trim()) : ''
  if (file) writeFileSync(join(work, file), o.input)
  const r = await run(b.exe, [], { cwd: work, input: file ? '' : o.input, timeoutMs: o.timeoutMs ?? 5000 })
  rmSync(work, { recursive: true, force: true })
  return {
    compiled: true, compileMessages: b.messages, compileMs: b.ms,
    stdout: r.stdout, stderr: r.stderr, exitCode: r.code, timedOut: r.timedOut, runMs: r.ms, truncated: r.truncated
  }
}

/** Output comparison the way judges usually do it: ignore trailing spaces and trailing blank lines. */
const norm = (s: string): string => s.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '')

export async function runTests(code: string, tests: TestCase[], inputFile: string): Promise<TestResult[]> {
  const out: TestResult[] = []
  for (const t of tests) {
    const r = await runCode({ code, input: t.input, inputFile })
    if (!r.compiled) return tests.map((tc) => ({ input: tc.input, expected: tc.output, actual: '', passed: false, error: 'Compilation failed', run: r }))
    const passed = !r.timedOut && r.exitCode === 0 && norm(r.stdout) === norm(t.output)
    out.push({
      input: t.input, expected: t.output, actual: r.stdout, passed, run: r,
      error: r.timedOut ? 'Time limit exceeded (5 s)' : r.exitCode !== 0 ? `Exited with code ${r.exitCode}` : null
    })
  }
  return out
}

/** Keeps the build cache small: builds older than 7 days are removed at startup. */
function pruneOldBuilds(): void {
  try {
    const cutoff = Date.now() - 7 * 86400_000
    for (const d of readdirSync(runRoot)) {
      const p = join(runRoot, d)
      if (statSync(p).mtimeMs < cutoff) rmSync(p, { recursive: true, force: true })
    }
  } catch {
    /* best effort */
  }
}
