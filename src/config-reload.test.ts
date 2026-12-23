// A project's server loads its config afresh only for a file the config is made of: the config file
// (changed, made or removed) and the local files it imports. Any other file in .workpad/ (the
// server's record, turn ends, tunnels' pids, a file nothing imports) leaves it loaded.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from './config.ts'
import { createServer } from './server.ts'
import { padsFolder } from '../test/fixture.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-config-reload-'))
const wp = path.join(dir, '.workpad')
fs.writeFileSync(path.join(padsFolder(dir), 'plan.md'), '# Plan\n')
fs.mkdirSync(path.join(wp, 'lib'))
fs.writeFileSync(path.join(wp, 'lib', 'helper.ts'), 'export const x = 0\n')
// each load of the config counts itself
fs.writeFileSync(
  path.join(wp, 'config.ts'),
  "import './lib/helper.ts'\nconst g = globalThis as { wpLoads?: number }\ng.wpLoads = (g.wpLoads ?? 0) + 1\nexport default {}\n",
)
const loads = () => (globalThis as { wpLoads?: number }).wpLoads ?? 0
const server = createServer(projectAt(dir)!)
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
const status = async () => void (await (await fetch(`${base}/api/wp/status`)).json())
/** Ask until the config loaded more than `before` times, or 5 s passed. */
const reloaded = async (before: number) => {
  const until = Date.now() + 5000
  while (loads() === before && Date.now() < until) {
    await sleep(50)
    await status()
  }
  return loads() > before
}

test('files in .workpad/ that the config does not import leave it loaded', async () => {
  await status()
  const before = loads()
  assert.ok(before >= 1, 'the config loaded')
  fs.writeFileSync(path.join(wp, 'notes.json'), '{}\n')
  fs.writeFileSync(path.join(wp, 'scratch.ts'), 'export const y = 1\n')
  fs.writeFileSync(path.join(wp, 'lib', 'other.ts'), 'export const z = 1\n')
  fs.mkdirSync(path.join(wp, 'tunnels'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'tunnels', 'mini.json'), '{"pid":1}\n')
  await sleep(800)
  await status()
  assert.equal(loads(), before, 'no reload')
})

test('a file the config imports, changed, loads it afresh', async () => {
  await status()
  const before = loads()
  fs.writeFileSync(path.join(wp, 'lib', 'helper.ts'), 'export const x = 1\n')
  assert.ok(await reloaded(before), 'reloaded for an imported file')
})

test('the config file removed, and made again, loads it afresh each time', async () => {
  await status()
  const config = fs.readFileSync(path.join(wp, 'config.ts'), 'utf8')
  fs.rmSync(path.join(wp, 'config.ts'))
  // without its config file the project has the defaults: nothing counts that load, so see the
  // config made again load
  await sleep(500)
  const before = loads()
  fs.writeFileSync(path.join(wp, 'config.ts'), config)
  assert.ok(await reloaded(before), 'reloaded for the config made again')
})
