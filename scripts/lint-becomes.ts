/**
 * Checks that browser tests read the page with `becomes`, not a one-shot assert.
 *
 * Part of `npm run check`: a browser test reads the page with `becomes` (test/browser/project.ts),
 * not with a one-shot assert (DESIGN.md, Code). Flags, in test/browser/*.test.ts, an assert whose
 * argument awaits a read of the page: `assert.x(await …)` where what is awaited reads it.
 *
 * The rule is lexical, on the source with its strings and comments blanked:
 *   - an assert is `assert.<name>(…)`; an argument of it is flagged when it has an `await` of its
 *     own (not one inside a function the argument passes) and a read after it;
 *   - a read is a call of a method that reads a locator, a frame or the page (READS), any other
 *     call on `page.` or `frame.` that is not an action (ACTIONS), or a call of a helper that reads;
 *   - a helper is a function declared in the test file or exported by a helper module of
 *     test/browser/ (project.ts and the others) that reads and does no action: a helper that clicks,
 *     types, sets a property or calls the server and then returns something is a step of the test,
 *     not a read.
 * It misses what it can't see this way (a read stored in a variable first, a helper's helper in
 * another file); it does not flag what isn't a read of the page.
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const dir = path.join(root, 'test', 'browser')

/** Methods that read a locator, a frame or the page (or find what to read). */
const READS = new Set([
  'locator',
  'getByText',
  'getByRole',
  'getByLabel',
  'getByTestId',
  'getByPlaceholder',
  'getByAltText',
  'getByTitle',
  'frameLocator',
  'contentFrame',
  'evaluate',
  'evaluateAll',
  '$eval',
  '$$eval',
  '$',
  '$$',
  'textContent',
  'innerText',
  'innerHTML',
  'getAttribute',
  'inputValue',
  'count',
  'isVisible',
  'isHidden',
  'isChecked',
  'isEnabled',
  'isDisabled',
  'isEditable',
  'boundingBox',
  'allTextContents',
  'allInnerTexts',
])

/** Methods that act on the page: a helper calling one is a step, not a read. */
const ACTIONS = new Set([
  'click',
  'dblclick',
  'tap',
  'fill',
  'press',
  'pressSequentially',
  'type',
  'check',
  'uncheck',
  'setChecked',
  'hover',
  'focus',
  'blur',
  'goto',
  'reload',
  'goBack',
  'goForward',
  'dragTo',
  'selectOption',
  'selectText',
  'setInputFiles',
  'dispatchEvent',
  'scrollIntoViewIfNeeded',
  'setViewportSize',
  'bringToFront',
  'close',
  'down',
  'up',
  'move',
  'wheel',
  'insertText',
  'waitForTimeout',
  'waitForSelector',
  'waitForFunction',
  'waitForURL',
  'waitForLoadState',
  'waitForEvent',
  'waitFor',
  'route',
  'exposeFunction',
  'addInitScript',
  'setContent',
  'newPage',
  'newContext',
])
/** Calls that reach the server or the CLI: a helper calling one is a step too. */
const COMMANDS = /\b(?:call|fetch|run|cli|exec|execFile|spawn|send|post|write|writeFile|writeFileSync|append)\s*\(/

/**
 * `source` with its comments, strings, template literals and regular expressions blanked to `_`
 * (newlines kept), so offsets and lines stay as they are and what is left is code.
 */
export function blank(source: string): string {
  const out = source.split('')
  const fill = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = '_'
  }
  let i = 0
  // the last code character before i, to tell a regular expression from a division
  let prev = ''
  while (i < source.length) {
    const c = source[i]!
    const next = source[i + 1]
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i)
      const to = end === -1 ? source.length : end
      fill(i, to)
      i = to
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      const to = end === -1 ? source.length : end + 2
      fill(i, to)
      i = to
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      while (j < source.length && source[j] !== c) j += source[j] === '\\' ? 2 : 1
      fill(i + 1, j)
      i = j + 1
      prev = c
    } else if (c === '/' && (prev === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /\breturn$/.test(source.slice(0, i).trimEnd()))) {
      let j = i + 1
      let inClass = false
      while (j < source.length && source[j] !== '\n') {
        if (source[j] === '\\') j++
        else if (source[j] === '[') inClass = true
        else if (source[j] === ']') inClass = false
        else if (source[j] === '/' && !inClass) break
        j++
      }
      fill(i + 1, j)
      i = j + 1
      prev = '/'
    } else {
      if (!/\s/.test(c)) prev = c
      i++
    }
  }
  return out.join('')
}

/** The offset of the bracket closing the one at `open` in blanked code, or -1. */
export function closing(code: string, open: number): number {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    const c = code[i]!
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** The arguments between `from` and `to` (exclusive) of blanked code: their [start, end) spans. */
export function split(code: string, from: number, to: number): [number, number][] {
  const spans: [number, number][] = []
  let depth = 0
  let start = from
  for (let i = from; i < to; i++) {
    const c = code[i]!
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === ',' && depth === 0) {
      spans.push([start, i])
      start = i + 1
    }
  }
  if (code.slice(start, to).trim()) spans.push([start, to])
  return spans
}

/** Whether blanked `code` reads the page: a read method, a `page.`/`frame.` call, a helper. */
export function reads(code: string, helpers: Set<string>): boolean {
  for (const m of code.matchAll(/(\.\s*)?([\w$]+)\s*(?:<[^<>()]*>)?\s*\(/g)) {
    const name = m[2]!
    if (m[1]) {
      if (READS.has(name)) return true
      const before = code.slice(0, m.index).match(/\b(page|frame)\s*$/)
      if (before && !ACTIONS.has(name)) return true
    } else if (helpers.has(name)) return true
  }
  return false
}

/** Whether blanked `code` acts on the page (a call, or setting a property) or reaches the server. */
const acts = (code: string): boolean =>
  COMMANDS.test(code) ||
  /\.(?:keyboard|mouse)\b/.test(code) ||
  /[\w$)\]]\s*(?:\.\s*[\w$]+|\])\s*(?:[-+*/]?=(?![=>]))/.test(code) ||
  [...code.matchAll(/\.\s*([\w$]+)\s*\(/g)].some(m => ACTIONS.has(m[1]!))

/**
 * The functions declared in blanked `code` with their bodies: `function name(…) {…}` and
 * `const name = (…) => …` (async or not). A body ends at its closing brace, or for an arrow without
 * braces at the end of its expression: a line break outside brackets that doesn't continue it.
 */
export function functions(code: string): Map<string, string> {
  const found = new Map<string, string>()
  const declaration = /(?:\bfunction\s*\*?\s*([\w$]+)\s*(?:<[^>]*>)?\s*\(|\b(?:const|let)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:<[^>]*>\s*)?(?:\(|[\w$]+\s*=>))/g
  for (const m of code.matchAll(declaration)) {
    const name = (m[1] ?? m[2])!
    const start = m.index
    let end = code.length
    if (m[1]) {
      // the parameters, then the body's braces
      const params = code.lastIndexOf('(', start + m[0].length - 1)
      const body = code.indexOf('{', closing(code, params))
      end = body === -1 ? end : closing(code, body) + 1
    } else {
      // `const x = (…)` is a function only with `=>` after its parentheses (and a return type)
      let body = start + m[0].length
      if (m[0].endsWith('(')) {
        const after = closing(code, body - 1) + 1
        const arrow = code.slice(after).match(/^\s*(?::[^=]*)?=>/)
        if (!arrow) continue
        body = after + arrow[0].length
      }
      let depth = 0
      for (let i = body; i < code.length; i++) {
        const c = code[i]!
        if (c === '(' || c === '[' || c === '{') depth++
        else if (c === ')' || c === ']' || c === '}') {
          if (--depth < 0) {
            end = i
            break
          }
        } else if (depth === 0 && (c === ';' || c === '\n')) {
          const line = code.slice(code.lastIndexOf('\n', i - 1) + 1, i).trim()
          const rest = code.slice(i + 1).match(/^\s*(\S)/)
          if (line && !/(=>|[=,(?:&|+\-*<>[{])$/.test(line) && !(rest && /[.?:&|+\-*)\]}]/.test(rest[1]!))) {
            end = i
            break
          }
        }
      }
    }
    if (!found.has(name)) found.set(name, code.slice(start, end))
  }
  return found
}

/** Of `bodies`, the names of those that read the page and do nothing else (see the top). */
export function readers(bodies: Map<string, string>, known: Set<string> = new Set()): Set<string> {
  const helpers = new Set(known)
  for (let grew = true; grew; ) {
    grew = false
    for (const [name, body] of bodies) {
      if (helpers.has(name)) continue
      const inner = body.slice(body.search(/[({=]/))
      if (reads(inner, helpers) && !acts(inner)) {
        helpers.add(name)
        grew = true
      }
    }
  }
  return helpers
}

export interface Finding {
  file: string
  line: number
  /** The assert's [start, end) offsets in the source, the end after its closing parenthesis. */
  span: [number, number]
}

/** The helpers that the helper modules of test/browser/ (not tests) export and that read. */
export function sharedHelpers(): Set<string> {
  const shared = new Set<string>()
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue
    const code = blank(fs.readFileSync(path.join(dir, f), 'utf8'))
    const exported = new Set(
      [...code.matchAll(/\bexport\s+(?:async\s+)?(?:function\s*\*?\s*|const\s+|let\s+)([\w$]+)/g)].map(m => m[1]!),
    )
    for (const name of readers(functions(code))) if (exported.has(name)) shared.add(name)
  }
  return shared
}

/** The asserts of `source` (a test file's) that read the page once. */
export function lint(file: string, source: string, shared: Set<string>): Finding[] {
  const code = blank(source)
  const imported = new Set<string>()
  for (const m of code.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*['"]_*['"]/g))
    for (const name of m[1]!.split(',')) imported.add(name.trim().replace(/^type\s+/, ''))
  const known = new Set([...shared].filter(name => imported.has(name)))
  const helpers = readers(functions(code), known)
  const findings: Finding[] = []
  for (const m of code.matchAll(/\bassert\s*\.\s*[\w$]+\s*\(/g)) {
    const open = m.index + m[0].length - 1
    const close = closing(code, open)
    if (close === -1) continue
    for (const [from, to] of split(code, open + 1, close)) {
      const arg = code.slice(from, to)
      const at = arg.search(/\bawait\b/)
      if (at === -1 || /=>|\bfunction\b/.test(arg.slice(0, at))) continue
      if (!reads(arg.slice(at), helpers)) continue
      findings.push({ file, line: source.slice(0, m.index).split('\n').length, span: [m.index, close + 1] })
      break
    }
  }
  return findings
}

if (import.meta.main) {
  const shared = sharedHelpers()
  const files = fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.test.ts'))
    .sort()
  const findings = files.flatMap(f =>
    lint(path.join('test', 'browser', f), fs.readFileSync(path.join(dir, f), 'utf8'), shared),
  )
  for (const { file, line } of findings)
    console.error(`${file}:${line}: an assert reads the page once; read it with becomes (test/browser/project.ts)`)
  if (findings.length) {
    console.error(`\n${findings.length} one-shot reads of the page: the page may still be changing (DESIGN.md, Code)`)
    process.exit(1)
  }
}
