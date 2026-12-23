/**
 * `npm test`: runs the unit tests.
 *
 * A test that fails runs again, up to WORKPAD_TEST_RETRIES times (default 2; 0 turns it off), the
 * passed ones skipped (node's --test-rerun-failures). One that passes on a retry is flaky, not
 * failed: the run stays green, ends with a loud warning naming it and what failed the first time,
 * and appends it to scratch/flaky.ndjson (kind `flaky`). Arguments that start with `-` go
 * to node --test.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureBundles } from './bundles.ts'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const FLAKY = path.join(root, 'scratch', 'flaky.ndjson')
const given = process.argv.slice(2)
const args = given.filter(a => a.startsWith('-'))
const files = given.filter(a => !a.startsWith('-'))
if (!files.length) files.push('src/**/*.test.ts', 'plugins/**/*.test.ts', 'scripts/**/*.test.ts')
const retries = Math.max(0, Number(process.env.WORKPAD_TEST_RETRIES ?? 2) || 0)

const env = { ...process.env }
env.NODE_COMPILE_CACHE ??= path.join(root, 'node_modules', '.cache', 'node-compile')
// `@bigmistqke/workpad*` imports resolve to the sources, not to dist/ (package.json `source` exports)
env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --conditions=source`.trim()
// the tests that start a server read its plugins' styles and clients from dist/
if (!ensureBundles()) process.exit(1)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workpad-unit-'))
const state = path.join(dir, 'state.json')
// the first try's report, kept to name what failed the first time in a test that passed on a retry
const firstReport = path.join(dir, 'first.txt')

let code = 1
for (let attempt = 0; attempt <= retries; attempt++) {
  if (attempt) console.log(`\n── unit tests: try ${attempt} of ${retries}, only the tests that failed\n`)
  const r = spawnSync(
    process.execPath,
    // not --test-force-exit: with it node writes no rerun state, and each retry runs every test
    [
      '--test',
      `--test-rerun-failures=${state}`,
      ...(attempt ? [] : ['--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=spec', `--test-reporter-destination=${firstReport}`]),
      ...args,
      ...files,
    ],
    { cwd: root, env, stdio: 'inherit' },
  )
  code = r.status ?? 1
  if (code === 0) break
}

// the tests that passed only on a retry: passed_on_attempt above 0 in the last attempt's record
let attempts: Record<string, { name: string; passed_on_attempt: number }>[] = []
try {
  attempts = JSON.parse(fs.readFileSync(state, 'utf8'))
} catch {}
let first = ''
try {
  first = fs.readFileSync(firstReport, 'utf8').replace(/\x1b\[[0-9;]*m/g, '')
} catch {}
fs.rmSync(dir, { recursive: true, force: true })

/** What the first try printed for the failing test at `at` (src/x.test.ts:12:1): its name and message, without the stack. */
function failureAt(at: string): string | undefined {
  const lines = first.split('\n')
  const start = lines.findIndex(l => l.trim() === `test at ${at}`)
  if (start < 0) return undefined
  const out: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (line.trim().startsWith('test at') || /^\s+at /.test(line) || out.length >= 12) break
    out.push(line)
  }
  return out.join('\n').trimEnd() || undefined
}

// a test that passed on a retry is no failure of the run, but a flaky test to fix or cut (DESIGN.md,
// "No flaky tests"): said loudly, with what failed the first time, and kept in scratch/flaky.ndjson
// as kind `flaky` (the browser pool's also has `failed`, for a file that never passed)
const lastTry = Object.entries(attempts.at(-1) ?? {})
const flaky = lastTry.filter(([, t]) => t.passed_on_attempt > 0)
if (flaky.length) {
  const rule = '⚠'.repeat(60)
  console.log(`\n${rule}`)
  console.log(`⚠ FLAKY: ${flaky.length} test(s) failed and passed only on a retry. Fix or cut them (scratch/flaky.ndjson):`)
  for (const [at, t] of flaky) {
    console.log(`\n  ${at} ${t.name}: passed on try ${t.passed_on_attempt}`)
    const failure = failureAt(at)
    if (failure) console.log(failure.replace(/^/gm, '    '))
  }
  console.log(`${rule}\n`)
}
if (flaky.length) {
  const now = new Date().toISOString()
  fs.mkdirSync(path.dirname(FLAKY), { recursive: true })
  fs.appendFileSync(
    FLAKY,
    flaky
      .map(([at, t]) => `${JSON.stringify({ at: now, test: `${at} ${t.name}`, kind: 'flaky', tries: t.passed_on_attempt, failure: failureAt(at) })}\n`)
      .join(''),
  )
}
process.exit(code)
