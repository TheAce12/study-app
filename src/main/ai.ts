/**
 * AI layer. Everything goes through the user's logged-in Claude Code (subscription auth, no API key).
 *
 * Primary engine: @anthropic-ai/claude-agent-sdk `query()`. It starts the Claude Code binary bundled
 * with the SDK, which reads the same OAuth login as the `claude` CLI (init reports apiKeySource "none").
 * Fallback engine: spawn the installed `claude -p --output-format json` headless. Used when the SDK
 * fails to start, or when the user picks "cli" in Settings.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { AiStatus } from '@shared/types'

type SdkModule = typeof import('@anthropic-ai/claude-agent-sdk')
let sdkPromise: Promise<SdkModule> | null = null
const loadSdk = (): Promise<SdkModule> => (sdkPromise ??= import('@anthropic-ai/claude-agent-sdk'))

export interface AiConfig {
  engine: 'auto' | 'sdk' | 'cli'
  model: string // '' = Claude Code default
  tutorModel: string
}

let config: AiConfig = { engine: 'auto', model: '', tutorModel: '' }
export function setAiConfig(c: Partial<AiConfig>): void {
  config = { ...config, ...c }
}

let status: AiStatus = { engine: 'unknown', ok: false, detail: 'Not checked yet', skills: [] }
let sdkBroken = false // flipped when the SDK fails to start so "auto" falls back to the CLI
export const getAiStatus = (): AiStatus => status

/** Skill names as Claude Code reports them (e.g. "anthropic-skills:teach-me"). Filled from the init message. */
let skillNames = { teach: 'teach-me', visualize: 'visualize' }
function learnSkills(all: string[]): void {
  const find = (base: string): string | undefined => all.find((s) => s === base || s.endsWith(':' + base))
  skillNames = { teach: find('teach-me') ?? skillNames.teach, visualize: find('visualize') ?? skillNames.visualize }
  status.skills = all.filter((s) => /teach-me|visualize/.test(s))
}

const useCli = (): boolean => config.engine === 'cli' || (config.engine === 'auto' && sdkBroken)

/**
 * In the packaged .exe the SDK's bundled Claude Code binary is unpacked next to app.asar
 * (electron-builder `asarUnpack`), because an .exe inside an asar archive cannot be started.
 * In dev this returns undefined and the SDK finds the binary itself.
 */
let exePath: string | undefined | null = null
function claudeExecutable(): string | undefined {
  if (exePath !== null) return exePath
  const res = (process as { resourcesPath?: string }).resourcesPath
  const p = res ? join(res, 'app.asar.unpacked', 'node_modules', '@anthropic-ai', `claude-agent-sdk-${process.platform}-${process.arch}`, process.platform === 'win32' ? 'claude.exe' : 'claude') : ''
  exePath = p && existsSync(p) ? p : undefined
  return exePath
}

/** Env for child processes: strip API keys so Claude Code always uses the subscription login. */
function childEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env.ANTHROPIC_API_KEY
  delete env.ANTHROPIC_AUTH_TOKEN
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

function isStartupFailure(err: unknown): boolean {
  const m = String((err as Error)?.message ?? err)
  return /spawn|ENOENT|executable|exited with code|not logged in|login|auth|Invalid API key/i.test(m)
}

// ---------------------------------------------------------------------------------------------
// Structured one-shot calls (file extraction, attempt checking)
// ---------------------------------------------------------------------------------------------

export interface StructuredOpts {
  prompt: string
  schema: Record<string, unknown>
  tools: string[] // built-in tools available, e.g. ['Read']
  cwd: string
  addDirs?: string[]
  systemAppend?: string
  maxTurns?: number
}

export async function runStructured<T>(o: StructuredOpts): Promise<T> {
  if (!useCli()) {
    try {
      return await runStructuredSdk<T>(o)
    } catch (err) {
      if (config.engine === 'auto' && isStartupFailure(err)) {
        sdkBroken = true
        status = { ...status, engine: 'cli', detail: `SDK failed (${(err as Error).message}); using claude -p` }
      } else throw err
    }
  }
  return runStructuredCli<T>(o)
}

async function runStructuredSdk<T>(o: StructuredOpts): Promise<T> {
  const { query } = await loadSdk()
  const q = query({
    prompt: o.prompt,
    options: {
      cwd: o.cwd,
      additionalDirectories: o.addDirs,
      settingSources: ['user'],
      skills: [],
      tools: o.tools,
      allowedTools: o.tools,
      permissionMode: 'dontAsk',
      strictMcpConfig: true,
      maxTurns: o.maxTurns ?? 12,
      model: config.model || undefined,
      env: childEnv(),
      pathToClaudeCodeExecutable: claudeExecutable(),
      systemPrompt: o.systemAppend ? { type: 'preset', preset: 'claude_code', append: o.systemAppend } : undefined,
      outputFormat: { type: 'json_schema', schema: o.schema },
      persistSession: false // one-shot calls stay out of Claude Code's session history
    }
  })
  let result: unknown
  let error = ''
  for await (const m of q) {
    if (m.type === 'system' && m.subtype === 'init') {
      status = { ...status, engine: 'sdk', ok: true, detail: `Agent SDK, auth: ${m.apiKeySource === 'none' ? 'Claude Code login' : m.apiKeySource}`, model: m.model }
    }
    if (m.type === 'result') {
      if (m.subtype === 'success') {
        result = (m as { structured_output?: unknown }).structured_output ?? tryParseJson(m.result)
      } else {
        error = `${m.subtype}: ${((m as { errors?: string[] }).errors ?? []).join('; ')}`
      }
    }
  }
  if (result === undefined) throw new Error(error || 'The AI returned no structured output')
  return result as T
}

/** The installed Claude Code CLI. Prefer the standard install location, then PATH. */
function claudeCli(): string {
  const home = process.env.USERPROFILE ?? process.env.HOME ?? ''
  const local = join(home, '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude')
  return existsSync(local) ? local : 'claude'
}

function runCli(args: string[], stdin: string, cwd: string): Promise<Record<string, unknown>> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(claudeCli(), args, { cwd, env: childEnv(), windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => reject(new Error(`Could not start "claude": ${e.message}. Is Claude Code installed and on PATH?`)))
    child.on('close', (code) => {
      const parsed = tryParseJson(out) as Record<string, unknown> | undefined
      if (!parsed) return reject(new Error(`claude -p exited ${code}: ${(err || out).slice(0, 500)}`))
      status = { ...status, engine: 'cli', ok: true, detail: 'claude -p (headless CLI), Claude Code login' }
      resolvePromise(parsed)
    })
    child.stdin.end(stdin)
  })
}

function baseCliArgs(tools: string[], cwd: string, addDirs?: string[], model?: string): string[] {
  const args = ['-p', '--output-format', 'json', '--setting-sources', 'user', '--strict-mcp-config', '--permission-mode', 'dontAsk']
  args.push('--tools', tools.length ? tools.join(',') : '')
  if (tools.length) args.push('--allowedTools', tools.join(','))
  for (const d of addDirs ?? []) args.push('--add-dir', d)
  if (model) args.push('--model', model)
  void cwd
  return args
}

async function runStructuredCli<T>(o: StructuredOpts): Promise<T> {
  const args = baseCliArgs(o.tools, o.cwd, o.addDirs, config.model)
  args.push('--json-schema', JSON.stringify(o.schema), '--max-turns', String(o.maxTurns ?? 12), '--no-session-persistence')
  if (o.systemAppend) args.push('--append-system-prompt', o.systemAppend)
  const res = await runCli(args, o.prompt, o.cwd)
  if (res.is_error) throw new Error(String(res.result ?? res.subtype ?? 'claude -p failed'))
  const out = res.structured_output ?? tryParseJson(String(res.result ?? ''))
  if (out === undefined) throw new Error('claude -p returned no JSON')
  return out as T
}

function tryParseJson(s: unknown): unknown {
  if (typeof s !== 'string') return undefined
  const t = s.trim()
  try {
    return JSON.parse(t)
  } catch {
    const m = t.match(/```(?:json)?\s*([\s\S]*?)```/) ?? t.match(/(\{[\s\S]*\})/)
    if (m) {
      try {
        return JSON.parse(m[1])
      } catch {
        /* fall through */
      }
    }
    return undefined
  }
}

// ---------------------------------------------------------------------------------------------
// Tutor chat (streaming, resumable, with skills)
// ---------------------------------------------------------------------------------------------

export interface TutorTurn {
  prompt: string
  systemAppend: string
  workDir: string // the card's tutor folder; ./viz inside it receives diagrams
  readDirs: string[] // folders the tutor may read (the uploaded file lives here)
  resumeId: string | null
  onDelta: (text: string) => void
  onTool: (label: string) => void
}

export interface TutorResult {
  text: string
  images: string[]
  sessionId: string | null
}

function listImages(dir: string): Map<string, number> {
  const m = new Map<string, number>()
  if (!existsSync(dir)) return m
  for (const f of readdirSync(dir)) {
    if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(f)) continue
    m.set(join(dir, f), statSync(join(dir, f)).mtimeMs)
  }
  return m
}

const inside = (p: string, dir: string): boolean => {
  const a = resolve(p).toLowerCase()
  const b = resolve(dir).toLowerCase()
  return a === b || a.startsWith(b + sep)
}

export function tutorSkillHint(): string {
  return `The skills are named "${skillNames.teach}" and "${skillNames.visualize}" in this session.`
}

export async function runTutor(t: TutorTurn): Promise<TutorResult> {
  const vizDir = join(t.workDir, 'viz')
  mkdirSync(vizDir, { recursive: true })
  const before = listImages(vizDir)
  const collectImages = (): string[] =>
    [...listImages(vizDir).entries()].filter(([p, m]) => before.get(p) !== m).map(([p]) => p)

  if (useCli()) {
    const r = await runTutorCli(t)
    return { ...r, images: collectImages() }
  }
  try {
    const r = await runTutorSdk(t, vizDir)
    return { ...r, images: collectImages() }
  } catch (err) {
    if (config.engine === 'auto' && isStartupFailure(err)) {
      sdkBroken = true
      const r = await runTutorCli(t)
      return { ...r, images: collectImages() }
    }
    throw err
  }
}

async function runTutorSdk(t: TutorTurn, vizDir: string): Promise<Omit<TutorResult, 'images'>> {
  const { query } = await loadSdk()
  const tools = ['Read', 'Write', 'Edit', 'Glob', 'Skill']
  const q = query({
    prompt: t.prompt,
    options: {
      cwd: t.workDir,
      additionalDirectories: t.readDirs,
      settingSources: ['user'],
      skills: [skillNames.teach, skillNames.visualize],
      tools,
      permissionMode: 'default',
      strictMcpConfig: true,
      includePartialMessages: true,
      resume: t.resumeId ?? undefined,
      maxTurns: 25,
      model: config.tutorModel || config.model || undefined,
      env: childEnv(),
      pathToClaudeCodeExecutable: claudeExecutable(),
      systemPrompt: { type: 'preset', preset: 'claude_code', append: t.systemAppend },
      // Read anywhere it was given; write only diagrams into this card's viz folder.
      canUseTool: async (toolName, input) => {
        if (toolName === 'Skill' || toolName === 'Read' || toolName === 'Glob') return { behavior: 'allow', updatedInput: input }
        if (toolName === 'Write' || toolName === 'Edit') {
          const p = String(input.file_path ?? '')
          if (inside(p, vizDir)) return { behavior: 'allow', updatedInput: input }
          return { behavior: 'deny', message: `In this app you may only write diagram files inside ${vizDir}` }
        }
        return { behavior: 'deny', message: `${toolName} is not available in the study app tutor` }
      }
    }
  })

  let text = ''
  let sessionId: string | null = t.resumeId
  let lastAssistantText = ''
  let error = ''
  for await (const m of q) {
    if (m.type === 'system' && m.subtype === 'init') {
      sessionId = m.session_id
      learnSkills(m.skills ?? [])
      status = { ...status, engine: 'sdk', ok: true, detail: `Agent SDK, auth: ${m.apiKeySource === 'none' ? 'Claude Code login' : m.apiKeySource}`, model: m.model }
    } else if (m.type === 'stream_event') {
      const ev = m.event as { type: string; delta?: { type: string; text?: string }; content_block?: { type: string; name?: string } }
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
        text += ev.delta.text
        t.onDelta(ev.delta.text)
      } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
        t.onTool(ev.content_block.name ?? 'tool')
      } else if (ev.type === 'message_start' && text && !text.endsWith('\n\n')) {
        // A new assistant message after tool use: separate it from the previous text.
        text += '\n\n'
        t.onDelta('\n\n')
      }
    } else if (m.type === 'assistant') {
      const parts = (m.message.content as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text ?? '')
      if (parts.length) lastAssistantText = parts.join('')
    } else if (m.type === 'result') {
      sessionId = m.session_id ?? sessionId
      if (m.subtype !== 'success') error = `${m.subtype}: ${((m as { errors?: string[] }).errors ?? []).join('; ')}`
    }
  }
  if (!text.trim()) text = lastAssistantText
  if (!text.trim() && error) throw new Error(error)
  return { text: text.trim(), sessionId }
}

async function runTutorCli(t: TutorTurn): Promise<Omit<TutorResult, 'images'>> {
  const tools = ['Read', 'Write', 'Edit', 'Glob', 'Skill']
  const args = baseCliArgs(tools, t.workDir, t.readDirs, config.tutorModel || config.model)
  args.push('--append-system-prompt', t.systemAppend, '--max-turns', '25')
  if (t.resumeId) args.push('--resume', t.resumeId)
  t.onTool('claude -p')
  const res = await runCli(args, t.prompt, t.workDir)
  if (res.is_error) throw new Error(String(res.result ?? 'claude -p failed'))
  const text = String(res.result ?? '')
  t.onDelta(text)
  return { text, sessionId: (res.session_id as string) ?? t.resumeId }
}

/**
 * Health check. `full` makes one tiny model call (Settings > Test); otherwise it only starts Claude Code
 * far enough to read its init message (auth source + installed skill names), which costs no model call.
 */
export async function probeAi(cwd: string, full: boolean): Promise<AiStatus> {
  try {
    if (full) {
      await runStructured<{ ok: boolean }>({
        prompt: 'Return {"ok": true}.',
        schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
        tools: [],
        cwd,
        maxTurns: 2
      })
    }
    if (!useCli()) {
      const { query } = await loadSdk()
      const q = query({ prompt: 'ok', options: { cwd, settingSources: ['user'], skills: 'all', tools: [], strictMcpConfig: true, maxTurns: 1, env: childEnv(),
      pathToClaudeCodeExecutable: claudeExecutable(), persistSession: false } })
      for await (const m of q) {
        if (m.type === 'system' && m.subtype === 'init') {
          learnSkills(m.skills ?? [])
          if (!full) status = { ...status, engine: 'sdk', ok: true, detail: m.apiKeySource === 'none' ? 'Agent SDK, auth: Claude Code login' : `Agent SDK, auth source: ${m.apiKeySource}`, model: m.model }
          q.interrupt?.().catch(() => {})
          break
        }
      }
    }
  } catch (err) {
    status = { ...status, ok: false, detail: String((err as Error).message ?? err) }
  }
  return status
}
