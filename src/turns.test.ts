// A turn end a hook records (turns.ts) is bookkeeping: the project's server doesn't load its config
// afresh for it, as it does for a file the config could import. The Stop hook records one after
// every turn, and each reload re-read every page.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from './config.ts'
import { createServer } from './server.ts'
import { recordTurn } from './turns.ts'
import { padsFolder } from '../test/fixture.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-turns-'))
const wp = path.join(dir, '.workpad')
fs.writeFileSync(path.join(padsFolder(dir), 'plan.md'), '# Plan\n')
// each load of the config counts itself
fs.writeFileSync(path.join(wp, 'helper.ts'), 'export const x = 0\n')
fs.writeFileSync(
  path.join(wp, 'config.ts'),
  "import './helper.ts'\nconst g = globalThis as { wpLoads?: number }\ng.wpLoads = (g.wpLoads ?? 0) + 1\nexport default {}\n",
)
const loads = () => (globalThis as { wpLoads?: number }).wpLoads ?? 0
const proj = projectAt(dir)!
const server = createServer(proj)
const http_ = http.createServer((req, res) => void server.handle(req, res))
await new Promise<void>(r => http_.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(http_.address() as AddressInfo).port}`
after(() => {
  server.close()
  http_.closeAllConnections()
  http_.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

test('a turn end recorded leaves the config loaded; a file the config imports reloads it', async () => {
  await (await fetch(`${base}/api/wp/status`)).json()
  const before = loads()
  assert.ok(before >= 1, 'the config loaded')
  recordTurn(wp, 'session-a', false)
  recordTurn(wp, 'session-a', true)
  await sleep(800)
  await (await fetch(`${base}/api/wp/status`)).json()
  assert.equal(loads(), before, 'no reload for a turn end')
  // the watch is live: a file the config imports loads it afresh
  fs.writeFileSync(path.join(wp, 'helper.ts'), 'export const x = 1\n')
  const until = Date.now() + 5000
  while (loads() === before && Date.now() < until) {
    await sleep(100)
    await (await fetch(`${base}/api/wp/status`)).json()
  }
  assert.ok(loads() > before, 'reloaded for a source file')
})
