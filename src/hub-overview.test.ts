// What the shared server's overview costs: tabs asking at once share one render of what it lists,
// and the changes its tabs are told are paced by what that render took.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createHub } from './hub.ts'
import { padsFolder } from '../test/fixture.ts'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-hub-overview-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))

const dirs = ['one', 'two'].map(name => {
  const dir = path.join(root, 'p', name)
  fs.writeFileSync(path.join(padsFolder(dir), 'plan.md'), `# Plan of ${name}\n`)
  return dir
})
const plan = path.join(dirs[0]!, '.workpad', 'pads', 'plan.md')
const log = path.join(dirs[0]!, '.workpad', 'events.ndjson')
const machine = path.join(root, 'machine')
fs.mkdirSync(machine)
fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root: { include: ['~/p/*'] } }))

const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
const server = http.createServer((req, res) => void hub.handle(req, res))
server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
after(() => {
  hub.close()
  server.closeAllConnections()
  server.close()
})
await hub.ready()

// How often the overview's render looked at one project's pad: each render of what it lists does,
// whatever else it keeps. `slow` makes each look take that long, as a big root's render does.
let looks = 0
let slow = 0
const statSync = fs.statSync
fs.statSync = ((file: fs.PathLike, ...rest: unknown[]) => {
  if (file === plan) {
    looks++
    if (slow) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, slow)
  }
  return (statSync as (...a: unknown[]) => unknown)(file, ...rest)
}) as typeof fs.statSync
after(() => (fs.statSync = statSync))

const render = async () => {
  const res = await fetch(`${base}/api/wp/render?pad=`)
  assert.equal(res.status, 200)
  return ((await res.json()) as { html: string }).html
}
const append = (type: string) =>
  fs.appendFileSync(
    log,
    JSON.stringify({ id: `${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`, ts: new Date().toISOString(), pad: 'plan', type, action: null, data: {}, from: 'cli' }) + '\n',
  )
// after a change, until the hub has heard it and told the tabs (at most a second after the last)
const heard = () => new Promise(r => setTimeout(r, 1600))
/** The looks one render of what the overview lists takes, made anew by a change to the log. */
const oneRender = async () => {
  append('test:change')
  await heard()
  looks = 0
  await render()
  return looks
}

test('overview renders asked at once share one: three tabs cost what one does', async () => {
  // the first render looks once more than the next ones (what it keeps from then on)
  await oneRender()
  const one = await oneRender()
  assert.ok(one > 0, 'a render looks at the pads')
  append('test:change')
  await heard()
  looks = 0
  const [a, b, c] = await Promise.all([render(), render(), render()])
  assert.equal(looks, one)
  assert.equal(a, b)
  assert.equal(b, c)
})

test('asked again with nothing changed, the overview is not made again; after a change it is, and shows it', async () => {
  await oneRender()
  looks = 0
  await render()
  assert.equal(looks, 0)
  // a page's change, heard by the hub a moment later: the next render is made anew, with it
  fs.writeFileSync(plan, '# Plan, renamed\n')
  const deadline = Date.now() + 5000
  let html = ''
  while (!(html = await render()).includes('Plan, renamed') && Date.now() < deadline) await new Promise(r => setTimeout(r, 50))
  assert.match(html, /Plan, renamed/)
  assert.ok(looks > 0)
})

test("the overview's tabs are told of changes at most once in twice what its last render took", async () => {
  // a render that takes at least its looks at the pad, 200 ms each (four: ~0.8 s), as a big root's does
  slow = 200
  append('test:change')
  await heard()
  looks = 0
  await render()
  // what the render took at least, as the hub measures it (a busy machine adds to what a test sees)
  const took = looks * slow
  slow = 0
  assert.ok(2 * took > 1000, `a slow render: ${took} ms`)
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/wp/live?pad=&dir`)
  const told: number[] = []
  ws.onmessage = e => {
    if (JSON.parse(String(e.data)).event === 'change') told.push(performance.now())
  }
  assert.ok(await new Promise(r => ((ws.onopen = () => r(true)), (ws.onerror = () => r(false)))))
  // a log written to all the time, as many sessions write theirs; no tab renders meanwhile
  const writing = setInterval(() => append('test:change'), 100)
  try {
    await new Promise(r => setTimeout(r, 5000))
  } finally {
    clearInterval(writing)
    ws.close()
  }
  assert.ok(told.length >= 2, `told ${told.length} times`)
  for (let i = 1; i < told.length; i++) assert.ok(told[i]! - told[i - 1]! >= 2 * took * 0.95, `${told[i]! - told[i - 1]!} ms apart, after a render of ${took} ms`)
})
