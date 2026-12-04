/**
 * Pseudocode trace table: the AI only lifts the algorithm out of the statement (box-drawing layout →
 * clean indentation) and lists the example inputs. Running and checking the trace is done by the
 * deterministic interpreter in shared/pseudo.ts, so the expected values never depend on the AI.
 */
import * as db from './db'
import { runStructured } from './ai'
import { aiCwd, nowIso, str } from './util'
import { parsePseudo } from '@shared/pseudo'
import type { CardTrace, TraceInput } from '@shared/types'

interface Extracted { code: string; inputs: TraceInput[] }

const FORMAT = `Write the algorithm in this exact notation, one statement per line, blocks shown by indentation of 4 spaces
(no box-drawing characters ┌ │ └ ■):
- citește a,b        (keep a note such as "(număr real)" after it if the statement says the values are real)
- scrie expr, expr   (texts in single quotes, e.g. scrie x, ' ')
- x ← expr           (several on one line separated by ";" only if the original does so)
- dacă cond atunci   … altfel …   ("altfel" at the same indentation as its "dacă")
- cât timp cond execută
- pentru i ← a, b execută   or with a step: pentru i ← a, b, -1 execută
- repetă … până când cond   ("până când" at the same indentation as "repetă")
- execută … cât timp cond   ("cât timp" at the same indentation as "execută")
- x ↔ y for swapping
Operators: + - * / %, [x] for the integer part, = ≠ < ≤ > ≥, și, sau, not, |x| for absolute value, √x.`

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['code', 'inputs'],
  properties: {
    code: str,
    inputs: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'values'], properties: { label: str, values: str } } }
  }
}

async function extract(text: string, what: string): Promise<Extracted> {
  let lastError = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await runStructured<Extracted>({
      prompt: `${what}

${text}

Copy the pseudocode algorithm EXACTLY: the same variable names, the same operations, the same order, the same
values. Do not fix, simplify or complete it. Leave out everything that is not the algorithm (the questions, the
"S-a notat cu …" explanations). If the statement contains several separate algorithms, take the main one.

${FORMAT}

Return JSON:
- code: the algorithm in that notation.
- inputs: every concrete set of input values the statement mentions for running the algorithm, in the order
  "citește" reads them, as {label: where it comes from (e.g. "a)" or "exemplu"), values: the numbers separated by
  spaces}. [] if it names none.${lastError ? `\n\nYour previous answer could not be read by the interpreter: ${lastError}. Fix the notation.` : ''}`,
      schema: SCHEMA,
      tools: [],
      cwd: aiCwd(),
      maxTurns: 3
    })
    const code = (r.code ?? '').replace(/\r/g, '').trim()
    try {
      parsePseudo(code)
      return { code, inputs: (r.inputs ?? []).filter((i) => i.values?.trim()) }
    } catch (e) {
      lastError = (e as Error).message
      if (attempt === 1) return { code, inputs: r.inputs ?? [] } // shown with the error; the student can fix it by hand
    }
  }
  throw new Error('unreachable')
}

const rowToTrace = (r: { card_id: number; code: string; inputs: string; edited: number; updated_at: string }): CardTrace =>
  ({ ...r, inputs: JSON.parse(r.inputs || '[]') as TraceInput[] })

/** The card's cleaned-up pseudocode; read from the statement by the AI on first use (or when `redo`). */
export async function cardTrace(cardId: number, redo = false): Promise<CardTrace> {
  const d = db.raw()
  const row = d.prepare('SELECT * FROM card_traces WHERE card_id = ?').get(cardId) as Parameters<typeof rowToTrace>[0] | undefined
  if (row && !redo) return rowToTrace(row)
  const card = db.getCard(cardId)
  if (!card) throw new Error('Card not found')
  const ex = await extract(card.problem_latex, 'Here is a Romanian baccalaureate (BAC) Informatică exercise that contains an algorithm written in pseudocode:')
  if (!ex.code) throw new Error('The AI found no pseudocode in this exercise.')
  d.prepare(`INSERT INTO card_traces (card_id, code, inputs, edited, updated_at) VALUES (?, ?, ?, 0, ?)
    ON CONFLICT(card_id) DO UPDATE SET code = excluded.code, inputs = excluded.inputs, edited = 0, updated_at = excluded.updated_at`)
    .run(cardId, ex.code, JSON.stringify(ex.inputs), nowIso())
  return rowToTrace(d.prepare('SELECT * FROM card_traces WHERE card_id = ?').get(cardId) as Parameters<typeof rowToTrace>[0])
}

/** The student corrected the pseudocode by hand. */
export function saveCardTrace(cardId: number, code: string): void {
  db.raw().prepare(`INSERT INTO card_traces (card_id, code, edited, updated_at) VALUES (?, ?, 1, ?)
    ON CONFLICT(card_id) DO UPDATE SET code = excluded.code, edited = 1, updated_at = excluded.updated_at`).run(cardId, code, nowIso())
}

/** Pasted text (e.g. copied from a PDF, with its box drawing mangled) → clean pseudocode. */
export function cleanUp(text: string): Promise<Extracted> {
  if (!text.trim()) throw new Error('Paste the pseudocode first.')
  return extract(text, 'Here is text pasted from a Romanian baccalaureate (BAC) Informatică paper. It contains pseudocode, possibly with its layout damaged by copying from a PDF:')
}
