// A pad's parse is kept until its file changes or the config loads afresh: a status asked again
// parses none of the pads that stayed as they were. A tunnel's pid file (tunnel.ts) is bookkeeping,
// no reason to load the config afresh: one that kept dropping reloaded it, and so parsed every pad,
// every few seconds.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-kept-parse-'))
const wp = path.join(dir, '.workpad')
const pads = padsFolder(dir)
fs.writeFileSync(path.join(pads, 'one.md'), '# One\n\n::chat{name=talk}\n')
fs.writeFileSync(path.join(pads, 'two.md'), '# Two\n')
// each load of the config counts itself, and a plugin's `end` counts each pad parsed (it runs once a parse)
fs.writeFileSync(
  path.join(wp, 'config.ts'),
  `import './helper.ts'
const g = globalThis as { wpLoads?: number; wpParsed?: string[] }
g.wpLoads = (g.wpLoads ?? 0) + 1
export default { plugins: [{ name: 'counter', end: (pad: { id: string }) => ((g.wpParsed ??= []).push(pad.id), null) }] }
`,
)
fs.writeFileSync(path.join(wp, 'helper.ts'), 'export const x = 0\n')
const g = globalThis as { wpLoads?: number; wpParsed?: string[] }
const loads = () => g.wpLoads ?? 0
const parsed = () => g.wpParsed?.splice(0).toSorted() ?? []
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
const status = async () => (await (await fetch(`${base}/api/wp/status`)).json()) as { pad: string }[]

test('an unchanged pad is not parsed again; a changed one is', async () => {
  await status()
  assert.deepEqual(parsed(), ['one', 'two'], 'each pad parsed once at first')
  await status()
  await status()
  assert.deepEqual(parsed(), [], 'nothing parsed again')
  fs.appendFileSync(path.join(pads, 'two.md'), '\nMore.\n')
  await status()
  assert.deepEqual(parsed(), ['two'], 'only the changed pad parsed again')
})

test('rendering a pad takes its chats from the kept parse', async () => {
  await status()
  parsed()
  const res = await fetch(`${base}/api/wp/render?pad=one`)
  assert.ok(res.ok)
  // its render goes through the plugins' ends once, as it draws the page; the kept parse isn't redone
  assert.deepEqual(parsed(), ['one'])
})

test("a tunnel's pid file leaves the config and the kept parse as they are", async () => {
  await status()
  parsed()
  const before = loads()
  fs.mkdirSync(path.join(wp, 'tunnels'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'tunnels', 'mini.json'), '{"pid":1}\n')
  await sleep(400)
  fs.rmSync(path.join(wp, 'tunnels', 'mini.json'))
  await sleep(400)
  await status()
  assert.equal(loads(), before, 'no reload for a tunnel file')
  assert.deepEqual(parsed(), [], 'nothing parsed again')
})

test('a config loaded afresh drops what was kept', async () => {
  await status()
  parsed()
  const before = loads()
  // a file the config imports loads it afresh
  fs.writeFileSync(path.join(wp, 'helper.ts'), 'export const x = 1\n')
  const until = Date.now() + 5000
  while (loads() === before && Date.now() < until) await sleep(50)
  assert.ok(loads() > before, 'reloaded for a source file')
  await status()
  assert.deepEqual(parsed(), ['one', 'two'], 'every pad parsed again')
})
