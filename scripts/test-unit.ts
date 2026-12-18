/**
 * `npm test`: the unit tests (node --test), the files given or every *.test.ts in src/ and plugins/.
 *
 * A test that fails runs again, up to WORKPAD_TEST_RETRIES times (default 2; 0 turns it off), the
 * passed ones skipped (node's --test-rerun-failures). One that passes on a retry is flaky, not
 * failed: listed at the end and appended to scratch/flaky.ndjson. Arguments that start with `-` go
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
if (!files.length) files.push('src/**/*.test.ts', 'plugins/**/*.test.ts')
const retries = Math.max(0, Number(process.env.WORKPAD_TEST_RETRIES ?? 2) || 0)

const env = { ...process.env }
env.NODE_COMPILE_CACHE ??= path.join(root, 'node_modules', '.cache', 'node-compile')
// `@bigmistqke/workpad*` imports resolve to the sources, not to dist/ (package.json `source` exports)
env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --conditions=source`.trim()
// the tests that start a server read its plugins' styles and clients from dist/
if (!ensureBundles()) process.exit(1)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workpad-unit-'))
const state = path.join(dir, 'state.json')

let code = 1
for (let attempt = 0; attempt <= retries; attempt++) {
  if (attempt) console.log(`\n── unit tests: try ${attempt} of ${retries}, only the tests that failed\n`)
  const r = spawnSync(
    process.execPath,
    // not --test-force-exit: with it node writes no rerun state, and each retry runs every test
    ['--test', `--test-rerun-failures=${state}`, ...args, ...files],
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
fs.rmSync(dir, { recursive: true, force: true })
const flaky = Object.entries(attempts.at(-1) ?? {}).filter(([, t]) => t.passed_on_attempt > 0)
if (flaky.length) {
  console.log(`\n⚠ ${flaky.length} test(s) failed and passed on a retry (scratch/flaky.ndjson):`)
  for (const [at, t] of flaky) console.log(`  ${at} ${t.name}: try ${t.passed_on_attempt}`)
  const now = new Date().toISOString()
  fs.mkdirSync(path.dirname(FLAKY), { recursive: true })
  fs.appendFileSync(
    FLAKY,
    flaky.map(([at, t]) => `${JSON.stringify({ at: now, test: `${at} ${t.name}`, tries: t.passed_on_attempt })}\n`).join(''),
  )
}
process.exit(code)
