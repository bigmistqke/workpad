// A local remote on the shared server: stand-ins for two worktrees' servers, each on a free port with
// a `.workpad/server.json`. The overview lists their projects under the remote's name and the
// folder's, links them to their own ports (no tunnel), leaves out a server that isn't running, and
// lists it once it starts.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { IndexProject } from './define.ts'
import { createHub } from './hub.ts'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-hub-local-')))
const servers: http.Server[] = []
after(() => {
  for (const s of servers) {
    s.closeAllConnections()
    s.close()
  }
  fs.rmSync(root, { recursive: true, force: true })
})

const plan = (dir: string, title: string): IndexProject => ({
  entry: 'wt',
  group: 'worktrees',
  name: '',
  label: 'worktrees',
  dir,
  base: '',
  pages: [
    {
      page: 'plan',
      title,
      badges: '',
      labels: [],
      url: '/plan',
      mtime: Date.now(),
      updated: Date.now(),
      open: [],
      unread: 0,
      unreceived: 0,
      first: { question: null, unreceived: null, unread: null, any: null },
      tasks: [],
    },
  ],
  active: Date.now(),
  chats: [],
})

/** A worktree's server: its index as `set` gives it, its stream told on `set`; its port recorded in its server.json. */
async function worktree(name: string, title: string, { record = true } = {}) {
  const dir = path.join(root, 'wt', name)
  fs.mkdirSync(path.join(dir, '.workpad'), { recursive: true })
  let index = [plan(dir, title)]
  const streams = new Set<http.ServerResponse>()
  const server = http.createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname
    if (p === '/api/wp/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(': streaming\n\n')
      streams.add(res)
      req.on('close', () => streams.delete(res))
      return
    }
    const body = p === '/api/wp/health' ? { ok: true, dir } : p === '/api/wp/index' ? index : null
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  servers.push(server)
  const port = (server.address() as AddressInfo).port
  const start = () => fs.writeFileSync(path.join(dir, '.workpad', 'server.json'), JSON.stringify({ port, pid: process.pid }))
  if (record) start()
  return {
    port,
    start,
    set(title: string) {
      index = [plan(dir, title)]
      for (const res of streams) res.write(`event: event\nid: 1\ndata: {}\n\n`)
    },
  }
}

const cmux = await worktree('cmux', 'Plan of cmux')
const reveal = await worktree('reveal', 'Plan of reveal')
const idle = await worktree('idle', 'Plan of idle', { record: false })
// a folder without a .workpad/ is no match
fs.mkdirSync(path.join(root, 'wt', 'plain'))

const machine = path.join(root, 'machine')
fs.mkdirSync(machine)
fs.writeFileSync(
  path.join(machine, 'config.json'),
  JSON.stringify({ entries: {}, remotes: { dev: { type: 'local', path: '~/wt/*' } } }),
)
const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
const server = http.createServer((req, res) => void hub.handle(req, res))
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
after(() => {
  hub.close()
  server.closeAllConnections()
  server.close()
})

async function until<T>(read: () => T | Promise<T>, expected: (v: T) => boolean, ms = 8000): Promise<T> {
  const end = Date.now() + ms
  let last: T
  for (;;) {
    last = await read()
    if (expected(last)) return last
    if (Date.now() > end) assert.fail(`still ${JSON.stringify(last)}`)
    await new Promise(r => setTimeout(r, 30))
  }
}
const index = async () => (await (await fetch(`${base}/api/wp/index`)).json()) as IndexProject[]

test("each running server's projects are listed under the remote and its folder, their links at its own port", async () => {
  const all = await until(index, x => x.length === 2)
  assert.deepEqual(all.map(p => p.base), ['/dev/cmux', '/dev/reveal'])
  const [p] = all
  assert.equal(p!.entry, 'dev')
  assert.equal(p!.label, 'dev: cmux')
  assert.equal(p!.url, `http://localhost:${cmux.port}/`)
  assert.equal(p!.pages[0]!.url, `http://localhost:${cmux.port}/plan`)
  assert.equal(p!.pages[0]!.title, 'Plan of cmux')
  assert.equal(p!.unreachable, undefined)
  assert.equal(all[1]!.pages[0]!.url, `http://localhost:${reveal.port}/plan`)
  assert.deepEqual(
    ((await (await fetch(`${base}/api/wp/index?entry=dev`)).json()) as IndexProject[]).length,
    2,
  )
})

test('the overview lists them with their own links, and no state chip of a tunnel', async () => {
  const page = await (await fetch(`${base}/`)).text()
  assert.ok(page.includes(`href="http://localhost:${cmux.port}/plan"`))
  assert.ok(page.includes(`data-wp-base="/dev/reveal"`))
  // not in the top bar, which links to each remote's own overview; a row of Servers ▾ instead, up while a server runs
  assert.ok(!page.includes('class="wp-board-remote"'))
  const menu = /<div id="wp-filter-servers"[\s\S]*?<\/label\s*>\s*<\/div>/.exec(page)?.[0] ?? ''
  const rows = [...menu.matchAll(/<label class="wp-filter-row"([^>]*)>([\s\S]*?)<\/label/g)].map(m => [m[1]!.trim(), /value="([^"]+)"/.exec(m[2]!)![1]])
  assert.deepEqual(rows, [['', 'root'], ['data-state="up"', 'dev']])
})

test('a server that is not running is not listed, and is when it starts', async () => {
  assert.equal((await index()).some(p => p.base === '/dev/idle'), false)
  idle.start()
  const all = await until(index, x => x.some(p => p.base === '/dev/idle'))
  assert.equal(all.find(p => p.base === '/dev/idle')!.url, `http://localhost:${idle.port}/`)
})

test('its index is read again when its stream tells of an event', async () => {
  cmux.set('Plan of cmux, again')
  await until(index, x => x.find(p => p.base === '/dev/cmux')?.pages[0]?.title === 'Plan of cmux, again')
})

test('a server that stops is dropped from the list', async () => {
  fs.rmSync(path.join(root, 'wt/idle/.workpad/server.json'))
  await until(index, x => !x.some(p => p.base === '/dev/idle'))
})

test("the remote's row says it is not running when no server is", async () => {
  for (const n of ['cmux', 'reveal']) fs.rmSync(path.join(root, 'wt', n, '.workpad/server.json'))
  const page = await until(async () => (await fetch(`${base}/`)).text(), html => html.includes('data-state="down"'))
  assert.match(page, /wp-filter-count">not running</)
  for (const n of ['cmux', 'reveal']) fs.writeFileSync(path.join(root, 'wt', n, '.workpad/server.json'), JSON.stringify({ port: n === 'cmux' ? cmux.port : reveal.port, pid: 1 }))
  await until(index, x => x.length === 2)
})

test('a remote taken out of the config is gone from the list', async () => {
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ entries: {} }))
  hub.rescan()
  await until(index, x => x.length === 0)
})
