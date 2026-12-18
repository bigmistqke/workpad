/**
 * `npm run test:changed`: runs only the tests the changes against main can break.
 *
 * `npm run test:changed`: the tests that the changes against main can break, and no others: the unit
 * tests, then the browser tests (`--unit` or `--browser`: only those). A change is what `git diff
 * main...HEAD` lists, with what the working tree adds (staged, unstaged and new files; not .claude/);
 * `--since <ref>` compares with another commit than main (`--since HEAD`: what isn't committed).
 *
 * A unit test file runs when it, or a file it imports (directly or through others), changed.
 * A browser test file runs when
 *   - it changed itself, or a helper of test/browser/ it imports did;
 *   - its name has a changed file's base name as one of its dash-separated words (src/listen.ts:
 *     listen.test.ts; plugins/chat/…: chat-dock.test.ts, the plugin's folder name counting too);
 *   - it names a changed file's module path (`src/loader.ts`), or for a plugin its package export
 *     (`@bigmistqke/workpad/chat`).
 * Every test runs when what all of them use changed (package.json, the build, test/browser/project.ts
 * for the browser tests). `--list` prints the choice and runs nothing; other arguments that start
 * with `-` go to node --test (say, --test-name-pattern).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { runBrowserTests } from './browser-pool.ts'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
const flags = process.argv.slice(2)
const sinceAt = flags.indexOf('--since')
const since = sinceAt >= 0 ? flags.splice(sinceAt, 2)[1]! : 'main'
const changed = [
  ...new Set([
    ...git('diff', '--name-only', `${since}...HEAD`),
    ...git('diff', '--name-only', 'HEAD'),
    ...git('ls-files', '--others', '--exclude-standard'),
  ]),
].filter(f => !f.startsWith('.claude/'))
const list = flags.includes('--list')
const only = flags.includes('--unit') ? 'unit' : flags.includes('--browser') ? 'browser' : null
const args = flags.filter(a => a.startsWith('-') && !['--list', '--unit', '--browser'].includes(a))

/** What every test depends on: a change to it runs them all. */
const EVERYTHING = new Set(['package.json', 'package-lock.json', 'tsconfig.json'])
/** ... and every browser test. */
const EVERY_BROWSER = new Set(['test/browser/project.ts', 'build.ts'])
/** Base names too common to say which browser test a file is for. */
const VAGUE = new Set(['index', 'client', 'style', 'types', 'util', 'utils', 'main', 'README'])

const all = changed.filter(f => EVERYTHING.has(f))
console.log(`test:changed: ${changed.length} file(s) changed against ${since}`)
if (all.length) console.log(`test:changed: every test: ${all.join(', ')} changed`)

/** The *.test.ts files below `dir`, relative to the repository. */
function testsIn(dir: string): string[] {
  return (fs.readdirSync(path.join(root, dir), { recursive: true }) as string[])
    .filter(f => f.endsWith('.test.ts') && !f.split(path.sep).includes('node_modules'))
    .map(f => path.join(dir, f).split(path.sep).join('/'))
    .sort()
}

// ---- unit tests: by what they import ----------------------------------------------------------------

const IMPORT = /(?:\bfrom|\bimport\(?)\s*['"](\.{1,2}\/[^'"]+)['"]/g
/** A relative import as the file it names: as written, or with .ts, .tsx or /index.ts added. */
function resolve(from: string, spec: string): string | null {
  const base = path.join(path.dirname(from), spec)
  for (const f of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')])
    if (fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile()) return f.split(path.sep).join('/')
  return null
}
const importsOf = new Map<string, string[]>()
function imports(file: string): string[] {
  let out = importsOf.get(file)
  if (out) return out
  out = []
  if (/\.(ts|tsx|js|mjs)$/.test(file))
    for (const m of fs.readFileSync(path.join(root, file), 'utf8').matchAll(IMPORT)) {
      const f = resolve(file, m[1]!)
      if (f) out.push(f)
    }
  importsOf.set(file, out)
  return out
}
/** The changed files `test` imports, itself included: what it is run for. */
function reach(test: string, wanted: Set<string>): string[] {
  const seen = new Set([test])
  const queue = [test]
  for (let f = queue.shift(); f; f = queue.shift())
    for (const g of imports(f))
      if (!seen.has(g)) {
        seen.add(g)
        queue.push(g)
      }
  return [...seen].filter(f => wanted.has(f))
}

function unitTests(): string[] {
  const tests = [...testsIn('src'), ...testsIn('plugins')]
  if (all.length) return tests
  const wanted = new Set(changed)
  const chosen: string[] = []
  for (const test of tests) {
    const hit = reach(test, wanted)
    if (!hit.length) continue
    chosen.push(test)
    console.log(`  ${test}: ${hit[0] === test ? 'changed itself' : `imports ${hit.join(', ')}`}`)
  }
  return chosen
}

// ---- browser tests: by name, by what they name -----------------------------------------------------

function browserTests(): string[] {
  const dir = path.join(root, 'test', 'browser')
  const tests = fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.test.ts'))
    .sort()
  const every = changed.filter(f => EVERY_BROWSER.has(f))
  if (all.length || every.length) {
    if (every.length) console.log(`  every browser test: ${every.join(', ')} changed, which they all use`)
    return tests.map(t => `test/browser/${t}`)
  }
  const why = new Map<string, string[]>()
  const add = (test: string, reason: string) => why.set(test, [...(why.get(test) ?? []), reason])
  for (const test of tests) {
    const file = `test/browser/${test}`
    const text = fs.readFileSync(path.join(dir, test), 'utf8')
    const words = test.slice(0, -'.test.ts'.length).split('-')
    for (const f of changed) {
      if (f === file) {
        add(test, 'changed itself')
        continue
      }
      if (f.startsWith('test/browser/')) {
        // a helper of the browser tests: the tests that import it
        if (!f.endsWith('.test.ts') && text.includes(`'./${path.basename(f)}'`)) add(test, `imports ${f}`)
        continue
      }
      if (!/\.(ts|tsx|js|css|html)$/.test(f)) continue
      const base = path.basename(f).replace(/\.[^.]+$/, '')
      const plugin = /^plugins\/([^/]+)\//.exec(f)?.[1]
      const names = [base, plugin].filter((n): n is string => !!n && !VAGUE.has(n))
      const named = names.find(n => words.includes(n))
      if (named) add(test, `named after ${f} (${named})`)
      else if (text.includes(f)) add(test, `names ${f}`)
      else if (plugin && text.includes(`@bigmistqke/workpad/${plugin}'`)) add(test, `uses the ${plugin} plugin (${f})`)
    }
  }
  for (const [test, reasons] of why) console.log(`  ${test}: ${reasons.join('; ')}`)
  return [...why.keys()].map(t => `test/browser/${t}`)
}

let unit: string[] = []
let browser: string[] = []
if (only !== 'browser') {
  console.log('test:changed: unit tests')
  unit = unitTests()
  console.log(`  ${unit.length ? `${unit.length} file(s)` : 'none'}`)
}
if (only !== 'unit') {
  console.log('test:changed: browser tests')
  browser = browserTests()
  console.log(`  ${browser.length ? `${browser.length} file(s)` : 'none'}`)
}
if (list) process.exit(0)

let code = 0
if (unit.length) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'test-unit.ts'), ...args, ...unit], {
    cwd: root,
    stdio: 'inherit',
  })
  code ||= r.status ?? 1
}
if (browser.length) code ||= await runBrowserTests(browser, args)
process.exit(code)
