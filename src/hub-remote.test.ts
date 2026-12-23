// An ssh remote on the shared server: a stand-in ssh on PATH (test/ssh-stand-in.ts) forwards the
// tunnel's port to a stand-in for the other machine's server, whose index and stream the test
// writes. The overview lists that board's projects under the entry, links them to the tunnel's
// port, says how it stands, and keeps its last index, marked, while it can't be reached.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { IndexProject } from './define.ts'
import { createHub } from './hub.ts'
import { labelHue } from './pages/board.ts'
import { alive } from './running.ts'
import { OLDEST_REMOTE } from './remote-relay.ts'
import { freePort, sshStandIn } from '../test/ssh-stand-in.ts'
import { padsFolder } from '../test/fixture.ts'

const ssh = sshStandIn()
const env = { ...ssh.env, WORKPAD_TIMERS: 'tunnelRetry=50' }
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-hub-remote-')))
after(() => {
  ssh.remove()
  fs.rmSync(root, { recursive: true, force: true })
})

/** The other machine's project, as its server's /api/wp/index gives it. */
const plan = (title: string): IndexProject => ({
  server: 'rg',
  group: 'develop',
  name: '',
  label: 'develop',
  dir: '/Users/puck/rg/develop',
  base: '/rg/develop',
  pads: [
    {
      pad: 'plan',
      title,
      badges: '',
      labels: [],
      url: '/rg/develop/plan',
      mtime: Date.now(),
      updated: Date.now(),
      open: ['pick'],
      unread: 0,
      notReceived: 0,
      first: { question: 'form:pick', notReceived: null, unread: null, any: 'form:pick' },
      tasks: [],
    },
  ],
  active: Date.now(),
  chats: [],
})

// the other machine's server: its index and version as the test sets them, and its stream, told when it changes
let remoteIndex = [plan('Plan')]
let remoteVersion = OLDEST_REMOTE
const streams = new Set<http.ServerResponse>()
const remote = http.createServer((req, res) => {
  const p = new URL(req.url ?? '/', 'http://x').pathname
  if (p === '/api/wp/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(': streaming\n\n')
    streams.add(res)
    req.on('close', () => streams.delete(res))
    return
  }
  const body = p === '/api/wp/health' ? { ok: true, hub: true, version: remoteVersion } : p === '/api/wp/index' ? remoteIndex : null
  res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
})
await new Promise<void>(r => remote.listen(0, '127.0.0.1', r))
ssh.record({ port: (remote.address() as AddressInfo).port, pid: 1, version: '0.28.0' })
after(() => {
  remote.closeAllConnections()
  remote.close()
})

const port = await freePort()
const machine = path.join(root, 'machine')
const state = path.join(machine, 'state')
fs.mkdirSync(machine)
const config = (root: unknown, remotes: unknown = {}) =>
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root, remotes }))
config({}, { mini: { type: 'ssh', host: 'mini', localPort: port } })
const hub = createHub({ dir: machine, state, home: root, interval: 60_000, env })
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
const overview = async () => (await fetch(`${base}/`)).text()
const tunnelPid = (): number | null => {
  try {
    return JSON.parse(fs.readFileSync(path.join(state, 'tunnels', 'mini.json'), 'utf8')).pid
  } catch {
    return null
  }
}

test("the other machine's projects are in the index, under the entry, their links at the tunnel's port", async () => {
  const [p] = await until(index, x => x.length === 1)
  assert.equal(p!.server, 'mini')
  assert.equal(p!.base, '/mini/rg/develop')
  assert.equal(p!.label, 'mini: develop')
  assert.equal(p!.dir, 'mini:/Users/puck/rg/develop')
  assert.equal(p!.url, `http://localhost:${port}/rg/develop/`)
  assert.equal(p!.pads[0]!.url, `http://localhost:${port}/rg/develop/plan`)
  assert.equal(p!.unreachable, undefined)
  assert.deepEqual(
    ((await (await fetch(`${base}/api/wp/index?server=mini`)).json()) as IndexProject[]).map(x => x.base),
    ['/mini/rg/develop'],
  )
  // the browser opens its pages through the tunnel, from that machine's server
  assert.equal((await fetch(`http://localhost:${port}/api/wp/health`)).ok, true)
})

test('the overview lists them, says the board is up, and links to its pages there', async () => {
  const page = await until(overview, html => html.includes('mini: up'))
  assert.ok(page.includes(`href="http://localhost:${port}/rg/develop/plan"`))
  assert.ok(page.includes(`data-wp-base="/mini/rg/develop"`))
  assert.ok(page.includes(`href="http://localhost:${port}/"`))
})

test("with a folder of the root as well: Servers ▾ lists the root and the remote, the ssh one's state at its row's end; a remote card's `mini:` in its remote's hue", async () => {
  padsFolder(path.join(root, 'box/notes'))
  fs.writeFileSync(path.join(root, 'box/notes/.workpad/pads/todo.md'), '# Todo\n')
  config({ include: ['~/box/*'] }, { mini: { type: 'ssh', host: 'mini', localPort: port } })
  hub.rescan()
  try {
    const page = await until(overview, html => html.includes('value="root"') && html.includes('href="/notes/todo"'))
    const menu = /<div id="wp-filter-servers"[\s\S]*?<\/label\s*>\s*<\/div>/.exec(page)?.[0] ?? ''
    assert.match(page, /<button type="button" class="wp-filter-button" data-wp-filter="servers" popovertarget="wp-filter-servers">Servers: <span class="wp-filter-said">all<\/span> ▾<\/button>/)
    const rows = [...menu.matchAll(/<label class="wp-filter-row"([^>]*)>([\s\S]*?)<\/label/g)].map(m => [m[1]!.trim(), m[2]!])
    assert.deepEqual(rows.map(([state, row]) => [state, /value="([^"]+)"/.exec(row!)![1], /class="wp-filter-count">([^<]*)/.exec(row!)![1]]), [
      ['', 'root', '1 pad'],
      ['data-state="up"', 'mini', '1 pad'],
    ])
    // the name a label's chip of its colour; the root an empty slot where an ssh remote has its dot
    assert.match(rows[1]![1]!, new RegExp(`<span class="wp-label" style="--wp-label-hue:${labelHue('mini')}">mini</span`))
    assert.match(rows[0]![1]!, /wp-filter-nodot/)
    assert.match(rows[1]![1]!, /wp-board-remote-dot/)
    // a remote card: its entry's hue on it, its project `mini:` and its name; a local card as it was
    const card = (base: string) => new RegExp(`<li class="wp-board-card[^"]*" data-wp-row data-wp-base="${base}"([^>]*)>([\\s\\S]*?)</li>`).exec(page)!
    assert.match(card('/mini/rg/develop')[1]!, new RegExp(`^ data-wp-remote style="--wp-entry-hue:${labelHue('mini')}"`))
    assert.match(card('/mini/rg/develop')[2]!, /<span class="wp-board-project"><span class="wp-board-host">mini:<\/span><span class="wp-board-path">develop<\/span><\/span>/)
    assert.doesNotMatch(card('/notes')[1]!, /data-wp-remote/)
    assert.match(card('/notes')[2]!, /<span class="wp-board-project">notes<\/span>/)
    // the context menu that archives or deletes a page: on a local card, not on another machine's
    assert.match(card('/notes')[1]!, /data-wp-remove="todo"/)
    assert.doesNotMatch(card('/mini/rg/develop')[1]!, /data-wp-remove/)
  } finally {
    config({}, { mini: { type: 'ssh', host: 'mini', localPort: port } })
    hub.rescan()
    await until(index, x => x.length === 1)
  }
})

test('its index is read again when its stream tells of an event', async () => {
  remoteIndex = [plan('Plan, again')]
  for (const res of streams) res.write(`event: event\nid: 1\ndata: {}\n\n`)
  await until(index, x => x[0]?.pads[0]?.title === 'Plan, again')
})

test('a remote older than the relay takes: marked on the overview with why, until it runs a newer one', async () => {
  // its server restarted as an older workpad: its stream connects again, and its version is read
  remoteVersion = '0.30.0'
  for (const res of streams) res.destroy()
  const why = 'mini runs workpad 0.30.0, older than 0.31.0, which renamed page to pad in the API: update workpad there'
  const [p] = await until(index, x => x[0]?.unreachable === why)
  assert.equal(p!.pads[0]!.title, 'Plan, again')
  const page = await overview()
  assert.ok(page.includes(`mini: can’t reach (${why})`), 'the remote says why')
  assert.ok(page.includes(`data-wp-unreachable title="can&#39;t reach it now: ${why}"`) || page.includes(`data-wp-unreachable title="can't reach it now: ${why}"`))
  remoteVersion = OLDEST_REMOTE
  for (const res of streams) res.destroy()
  await until(index, x => x.length === 1 && x[0]!.unreachable === undefined)
})

test("while it can't be reached, the overview keeps its last index, marked, and ssh's error", async () => {
  // the other machine's server is gone: no record, and its tunnel ends
  fs.rmSync(path.join(ssh.home, '.local/state/workpad/server.json'))
  process.kill(tunnelPid()!, 'SIGKILL')
  const [p] = await until(index, x => x[0]?.unreachable?.includes('no workpad server runs on mini') ?? false)
  assert.equal(p!.pads[0]!.title, 'Plan, again')
  const page = await overview()
  assert.ok(page.includes('mini: can’t reach'))
  assert.match(page, /data-wp-unreachable title="can&#39;t reach it now: no workpad server runs on mini|data-wp-unreachable title="can't reach it now: no workpad server runs on mini/)
  // back: up again, the mark gone
  ssh.record({ port: (remote.address() as AddressInfo).port, pid: 1, version: '0.28.0' })
  await until(index, x => x.length === 1 && x[0]!.unreachable === undefined)
})

test('an ssh remote taken out of the config ends its tunnel, and the shared server closing ends the rest', async () => {
  const pid = await until(tunnelPid, p => p !== null && alive(p))
  config({})
  hub.rescan()
  await until(() => alive(pid!), a => !a)
  assert.deepEqual(await index(), [])
  config({}, { mini: { type: 'ssh', host: 'mini', localPort: port } })
  hub.rescan()
  const again = await until(tunnelPid, p => p !== null && alive(p))
  hub.close()
  await until(() => alive(again!), a => !a)
  await until(() => ssh.running(), r => r.length === 0)
})
