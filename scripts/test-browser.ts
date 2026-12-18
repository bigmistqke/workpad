/**
 * `npm run test:browser`: runs the browser test files, the slowest first and several at a time.
 *
 * `npm run test:browser`: every browser test file (test/browser/*.test.ts), or the files given,
 * the slowest first and several at a time (scripts/browser-pool.ts). Other arguments, those that
 * start with `-`, go to each file's node --test (say, --test-name-pattern).
 */
import fs from 'node:fs'
import path from 'node:path'
import { runBrowserTests } from './browser-pool.ts'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const given = process.argv.slice(2)
const args = given.filter(a => a.startsWith('-'))
let files = given.filter(a => !a.startsWith('-'))
if (!files.length)
  files = fs
    .readdirSync(path.join(root, 'test', 'browser'))
    .filter(f => f.endsWith('.test.ts'))
    .map(f => path.join('test', 'browser', f))
process.exit(await runBrowserTests(files, args))
