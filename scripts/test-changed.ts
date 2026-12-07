// `npm run test:browser:changed`: the browser tests that the changes against main can break, and no
// others. A change is what `git diff main...HEAD` lists, with what the working tree adds (staged,
// unstaged and new files). A test file runs when
//   - it changed itself, or a helper of test/browser/ it imports did;
//   - its name has a changed file's base name as one of its dash-separated words (src/listen.ts:
//     listen.test.ts; plugins/chat/…: chat-dock.test.ts, the plugin's folder name counting too);
//   - it names a changed file's module path (`src/loader.ts`), or for a plugin its package export
//     (`@bigmistqke/workpad/chat`).
// The whole suite runs when test/browser/project.ts, which every test uses, or the build changed.
// `--list` prints the choice and runs nothing; other arguments go to node --test (say,
// --test-name-pattern).
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
const changed = [
  ...new Set([
    ...git('diff', '--name-only', 'main...HEAD'),
    ...git('diff', '--name-only', 'HEAD'),
    ...git('ls-files', '--others', '--exclude-standard'),
  ]),
]

/** What every browser test depends on: a change to it runs them all. */
const EVERYTHING = new Set(['test/browser/project.ts', 'build.ts', 'package.json', 'package-lock.json'])
/** Base names too common to say which test a file is for. */
const VAGUE = new Set(['index', 'client', 'style', 'types', 'util', 'utils', 'main', 'README'])

const dir = path.join(root, 'test', 'browser')
const tests = fs
  .readdirSync(dir)
  .filter(f => f.endsWith('.test.ts'))
  .sort()
const flags = ['--test', '--test-force-exit', '--test-concurrency=4']
const list = process.argv.includes('--list')
const run = (files: string[]) => {
  if (list) process.exit(0)
  const args = process.argv.slice(2)
  const r = spawnSync(process.execPath, [...flags, ...files, ...args], { cwd: root, stdio: 'inherit' })
  process.exit(r.status ?? 1)
}

const everything = changed.filter(f => EVERYTHING.has(f))
if (everything.length) {
  console.log(`test:browser:changed: the whole suite: ${everything.join(', ')} changed, which every browser test uses`)
  run(tests.map(t => path.join('test', 'browser', t)))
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

console.log(`test:browser:changed: ${changed.length} file(s) changed against main`)
if (!why.size) {
  console.log('test:browser:changed: no browser test is for them; nothing to run')
  process.exit(0)
}
for (const [test, reasons] of why) console.log(`  ${test}: ${reasons.join('; ')}`)
run([...why.keys()].map(t => path.join('test', 'browser', t)))
