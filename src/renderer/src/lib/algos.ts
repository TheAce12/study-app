/**
 * Algorithm visualizer: the BAC Informatică syllabus algorithms, each run on the student's input and recorded
 * as frames (what the data looks like, which C++ line runs, and why). Code lines carry //@marker tags, which
 * frames point at; the tags are stripped before display.
 */

export type Mark = 'cmp' | 'swap' | 'sorted' | 'found' | 'mid' | 'out' | 'key' | 'write' | 'miss'

export interface ArrayView {
  label: string
  values: (number | null)[]
  marks: Record<number, Mark>
  pointers: Record<number, string[]>
  /** First index shown (1 for st[1..n] style arrays). */
  base?: number
}

export interface TreeNode { id: number; parent: number | null; label: string; state: 'active' | 'waiting' | 'done'; ret?: string }

export interface Frame {
  line: string
  caption: string
  vars: Record<string, string | number>
  arrays?: ArrayView[]
  tree?: TreeNode[]
  stack?: { values: (number | null)[]; p: number; bad: boolean }
  solutions?: string[]
  grid?: { v: number; state: 'none' | 'prime' | 'crossed' | 'cur' | 'hit' }[]
}

export interface Param { key: string; label: string; kind: 'array' | 'int'; def: string; min?: number; max?: number; maxLen?: number }

export interface Algo {
  id: string
  name: string
  ro: string
  group: 'Sorting' | 'Searching' | 'Arrays' | 'Numbers' | 'Recursion' | 'Backtracking'
  about: string
  params: Param[]
  code: string
  run: (p: Record<string, string>) => Frame[]
}

export const MAX_FRAMES = 4000

// ---------------------------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------------------------

export function readArray(s: string, p: Param): number[] {
  const v = s.split(/[\s,;]+/).filter(Boolean).map(Number)
  if (v.some((x) => !Number.isInteger(x))) throw new Error(`${p.label}: whole numbers only, separated by spaces or commas`)
  if (!v.length) throw new Error(`${p.label}: give at least one number`)
  if (v.length > (p.maxLen ?? 16)) throw new Error(`${p.label}: at most ${p.maxLen ?? 16} numbers, so they fit on screen`)
  if (v.some((x) => Math.abs(x) > 999)) throw new Error(`${p.label}: numbers between -999 and 999`)
  return v
}

export function readInt(s: string, p: Param): number {
  const v = Number(s.trim())
  if (!Number.isInteger(v)) throw new Error(`${p.label}: a whole number`)
  if (p.min !== undefined && v < p.min) throw new Error(`${p.label}: at least ${p.min}`)
  if (p.max !== undefined && v > p.max) throw new Error(`${p.label}: at most ${p.max}`)
  return v
}

export function randomArray(len = 9, max = 60): string {
  return Array.from({ length: len }, () => 1 + Math.floor(Math.random() * max)).join(' ')
}

const arr = (label: string, values: (number | null)[], marks: Record<number, Mark> = {}, pointers: Record<string, number> = {}, base = 0): ArrayView => {
  const ptr: Record<number, string[]> = {}
  for (const [name, i] of Object.entries(pointers)) if (i >= 0 && i < values.length + base) (ptr[i] ??= []).push(name)
  return { label, values: [...values], marks: { ...marks }, pointers: ptr, base }
}

class Rec {
  frames: Frame[] = []
  push(f: Frame): void {
    if (this.frames.length >= MAX_FRAMES) throw new TooLong()
    this.frames.push(f)
  }
}
class TooLong extends Error {}

const record = (fn: (r: Rec) => void): Frame[] => {
  const r = new Rec()
  try {
    fn(r)
  } catch (e) {
    if (!(e instanceof TooLong)) throw e
    r.frames.push({ ...r.frames[r.frames.length - 1], caption: `Stopped after ${MAX_FRAMES} steps: choose a smaller input to see it to the end.` })
  }
  return r.frames
}

const range = (a: number, b: number): number[] => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
const sortedMarks = (idx: number[]): Record<number, Mark> => Object.fromEntries(idx.map((i) => [i, 'sorted' as Mark]))

// ---------------------------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------------------------

const bubble: Algo = {
  id: 'bubble', name: 'Bubble sort', ro: 'Metoda bulelor', group: 'Sorting',
  about: 'Walks the array comparing neighbours and swaps them when they are out of order. After each pass the largest remaining value has “bubbled” to the end. It stops after a pass with no swap.',
  params: [{ key: 'v', label: 'Array v', kind: 'array', def: '29 10 14 37 13 5 22 8' }],
  code: `void bubbleSort(int v[], int n) {
    bool sortat;
    do {
        sortat = true;                         //@start
        for (int i = 0; i < n - 1; i++)        //@for
            if (v[i] > v[i + 1]) {             //@cmp
                swap(v[i], v[i + 1]);          //@swap
                sortat = false;
            }
    } while (!sortat);                         //@while
}`,
  run: (p) => {
    const v = readArray(p.v, bubble.params[0])
    const n = v.length
    return record((r) => {
      let done = 0 // values fixed at the end
      let sortat: boolean
      let pass = 0
      do {
        sortat = true
        pass++
        const fixed = range(n - done, n - 1)
        r.push({ line: 'start', caption: `Pass ${pass}: assume the array is sorted until a swap proves otherwise.`, vars: { sortat: 'true' }, arrays: [arr('v', v, sortedMarks(fixed))] })
        for (let i = 0; i < n - 1; i++) {
          const marks = { ...sortedMarks(fixed), [i]: 'cmp' as Mark, [i + 1]: 'cmp' as Mark }
          r.push({ line: 'cmp', caption: `Compare v[${i}] = ${v[i]} and v[${i + 1}] = ${v[i + 1]}: ${v[i] > v[i + 1] ? 'out of order' : 'already in order'}.`, vars: { i, sortat: String(sortat) }, arrays: [arr('v', v, marks, { i })] })
          if (v[i] > v[i + 1]) {
            ;[v[i], v[i + 1]] = [v[i + 1], v[i]]
            sortat = false
            r.push({ line: 'swap', caption: `Swap them: now v[${i}] = ${v[i]}, v[${i + 1}] = ${v[i + 1]}.`, vars: { i, sortat: 'false' }, arrays: [arr('v', v, { ...sortedMarks(fixed), [i]: 'swap', [i + 1]: 'swap' }, { i })] })
          }
        }
        done++
        r.push({ line: 'while', caption: sortat ? 'No swap in this pass: the array is sorted.' : `There was a swap, so do another pass. The largest ${done === 1 ? 'value is' : `${done} values are`} now in place.`, vars: { sortat: String(sortat) }, arrays: [arr('v', v, sortat ? sortedMarks(range(0, n - 1)) : sortedMarks(range(n - done, n - 1)))] })
      } while (!sortat)
    })
  }
}

const selection: Algo = {
  id: 'selection', name: 'Selection sort', ro: 'Sortare prin selecție', group: 'Sorting',
  about: 'For each position i, finds the smallest value in the unsorted part and swaps it into place. After step i the first i+1 values are final.',
  params: [{ key: 'v', label: 'Array v', kind: 'array', def: '29 10 14 37 13 5 22 8' }],
  code: `for (int i = 0; i < n - 1; i++) {          //@for
    int pmin = i;                          //@init
    for (int j = i + 1; j < n; j++)        //@inner
        if (v[j] < v[pmin])                //@cmp
            pmin = j;                      //@newmin
    swap(v[i], v[pmin]);                   //@swap
}`,
  run: (p) => {
    const v = readArray(p.v, selection.params[0])
    const n = v.length
    return record((r) => {
      for (let i = 0; i < n - 1; i++) {
        const fixed = sortedMarks(range(0, i - 1))
        let pmin = i
        r.push({ line: 'init', caption: `Position ${i}: start by assuming v[${i}] = ${v[i]} is the smallest of the rest.`, vars: { i, pmin }, arrays: [arr('v', v, { ...fixed, [pmin]: 'key' }, { i, pmin })] })
        for (let j = i + 1; j < n; j++) {
          const less = v[j] < v[pmin]
          r.push({ line: 'cmp', caption: `Is v[${j}] = ${v[j]} smaller than the minimum so far, ${v[pmin]}? ${less ? 'Yes.' : 'No.'}`, vars: { i, j, pmin }, arrays: [arr('v', v, { ...fixed, [pmin]: 'key', [j]: 'cmp' }, { i, j, pmin })] })
          if (less) {
            pmin = j
            r.push({ line: 'newmin', caption: `New minimum: ${v[pmin]} at position ${pmin}.`, vars: { i, j, pmin }, arrays: [arr('v', v, { ...fixed, [pmin]: 'key' }, { i, j, pmin })] })
          }
        }
        ;[v[i], v[pmin]] = [v[pmin], v[i]]
        r.push({ line: 'swap', caption: pmin === i ? `v[${i}] was already the smallest; it stays.` : `Swap v[${i}] and v[${pmin}]: ${v[i]} goes to position ${i}.`, vars: { i, pmin }, arrays: [arr('v', v, { ...fixed, [i]: 'swap', [pmin]: 'swap' }, { i, pmin })] })
      }
      r.push({ line: 'for', caption: 'Done: every position holds its final value.', vars: {}, arrays: [arr('v', v, sortedMarks(range(0, n - 1)))] })
    })
  }
}

const insertion: Algo = {
  id: 'insertion', name: 'Insertion sort', ro: 'Sortare prin inserție', group: 'Sorting',
  about: 'Keeps the left part sorted. Takes the next value x out, shifts the bigger values one place right, and drops x into the gap.',
  params: [{ key: 'v', label: 'Array v', kind: 'array', def: '29 10 14 37 13 5 22 8' }],
  code: `for (int i = 1; i < n; i++) {           //@for
    int x = v[i];                       //@key
    int j = i - 1;
    while (j >= 0 && v[j] > x) {        //@cmp
        v[j + 1] = v[j];                //@shift
        j--;
    }
    v[j + 1] = x;                       //@place
}`,
  run: (p) => {
    const v: (number | null)[] = readArray(p.v, insertion.params[0])
    const n = v.length
    return record((r) => {
      for (let i = 1; i < n; i++) {
        const x = v[i] as number
        v[i] = null
        let j = i - 1
        r.push({ line: 'key', caption: `Take x = ${x} out of position ${i}; v[0..${i - 1}] is already sorted.`, vars: { i, x, j }, arrays: [arr('v', v, sortedMarks(range(0, i - 1)), { i, j })] })
        for (;;) {
          const go = j >= 0 && (v[j] as number) > x
          r.push({ line: 'cmp', caption: j < 0 ? 'Reached the start of the array.' : `Is v[${j}] = ${v[j]} bigger than x = ${x}? ${go ? 'Yes: shift it right.' : 'No: x goes right after it.'}`, vars: { i, x, j }, arrays: [arr('v', v, j >= 0 ? { [j]: 'cmp' } : {}, { j })] })
          if (!go) break
          v[j + 1] = v[j]
          v[j] = null
          r.push({ line: 'shift', caption: `Shift ${v[j + 1]} from position ${j} to ${j + 1}.`, vars: { i, x, j }, arrays: [arr('v', v, { [j + 1]: 'write' }, { j })] })
          j--
        }
        v[j + 1] = x
        r.push({ line: 'place', caption: `Put x = ${x} at position ${j + 1}. Now v[0..${i}] is sorted.`, vars: { i, x, j }, arrays: [arr('v', v, { ...sortedMarks(range(0, i)), [j + 1]: 'key' })] })
      }
      r.push({ line: 'for', caption: 'Done.', vars: {}, arrays: [arr('v', v, sortedMarks(range(0, n - 1)))] })
    })
  }
}

const merge: Algo = {
  id: 'mergesort', name: 'Merge sort', ro: 'Sortare prin interclasare (divide et impera)', group: 'Sorting',
  about: 'Divide et impera: split the range in half, sort each half the same way, then merge the two sorted halves through a helper array.',
  params: [{ key: 'v', label: 'Array v', kind: 'array', def: '38 27 43 3 9 82 10 15' }],
  code: `void interclasare(int v[], int st, int m, int dr) {
    int aux[100], i = st, j = m + 1, k = 0;            //@minit
    while (i <= m && j <= dr)                           //@mwhile
        if (v[i] <= v[j]) aux[k++] = v[i++];            //@mtakeA
        else aux[k++] = v[j++];                         //@mtakeB
    while (i <= m) aux[k++] = v[i++];                   //@mrestA
    while (j <= dr) aux[k++] = v[j++];                  //@mrestB
    for (k = 0; k <= dr - st; k++) v[st + k] = aux[k];  //@mcopy
}

void mergeSort(int v[], int st, int dr) {
    if (st < dr) {                                      //@if
        int m = (st + dr) / 2;                          //@mid
        mergeSort(v, st, m);                            //@left
        mergeSort(v, m + 1, dr);                        //@right
        interclasare(v, st, m, dr);                     //@merge
    }
}`,
  run: (p) => {
    const v = readArray(p.v, merge.params[0])
    const n = v.length
    return record((r) => {
      const outside = (st: number, dr: number): Record<number, Mark> => Object.fromEntries(range(0, n - 1).filter((i) => i < st || i > dr).map((i) => [i, 'out' as Mark]))
      const sort = (st: number, dr: number, depth: number): void => {
        r.push({ line: 'if', caption: st < dr ? `mergeSort(${st}, ${dr}): ${dr - st + 1} values, split them.` : `mergeSort(${st}, ${dr}): one value is already sorted.`, vars: { st, dr, depth }, arrays: [arr('v', v, outside(st, dr), { st, dr })] })
        if (st >= dr) return
        const m = Math.floor((st + dr) / 2)
        r.push({ line: 'mid', caption: `Middle m = (${st} + ${dr}) / 2 = ${m}: left half ${st}..${m}, right half ${m + 1}..${dr}.`, vars: { st, dr, m }, arrays: [arr('v', v, { ...outside(st, dr), [m]: 'mid' }, { st, m, dr })] })
        r.push({ line: 'left', caption: `Sort the left half ${st}..${m}.`, vars: { st, dr, m }, arrays: [arr('v', v, outside(st, m), { st, m })] })
        sort(st, m, depth + 1)
        r.push({ line: 'right', caption: `Sort the right half ${m + 1}..${dr}.`, vars: { st, dr, m }, arrays: [arr('v', v, outside(m + 1, dr), { 'm+1': m + 1, dr })] })
        sort(m + 1, dr, depth + 1)
        // interclasare
        const aux: (number | null)[] = Array(dr - st + 1).fill(null)
        let i = st, j = m + 1, k = 0
        const show = (line: string, caption: string, marks: Record<number, Mark> = {}, auxMark?: number): void =>
          r.push({ line, caption, vars: { st, m, dr, i, j, k }, arrays: [arr('v', v, { ...outside(st, dr), ...marks }, { i, j }), arr('aux', aux, auxMark !== undefined ? { [auxMark]: 'write' } : {}, { k })] })
        show('minit', `Merge the sorted halves ${st}..${m} and ${m + 1}..${dr} into aux.`)
        while (i <= m && j <= dr) {
          const a = v[i] <= v[j]
          show('mwhile', `Compare v[${i}] = ${v[i]} and v[${j}] = ${v[j]}: take the smaller, ${a ? v[i] : v[j]}.`, { [i]: 'cmp', [j]: 'cmp' })
          if (a) { aux[k] = v[i]; show('mtakeA', `aux[${k}] = ${v[i]} (from the left half).`, { [i]: 'key' }, k); k++; i++ }
          else { aux[k] = v[j]; show('mtakeB', `aux[${k}] = ${v[j]} (from the right half).`, { [j]: 'key' }, k); k++; j++ }
        }
        while (i <= m) { aux[k] = v[i]; show('mrestA', `The right half is used up: copy ${v[i]} from the left half.`, { [i]: 'key' }, k); k++; i++ }
        while (j <= dr) { aux[k] = v[j]; show('mrestB', `The left half is used up: copy ${v[j]} from the right half.`, { [j]: 'key' }, k); k++; j++ }
        for (k = 0; k <= dr - st; k++) v[st + k] = aux[k] as number
        r.push({ line: 'mcopy', caption: `Copy aux back into v[${st}..${dr}]: this range is now sorted.`, vars: { st, m, dr }, arrays: [arr('v', v, { ...outside(st, dr), ...sortedMarks(range(st, dr)) }, { st, dr }), arr('aux', aux)] })
      }
      sort(0, n - 1, 0)
      r.push({ line: 'if', caption: 'Done: the whole array is sorted.', vars: {}, arrays: [arr('v', v, sortedMarks(range(0, n - 1)))] })
    })
  }
}

// ---------------------------------------------------------------------------------------------
// Searching and arrays
// ---------------------------------------------------------------------------------------------

const binary: Algo = {
  id: 'binary', name: 'Binary search', ro: 'Căutare binară', group: 'Searching',
  about: 'On a sorted array: look at the middle value; if x is bigger, keep only the right half, otherwise the left half. Each step halves the range, so about log₂ n steps are enough.',
  params: [{ key: 'v', label: 'Array v (sorted for you)', kind: 'array', def: '3 8 12 17 21 26 30 34 41 45 52 60' }, { key: 'x', label: 'Search for x', kind: 'int', def: '41' }],
  code: `int st = 0, dr = n - 1, poz = -1;        //@init
while (st <= dr && poz == -1) {          //@while
    int m = (st + dr) / 2;               //@mid
    if (v[m] == x) poz = m;              //@found
    else if (v[m] < x) st = m + 1;       //@right
    else dr = m - 1;                     //@left
}`,
  run: (p) => {
    const v = readArray(p.v, binary.params[0]).sort((a, b) => a - b)
    const x = readInt(p.x, binary.params[1])
    const n = v.length
    return record((r) => {
      const outside = (st: number, dr: number): Record<number, Mark> => Object.fromEntries(range(0, n - 1).filter((i) => i < st || i > dr).map((i) => [i, 'out' as Mark]))
      let st = 0, dr = n - 1, poz = -1, steps = 0
      r.push({ line: 'init', caption: `Search for ${x} in the whole array, positions 0..${n - 1}.`, vars: { x, st, dr, poz }, arrays: [arr('v', v, {}, { st, dr })] })
      while (st <= dr && poz === -1) {
        const m = Math.floor((st + dr) / 2)
        steps++
        r.push({ line: 'mid', caption: `Step ${steps}: middle of ${st}..${dr} is m = ${m}, v[m] = ${v[m]}.`, vars: { x, st, dr, m, poz }, arrays: [arr('v', v, { ...outside(st, dr), [m]: 'mid' }, { st, m, dr })] })
        if (v[m] === x) {
          poz = m
          r.push({ line: 'found', caption: `v[${m}] = ${x}: found it at position ${m} after ${steps} step${steps === 1 ? '' : 's'}.`, vars: { x, st, dr, m, poz }, arrays: [arr('v', v, { ...outside(st, dr), [m]: 'found' }, { m })] })
        } else if (v[m] < x) {
          st = m + 1
          r.push({ line: 'right', caption: `${v[m]} < ${x}: x can only be to the right, so st = ${st}.`, vars: { x, st, dr, m, poz }, arrays: [arr('v', v, outside(st, dr), { st, dr })] })
        } else {
          dr = m - 1
          r.push({ line: 'left', caption: `${v[m]} > ${x}: x can only be to the left, so dr = ${dr}.`, vars: { x, st, dr, m, poz }, arrays: [arr('v', v, outside(st, dr), { st, dr })] })
        }
      }
      if (poz === -1) r.push({ line: 'while', caption: `st > dr: the range is empty, so ${x} is not in the array (${steps} steps).`, vars: { x, st, dr, poz }, arrays: [arr('v', v, Object.fromEntries(range(0, n - 1).map((i) => [i, 'out' as Mark])))] })
    })
  }
}

const interclasare: Algo = {
  id: 'interclasare', name: 'Merging two sorted arrays', ro: 'Interclasarea a doi vectori', group: 'Arrays',
  about: 'Builds one sorted array c from two sorted arrays a and b: compare the front values, take the smaller, move on. When one array runs out, copy the rest of the other.',
  params: [{ key: 'a', label: 'Array a (sorted for you)', kind: 'array', def: '2 7 9 15 20', maxLen: 10 }, { key: 'b', label: 'Array b (sorted for you)', kind: 'array', def: '1 8 9 12 25 30', maxLen: 10 }],
  code: `int i = 0, j = 0, k = 0;                  //@init
while (i < n && j < m)                    //@while
    if (a[i] < b[j]) c[k++] = a[i++];     //@takeA
    else c[k++] = b[j++];                 //@takeB
while (i < n) c[k++] = a[i++];            //@restA
while (j < m) c[k++] = b[j++];            //@restB`,
  run: (p) => {
    const a = readArray(p.a, interclasare.params[0]).sort((x, y) => x - y)
    const b = readArray(p.b, interclasare.params[1]).sort((x, y) => x - y)
    const n = a.length, m = b.length
    const c: (number | null)[] = Array(n + m).fill(null)
    return record((r) => {
      let i = 0, j = 0, k = 0
      const used = (len: number, upto: number): Record<number, Mark> => Object.fromEntries(range(0, Math.min(upto, len) - 1).map((x) => [x, 'out' as Mark]))
      const show = (line: string, caption: string, am: Record<number, Mark> = {}, bm: Record<number, Mark> = {}, cm: Record<number, Mark> = {}): void =>
        r.push({ line, caption, vars: { i, j, k }, arrays: [arr('a', a, { ...used(n, i), ...am }, { i }), arr('b', b, { ...used(m, j), ...bm }, { j }), arr('c', c, { ...sortedMarks(range(0, k - 1)), ...cm }, { k })] })
      show('init', `Start at the front of both arrays; c is empty.`)
      while (i < n && j < m) {
        const takeA = a[i] < b[j]
        show('while', `Compare a[${i}] = ${a[i]} with b[${j}] = ${b[j]}.`, { [i]: 'cmp' }, { [j]: 'cmp' })
        if (takeA) { c[k] = a[i]; show('takeA', `${a[i]} is smaller: c[${k}] = ${a[i]}.`, { [i]: 'key' }, {}, { [k]: 'write' }); i++; k++ }
        else { c[k] = b[j]; show('takeB', `${b[j]} is ${a[i] === b[j] ? 'equal, take it from b' : 'smaller'}: c[${k}] = ${b[j]}.`, {}, { [j]: 'key' }, { [k]: 'write' }); j++; k++ }
      }
      while (i < n) { c[k] = a[i]; show('restA', `b is used up: copy a[${i}] = ${a[i]}.`, { [i]: 'key' }, {}, { [k]: 'write' }); i++; k++ }
      while (j < m) { c[k] = b[j]; show('restB', `a is used up: copy b[${j}] = ${b[j]}.`, {}, { [j]: 'key' }, { [k]: 'write' }); j++; k++ }
      show('restB', `Done: c holds all ${n + m} values in order.`)
    })
  }
}

const frecventa: Algo = {
  id: 'frecventa', name: 'Digit frequency array', ro: 'Vector de frecvență (cifre)', group: 'Arrays',
  about: 'Counts how many times each digit appears: f[c] is the counter for digit c. The last digit is n % 10, and n / 10 drops it.',
  params: [{ key: 'n', label: 'Number n', kind: 'int', def: '2023392', min: 0, max: 999999999 }],
  code: `int f[10] = {0};                 //@init
while (n > 0) {                  //@while
    f[n % 10]++;                 //@count
    n /= 10;                     //@div
}`,
  run: (p) => {
    let n = readInt(p.n, frecventa.params[0])
    const f = Array(10).fill(0)
    return record((r) => {
      r.push({ line: 'init', caption: 'All ten counters start at 0.', vars: { n }, arrays: [arr('f', f)] })
      while (n > 0) {
        const c = n % 10
        r.push({ line: 'while', caption: `n = ${n} > 0: its last digit is ${n} % 10 = ${c}.`, vars: { n, 'n % 10': c }, arrays: [arr('f', f, { [c]: 'cmp' })] })
        f[c]++
        r.push({ line: 'count', caption: `f[${c}]++: digit ${c} has been seen ${f[c]} time${f[c] === 1 ? '' : 's'}.`, vars: { n, 'n % 10': c }, arrays: [arr('f', f, { [c]: 'write' })] })
        n = Math.floor(n / 10)
        r.push({ line: 'div', caption: `Drop the last digit: n = ${n}.`, vars: { n }, arrays: [arr('f', f)] })
      }
      const present = f.map((x, i) => [x, i]).filter(([x]) => x > 0).map(([, i]) => i)
      r.push({ line: 'while', caption: `n = 0: done. Digits present: ${present.join(', ') || 'none'}.`, vars: { n }, arrays: [arr('f', f, Object.fromEntries(present.map((i) => [i, 'found' as Mark])))] })
    })
  }
}

// ---------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------

const sieve: Algo = {
  id: 'sieve', name: 'Sieve of Eratosthenes', ro: 'Ciurul lui Eratostene', group: 'Numbers',
  about: 'Finds all primes up to n: every number not crossed out when we reach it is prime, and we cross out its multiples. Starting at i·i is enough, and i only needs to go up to √n.',
  params: [{ key: 'n', label: 'Up to n', kind: 'int', def: '60', min: 2, max: 200 }],
  code: `// ciur[i] == 1 means i is NOT prime
ciur[0] = ciur[1] = 1;                          //@init
for (int i = 2; i * i <= n; i++)                //@for
    if (ciur[i] == 0)                           //@test
        for (int j = i * i; j <= n; j += i)     //@inner
            ciur[j] = 1;                        //@cross`,
  run: (p) => {
    const n = readInt(p.n, sieve.params[0])
    const ciur = Array(n + 1).fill(0)
    ciur[0] = ciur[1] = 1
    const grid = (cur = -1, hit = -1, done = false): Frame['grid'] =>
      // Below the current i, every number not crossed out is known to be prime.
      range(0, n).map((v) => ({ v, state: v === hit ? 'hit' : v === cur ? 'cur' : ciur[v] ? 'crossed' : done || v < cur ? 'prime' : 'none' }))
    return record((r) => {
      r.push({ line: 'init', caption: '0 and 1 are not prime.', vars: { n }, grid: grid() })
      for (let i = 2; i * i <= n; i++) {
        r.push({ line: 'test', caption: ciur[i] ? `${i} is crossed out (a multiple of a smaller prime): skip it.` : `${i} is not crossed out, so it is prime. Cross out its multiples from ${i}·${i} = ${i * i}.`, vars: { i, 'i*i': i * i }, grid: grid(i) })
        if (ciur[i]) continue
        for (let j = i * i; j <= n; j += i) {
          const was = ciur[j]
          ciur[j] = 1
          r.push({ line: 'cross', caption: `${j} = ${i}·${j / i}${was ? ' (already crossed out)' : ''}.`, vars: { i, j }, grid: grid(i, j) })
        }
      }
      const primes = range(2, n).filter((v) => !ciur[v])
      r.push({ line: 'for', caption: `i·i > ${n}: stop. Every number left is prime: ${primes.length} primes up to ${n}.`, vars: { n }, grid: grid(-1, -1, true) })
    })
  }
}

// ---------------------------------------------------------------------------------------------
// Recursion
// ---------------------------------------------------------------------------------------------

function recursion(
  fn: (call: (label: string, body: (node: number) => number) => number, push: (line: string, caption: string, vars: Record<string, string | number>) => void) => void
): Frame[] {
  const nodes: TreeNode[] = []
  return record((r) => {
    const push = (line: string, caption: string, vars: Record<string, string | number>): void => r.push({ line, caption, vars, tree: nodes.map((n) => ({ ...n })) })
    const stack: number[] = []
    const call = (label: string, body: (node: number) => number): number => {
      const id = nodes.length
      if (stack.length) nodes[stack[stack.length - 1]].state = 'waiting'
      nodes.push({ id, parent: stack.length ? stack[stack.length - 1] : null, label, state: 'active' })
      stack.push(id)
      const ret = body(id)
      nodes[id].state = 'done'
      nodes[id].ret = String(ret)
      stack.pop()
      if (stack.length) nodes[stack[stack.length - 1]].state = 'active'
      return ret
    }
    fn(call, push)
  })
}

const fact: Algo = {
  id: 'fact', name: 'Factorial', ro: 'Factorial recursiv', group: 'Recursion',
  about: 'n! = n · (n−1)!, and 0! = 1. Each call waits for the call below it; the results come back up the chain.',
  params: [{ key: 'n', label: 'n', kind: 'int', def: '5', min: 0, max: 10 }],
  code: `int fact(int n) {
    if (n == 0) return 1;            //@base
    return n * fact(n - 1);          //@rec
}`,
  run: (p) => {
    const n0 = readInt(p.n, fact.params[0])
    return recursion((call, push) => {
      const f = (n: number): number => call(`fact(${n})`, () => {
        if (n === 0) { push('base', 'n == 0: the base case returns 1 without another call.', { n }); return 1 }
        push('rec', `fact(${n}) needs fact(${n - 1}) first, so it waits.`, { n })
        const sub = f(n - 1)
        push('rec', `fact(${n - 1}) returned ${sub}, so fact(${n}) returns ${n} · ${sub} = ${n * sub}.`, { n, [`fact(${n - 1})`]: sub })
        return n * sub
      })
      const res = f(n0)
      push('rec', `Result: ${n0}! = ${res}.`, { result: res })
    })
  }
}

const fib: Algo = {
  id: 'fib', name: 'Fibonacci', ro: 'Fibonacci recursiv', group: 'Recursion',
  about: 'fib(n) = fib(n−1) + fib(n−2). Two calls per level make a tree, and the same values are computed again and again: this is why plain recursive Fibonacci is slow.',
  params: [{ key: 'n', label: 'n', kind: 'int', def: '5', min: 0, max: 7 }],
  code: `int fib(int n) {
    if (n <= 1) return n;                  //@base
    return fib(n - 1) + fib(n - 2);        //@rec
}`,
  run: (p) => {
    const n0 = readInt(p.n, fib.params[0])
    let calls = 0
    return recursion((call, push) => {
      const f = (n: number): number => call(`fib(${n})`, () => {
        calls++
        if (n <= 1) { push('base', `n = ${n} ≤ 1: base case, return ${n}.`, { n }); return n }
        push('rec', `fib(${n}) calls fib(${n - 1}) first.`, { n })
        const a = f(n - 1)
        push('rec', `fib(${n - 1}) = ${a}. Now fib(${n}) calls fib(${n - 2}).`, { n, [`fib(${n - 1})`]: a })
        const b = f(n - 2)
        push('rec', `fib(${n}) = ${a} + ${b} = ${a + b}.`, { n, [`fib(${n - 1})`]: a, [`fib(${n - 2})`]: b })
        return a + b
      })
      const res = f(n0)
      push('rec', `Result: fib(${n0}) = ${res}, using ${calls} calls.`, { result: res, calls })
    })
  }
}

const gcd: Algo = {
  id: 'gcd', name: 'Euclid’s algorithm (recursive)', ro: 'Cmmdc recursiv (Euclid)', group: 'Recursion',
  about: 'cmmdc(a, b) = cmmdc(b, a % b), until b is 0; then the answer is a. The numbers shrink fast, so there are few calls.',
  params: [{ key: 'a', label: 'a', kind: 'int', def: '252', min: 0, max: 99999 }, { key: 'b', label: 'b', kind: 'int', def: '105', min: 0, max: 99999 }],
  code: `int cmmdc(int a, int b) {
    if (b == 0) return a;                  //@base
    return cmmdc(b, a % b);                //@rec
}`,
  run: (p) => {
    const a0 = readInt(p.a, gcd.params[0])
    const b0 = readInt(p.b, gcd.params[1])
    return recursion((call, push) => {
      const g = (a: number, b: number): number => call(`cmmdc(${a}, ${b})`, () => {
        if (b === 0) { push('base', `b = 0: the answer is a = ${a}.`, { a, b }); return a }
        push('rec', `b ≠ 0: ${a} % ${b} = ${a % b}, so call cmmdc(${b}, ${a % b}).`, { a, b, 'a % b': a % b })
        const res = g(b, a % b)
        push('rec', `It returned ${res}; pass it up.`, { a, b })
        return res
      })
      const res = g(a0, b0)
      push('rec', `Result: cmmdc(${a0}, ${b0}) = ${res}.`, { result: res })
    })
  }
}

// ---------------------------------------------------------------------------------------------
// Backtracking
// ---------------------------------------------------------------------------------------------

type BktKind = 'perm' | 'aranj' | 'comb'

function backtracking(kind: BktKind, n: number, k: number): Frame[] {
  const len = kind === 'perm' ? n : k
  const st: (number | null)[] = Array(len).fill(null)
  const sols: string[] = []
  return record((r) => {
    const push = (line: string, caption: string, p: number, v: number | string, bad = false): void =>
      r.push({ line, caption, vars: { p, v, solutions: sols.length }, stack: { values: [...st], p, bad }, solutions: [...sols] })
    const bkt = (p: number): void => {
      const from = kind === 'comb' ? (p > 1 ? (st[p - 2] as number) + 1 : 1) : 1
      for (let v = from; v <= n; v++) {
        st[p - 1] = v
        if (kind === 'comb') {
          push('set', `st[${p}] = ${v} (bigger than st[${p - 1}] = ${p > 1 ? st[p - 2] : 0}, so it is valid).`, p, v)
        } else {
          const dup = st.slice(0, p - 1).indexOf(v)
          push('set', `Try st[${p}] = ${v}.`, p, v)
          if (dup >= 0) { push('valid', `${v} is already used at level ${dup + 1}: not valid, try the next value.`, p, v, true); continue }
          push('valid', `${v} is not used yet: valid.`, p, v)
        }
        if (p === len) {
          sols.push(st.slice(0, len).join(' '))
          push('sol', `Level ${p} = ${len} is the last one: solution #${sols.length}: ${sols[sols.length - 1]}.`, p, v)
        } else {
          push('deeper', `Go one level deeper, to level ${p + 1}.`, p, v)
          bkt(p + 1)
        }
      }
      st[p - 1] = null
      push('back', p > 1 ? `Level ${p} has no values left: step back to level ${p - 1}.` : 'Level 1 has no values left: every solution has been generated.', p, '–')
    }
    bkt(1)
  })
}

const BKT_CODE = (kind: BktKind): string => `int n, k, st[20];

${kind === 'comb' ? '' : `bool valid(int p) {
    for (int i = 1; i < p; i++)
        if (st[i] == st[p]) return false;
    return true;
}

`}void bkt(int p) {
    for (int v = ${kind === 'comb' ? 'st[p - 1] + 1' : '1'}; v <= n; v++) {
        st[p] = v;                                   //@set
${kind === 'comb' ? '' : '        if (valid(p))                                //@valid\n'}${kind === 'comb' ? '        if (p == k) afis();                          //@sol\n        else bkt(p + 1);                             //@deeper' : `            if (p == ${kind === 'perm' ? 'n' : 'k'}) afis();                      //@sol\n            else bkt(p + 1);                         //@deeper`}
    }
}                                                    //@back`

const perm: Algo = {
  id: 'perm', name: 'Permutations', ro: 'Permutări (backtracking)', group: 'Backtracking',
  about: 'Builds the solution one level at a time in the stack st[1..n]. At each level it tries every value; a value already used is not valid. A full stack is a solution; when a level runs out of values, go back one level.',
  params: [{ key: 'n', label: 'n', kind: 'int', def: '3', min: 1, max: 5 }],
  code: BKT_CODE('perm'),
  run: (p) => backtracking('perm', readInt(p.n, perm.params[0]), 0)
}

const aranj: Algo = {
  id: 'aranj', name: 'Arrangements', ro: 'Aranjamente (backtracking)', group: 'Backtracking',
  about: 'Like permutations, but the stack has only k levels: ordered choices of k different values from 1..n.',
  params: [{ key: 'n', label: 'n', kind: 'int', def: '4', min: 1, max: 6 }, { key: 'k', label: 'k', kind: 'int', def: '2', min: 1, max: 6 }],
  code: BKT_CODE('aranj'),
  run: (p) => {
    const n = readInt(p.n, aranj.params[0])
    const k = readInt(p.k, aranj.params[1])
    if (k > n) throw new Error('k must be at most n')
    return backtracking('aranj', n, k)
  }
}

const comb: Algo = {
  id: 'comb', name: 'Combinations', ro: 'Combinări (backtracking)', group: 'Backtracking',
  about: 'Subsets of k values from 1..n where order does not matter. Keeping the stack increasing (each value bigger than the one below it) means no check is needed and no subset appears twice.',
  params: [{ key: 'n', label: 'n', kind: 'int', def: '5', min: 1, max: 7 }, { key: 'k', label: 'k', kind: 'int', def: '3', min: 1, max: 7 }],
  code: BKT_CODE('comb'),
  run: (p) => {
    const n = readInt(p.n, comb.params[0])
    const k = readInt(p.k, comb.params[1])
    if (k > n) throw new Error('k must be at most n')
    return backtracking('comb', n, k)
  }
}

export const ALGOS: Algo[] = [bubble, selection, insertion, merge, binary, interclasare, frecventa, sieve, fact, fib, gcd, perm, aranj, comb]

/** The code without its //@ markers, and the line index of each marker. */
export function splitCode(code: string): { lines: string[]; at: Record<string, number> } {
  const at: Record<string, number> = {}
  const lines = code.split('\n').map((l, i) => {
    const m = /\s*\/\/@(\w+)\s*$/.exec(l)
    if (!m) return l
    at[m[1]] ??= i
    return l.slice(0, m.index)
  })
  return { lines, at }
}
