// The command line with the root's server, as processes: a throwaway machine folder (WORKPAD_HOME)
// and projects, `workpad` run in them.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { VERSION } from './package.ts'
import { hostRun } from '../test/host-run.ts'
import { stopChildren, stopProcess } from '../test/servers.ts'
import { padsFolder } from '../test/fixture.ts'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))
const PAGE = `# Plan\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n`

/**
 * A proxy at a port of its own, in a process of its own (the test waits on a command synchronously),
 * passing each connection on to the port the server.json `record` names when it comes: an address a
 * server is reached at that is not where it listens (the config's url). Bound to port 0 first, so
 * its address is known before the server starts, with no port chosen and let go.
 */
async function proxy(record: string): Promise<{ url: string }> {
  const script = `
    const net = require('node:net'), fs = require('node:fs')
    const server = net.createServer(conn => {
      let port
      try { port = JSON.parse(fs.readFileSync(process.argv[1], 'utf8')).port } catch { return conn.destroy() }
      const up = net.connect(port, '127.0.0.1')
      conn.pipe(up).pipe(conn)
      const end = () => (conn.destroy(), up.destroy())
      conn.on('error', end)
      up.on('error', end)
    })
    server.listen(0, '127.0.0.1', () => console.log(server.address().port))
  `
  const child = spawn(process.execPath, ['-e', script, record], { stdio: ['ignore', 'pipe', 'inherit'] })
  after(() => void child.kill())
  const port = await new Promise<string>((resolve, reject) => {
    child.stdout!.once('data', d => resolve(String(d).trim()))
    child.once('exit', code => reject(new Error(`the proxy ended (${code})`)))
  })
  return { url: `http://127.0.0.1:${port}` }
}

const until = async <T>(what: string, check: () => T | Promise<T>, timeout = 15000): Promise<NonNullable<T>> => {
  const end = Date.now() + timeout
  for (;;) {
    const v = await check()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 100))
  }
}

const health = async (port: number) => {
  try {
    return (await (await fetch(`http://127.0.0.1:${port}/api/wp/health`)).json()) as Record<string, any>
  } catch {
    return null
  }
}

/**
 * A machine folder with the root over `root/jobs/*`, two projects in it, and one outside. Its servers take any free port (port 0): `port` is the root's server's, as
 * its server.json records it.
 */
async function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-shared-')))
  const home = path.join(root, 'machine')
  fs.mkdirSync(home)
  fs.writeFileSync(
    path.join(home, 'config.json'),
    JSON.stringify({ port: 0, root: { include: [`${root}/jobs/*`] } }),
  )
  const record = path.join(home, 'state', 'server.json')
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_PORT: '0' }
  delete env.CLAUDE_CODE_SESSION_ID
  const children: ChildProcess[] = []
  const dirs: string[] = []
  const make = (rel: string) => {
    const dir = path.join(root, rel)
    padsFolder(dir)
    fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'plan.md'), PAGE)
    dirs.push(dir)
    return dir
  }
  // in the command host (one process that loaded the command line once), as a process would run it:
  // a command that fails throws, with what it printed to stderr
  const cli = (dir: string, ...args: string[]) => {
    const r = hostRun(args, dir, env)
    if (r.status !== 0) throw new Error(`Command failed: workpad ${args.join(' ')}\n${r.stderr}`)
    return r.stdout.trim()
  }
  const run = (dir: string, ...args: string[]) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: dir, env })
    let out = ''
    child.stdout!.on('data', d => (out += d))
    children.push(child)
    return Object.assign(child, { output: () => out })
  }
  after(async () => {
    await stopChildren(children)
    const pids: number[] = []
    // the servers the commands started: the root's server, and a project's own
    for (const file of [
      path.join(home, 'state', 'server.json'),
      ...dirs.map(d => path.join(d, '.workpad', 'server.json')),
    ]) {
      try {
        pids.push(JSON.parse(fs.readFileSync(file, 'utf8')).pid)
      } catch {}
    }
    await Promise.all(pids.filter(Boolean).map(pid => stopProcess(pid)))
    fs.rmSync(root, { recursive: true, force: true })
  })
  const runSync = (dir: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env, encoding: 'utf8' })
    return { stdout: r.stdout, stderr: r.stderr, status: r.status }
  }
  return {
    root,
    home,
    /** the root's server's port, as recorded (0: none recorded yet) */
    get port(): number {
      try {
        return JSON.parse(fs.readFileSync(record, 'utf8')).port ?? 0
      } catch {
        return 0
      }
    },
    env,
    make,
    cli,
    run,
    runSync,
    children,
  }
}

/** Start the root's server as a person does: `workpad serve` outside any project. */
async function serve(m: Awaited<ReturnType<typeof machine>>) {
  const child = m.run(m.root, 'serve')
  await until("the root's server", async () => m.port && (await health(m.port))?.hub)
  return child
}

test('a listen with no server waits for one, starts none, and gets the answer once one is served', async () => {
  const m = await machine()
  const a = m.make('jobs/a')
  const wait = m.run(a, 'listen', '--wait', '--pad', 'plan')
  await new Promise(r => setTimeout(r, 600))
  assert.equal(wait.exitCode, null, 'still waiting')
  assert.equal(m.port, 0, 'no server started')
  assert.ok(!fs.existsSync(path.join(m.home, 'state', 'server.json')))
  // url only finds one
  assert.throws(() => m.cli(a, 'url', 'plan'), /the server of the machine's root is not running/)
  // nor does show: the root's server is started outside the agents' sandboxes
  assert.throws(() => m.cli(a, 'show', 'plan'), /the server of the machine's root is not running/)
  assert.equal(m.port, 0, 'no server started')
  await serve(m)
  assert.equal(m.cli(a, 'show', 'plan'), `http://localhost:${m.port}/a/plan`)
  // the wait finds the server and says it listens; then the reader answers
  await until('the wait to listen', async () => {
    const listeners = (await (
      await fetch(`http://127.0.0.1:${m.port}/a/api/wp/listeners?pad=plan`)
    ).json()) as unknown[]
    return listeners.length > 0
  })
  await fetch(`http://127.0.0.1:${m.port}/a/api/wp/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pad: 'plan', type: 'pick', action: 'Send', data: { x: 'A' } }),
  })
  await until('the wait to exit', () => wait.exitCode != null)
  assert.equal(JSON.parse(wait.output()).data.x, 'A')
})

test('two projects of an entry share one server; one outside the includes runs its own', async () => {
  const m = await machine()
  const a = m.make('jobs/a')
  const b = m.make('jobs/b')
  const outside = m.make('elsewhere/c')
  await serve(m)
  assert.equal(m.cli(a, 'show', 'plan'), `http://localhost:${m.port}/a/plan`)
  assert.equal(m.cli(b, 'show', 'plan'), `http://localhost:${m.port}/b/plan`)
  assert.ok(!fs.existsSync(path.join(a, '.workpad', 'server.json')), 'no server of its own')
  const own = m.cli(outside, 'show', 'plan')
  assert.match(own, /^http:\/\/localhost:\d+\/plan$/)
  assert.notEqual(new URL(own).port, String(m.port))
  assert.ok(fs.existsSync(path.join(outside, '.workpad', 'server.json')))
})

test("with the config's url the root's server records it, and the commands reach it there and print it", async () => {
  // reached through a proxy at an address of its own, which no command would say without the url
  const m = await machine()
  const at = await proxy(path.join(m.home, 'state', 'server.json'))
  const config = path.join(m.home, 'config.json')
  fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, 'utf8')), url: at.url }))
  const a = m.make('jobs/a')
  await serve(m)
  const record = JSON.parse(fs.readFileSync(path.join(m.home, 'state', 'server.json'), 'utf8'))
  assert.equal(record.url, at.url)
  assert.equal(m.cli(a, 'show', 'plan'), `${at.url}/a/plan`)
  assert.equal(m.cli(a, 'url', 'plan', '--full'), `${at.url}/a/plan`)
  assert.equal(m.cli(a, 'url', 'plan'), '/a/plan')
})

test("$WORKPAD_URL: a project's own server records it, and its commands print it", async () => {
  const m = await machine()
  const outside = m.make('elsewhere/c')
  // reached through a proxy, to the port its server took
  const recorded = path.join(outside, '.workpad', 'server.json')
  const at = await proxy(recorded)
  m.env.WORKPAD_URL = at.url
  assert.equal(m.cli(outside, 'show', 'plan'), `${at.url}/plan`)
  const record = JSON.parse(fs.readFileSync(recorded, 'utf8'))
  assert.equal(record.url, m.env.WORKPAD_URL)
  assert.ok(record.port > 0, 'the port it took')
})

/** A stand-in for a server of the root of another version: its health, and /api/wp/shutdown. */
function fakeShared(m: Awaited<ReturnType<typeof machine>>, version: string, dir: string) {
  const script = `
    const http = require('node:http'), fs = require('node:fs')
    const [port, version, dir, file, home] = process.argv.slice(1)
    const server = http.createServer((req, res) => {
      if (req.url.startsWith('/api/wp/health')) {
        res.setHeader('content-type', 'application/json')
        return res.end(JSON.stringify({ ok: true, hub: true, pid: process.pid, version, dir: home, projects: [{ server: 'rg', dir, base: '/a' }] }))
      }
      if (req.url === '/api/wp/shutdown') { res.end('{}'); return process.exit(0) }
      res.end('fake')
    })
    // any free port, recorded as a server records the one it took
    server.listen(Number(port), '127.0.0.1', () => fs.writeFileSync(file, JSON.stringify({ port: server.address().port, pid: process.pid, version })))
  `
  fs.mkdirSync(path.join(m.home, 'state'), { recursive: true })
  const child = spawn(process.execPath, [
    '-e',
    script,
    '0',
    version,
    dir,
    path.join(m.home, 'state', 'server.json'),
    m.home,
  ])
  m.children.push(child)
  return child
}

test("a newer workpad's serve takes an older root's server over; its show only uses it", async () => {
  const m = await machine()
  const a = m.make('jobs/a')
  const old = fakeShared(m, '0.0.1', a)
  await until('the old server', async () => (await health(m.port))?.version === '0.0.1')
  // an agent's command uses it, and says it is older
  const shown = m.runSync(a, 'show', 'plan')
  assert.equal(shown.stdout.trim(), `http://localhost:${m.port}/a/plan`)
  assert.match(shown.stderr, /runs 0\.0\.1.*restart it to upgrade/)
  await new Promise(r => setTimeout(r, 500))
  assert.equal(old.exitCode, null, 'still running')
  // serve, from outside the projects, takes it over
  m.run(m.root, 'serve')
  await until('the old one to exit', () => old.exitCode != null)
  await until('the new one', async () => (await health(m.port))?.version === VERSION)
  assert.equal((await health(m.port))?.version, VERSION)
  assert.equal(JSON.parse(fs.readFileSync(path.join(m.home, 'state', 'server.json'), 'utf8')).version, VERSION)
})

test("an older workpad never replaces a newer root's server: it uses it", async () => {
  const m = await machine()
  const a = m.make('jobs/a')
  const newer = fakeShared(m, '999.0.0', a)
  await until('the newer server', async () => (await health(m.port))?.version === '999.0.0')
  assert.equal(m.cli(a, 'show', 'plan'), `http://localhost:${m.port}/a/plan`)
  await new Promise(r => setTimeout(r, 500))
  assert.equal(newer.exitCode, null, 'still running')
  assert.equal((await health(m.port))?.version, '999.0.0')
})

test('a listen without --pad in a project of an entry listens on every page of the entry', async () => {
  const m = await machine()
  const a = m.make('jobs/a')
  const b = m.make('jobs/b')
  await serve(m)
  const answer = (job: string, x: string) =>
    fetch(`http://127.0.0.1:${m.port}/${job}/api/wp/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pad: 'plan', type: 'pick', action: 'Send', data: { x } }),
    })
  const listeners = async (job: string) =>
    (await (await fetch(`http://127.0.0.1:${m.port}/${job}/api/wp/listeners?pad=plan`)).json()) as {
      agent: string | null
    }[]
  // a's own agent listens on its page; the coordinator listens on everything, from a
  const own = m.run(a, 'listen', '--wait', '--pad', 'plan', '--agent', 'a-agent')
  const coordinator = m.run(a, 'listen', '--agent', 'lead')
  await until('both to listen', async () => (await listeners('a')).length === 2)
  // held on every project of the entry, so b's page says who listens
  assert.deepEqual(
    (await listeners('b')).map(l => l.agent),
    ['lead'],
  )
  // a's answer reaches both; b's reaches the coordinator
  await answer('a', 'A')
  await until("a's listen", () => own.exitCode != null)
  assert.equal(JSON.parse(own.output()).data.x, 'A')
  await answer('b', 'B')
  const got = await until('the coordinator to have both', () =>
    coordinator.output().trim().split('\n').length === 2 ? coordinator.output().trim() : null,
  )
  const lines = got.split('\n').map(l => JSON.parse(l))
  assert.deepEqual(
    lines.map(l => l.data.x).sort(),
    ['A', 'B'],
    "everything, also what a's own agent took",
  )
  const fromB = lines.find(l => l.data.x === 'B')
  assert.equal(fromB.project, b)
  assert.equal(fromB.url, `http://localhost:${m.port}/b/plan`)
  // received in b's own log, by the coordinator
  await until("the mark in b's log", () =>
    fs.readFileSync(path.join(b, '.workpad', 'events.ndjson'), 'utf8').includes(`"by":"lead"`),
  )
})

test("the root's server writes only its state folder; its config is read, never written", async () => {
  const m = await machine()
  m.make('jobs/a')
  const before = fs.readFileSync(path.join(m.home, 'config.json'), 'utf8')
  await serve(m)
  assert.ok(fs.existsSync(path.join(m.home, 'state', 'server.json')))
  assert.ok(fs.existsSync(path.join(m.home, 'state', 'overview', '.workpad')))
  assert.deepEqual(
    fs.readdirSync(m.home).toSorted(),
    ['config.json', 'state'],
    'nothing beside the config but the state folder',
  )
  assert.equal(fs.readFileSync(path.join(m.home, 'config.json'), 'utf8'), before)
})

test("paths: what a sandbox wrapper grants the root's server", async () => {
  const m = await machine()
  m.make('jobs/a')
  // made by paths itself: a sandbox grants only folders that exist
  assert.ok(!fs.existsSync(path.join(m.home, 'state')))
  const [write, read] = [m.cli(m.root, 'paths', '--write'), m.cli(m.root, 'paths', '--read')]
  assert.ok(fs.existsSync(path.join(m.home, 'state')))
  // the entry's folder up to its wildcard, and the state folder; the config and workpad, to read
  assert.deepEqual(write.split(':'), [path.join(m.root, 'jobs'), path.join(m.home, 'state')])
  assert.deepEqual(read.split(':'), [m.home, path.resolve(path.dirname(CLI), '..')])
})

test("a machine config that can't be read stops a command, rather than it starting a server of the project's own", async t => {
  if (process.getuid?.() === 0) return t.skip('as root everything is readable')
  const m = await machine()
  const a = m.make('jobs/a')
  const config = path.join(m.home, 'config.json')
  fs.chmodSync(config, 0)
  let shown
  try {
    shown = m.runSync(a, 'show', 'plan')
  } finally {
    fs.chmodSync(config, 0o644)
  }
  assert.equal(shown.status, 1)
  assert.match(
    shown.stderr,
    /cannot read .*config\.json \(EACCES\): if this runs in a sandbox, it needs a read grant for/,
  )
  assert.ok(!fs.existsSync(path.join(a, '.workpad', 'server.json')), 'no server of its own')
})

test('a listen that runs for long hears the events of a plugin added to the config after it started', async () => {
  const m = await machine()
  const a = m.make('jobs/a')
  await serve(m)
  const listen = m.run(a, 'listen', '--pad', 'plan')
  await until('the listen to listen', async () => {
    const listeners = (await (
      await fetch(`http://127.0.0.1:${m.port}/a/api/wp/listeners?pad=plan`)
    ).json()) as unknown[]
    return listeners.length > 0
  })
  // a local plugin whose event reaches an agent, added while the listen runs (the channel is one)
  fs.mkdirSync(path.join(a, '.workpad', 'plugins'), { recursive: true })
  fs.writeFileSync(
    path.join(a, '.workpad', 'plugins', 'notes.ts'),
    "export default { name: 'notes', events: { 'notes:new': { handOut: true } } }\n",
  )
  fs.writeFileSync(
    path.join(a, '.workpad', 'config.ts'),
    "import notes from './plugins/notes.ts'\nexport default { plugins: [notes] }\n",
  )
  // the server takes the config's change up in its own time: the note is sent again until it is handed out
  const line = await until('the note to be handed out', async () => {
    await fetch(`http://127.0.0.1:${m.port}/a/api/wp/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pad: 'plan', type: 'notes:new', data: { text: 'here' } }),
    })
    return listen.output().trim()
  })
  assert.equal(JSON.parse(line.split('\n')[0]!).type, 'notes:new')
})

test('listen --unfollowed takes the pages no session follows, in every project of the entry, as that changes', async () => {
  const m = await machine()
  const a = m.make('jobs/a')
  const b = m.make('jobs/b')
  await serve(m)
  const answer = async (job: string, x: string) =>
    (await (
      await fetch(`http://127.0.0.1:${m.port}/${job}/api/wp/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pad: 'plan', type: 'pick', action: 'Send', data: { x } }),
      })
    ).json()) as { id: string }
  const listeners = async (job: string) =>
    (await (await fetch(`http://127.0.0.1:${m.port}/${job}/api/wp/listeners?pad=plan`)).json()) as {
      agent: string | null
    }[]
  const receivedBy = (dir: string, id: string) =>
    fs
      .readFileSync(path.join(dir, '.workpad', 'events.ndjson'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
      .some(e => e.type === 'workpad:received' && e.data.event === id && e.by === 'lead')

  // an answer waiting where nobody listens: a --wait hands it out at once, with where it is
  const waiting = await answer('b', 'B0')
  const first = JSON.parse(m.runSync(a, 'listen', '--unfollowed', '--wait', '--agent', 'lead').stdout) // a listen ends its process itself
  assert.equal(first.id, waiting.id)
  assert.equal(first.project, b)
  assert.equal(first.url, `http://localhost:${m.port}/b/plan`)
  assert.ok(receivedBy(b, waiting.id), "received by the coordinator, in b's own log")
  m.cli(b, 'handled', waiting.id, '--agent', 'lead')

  // a's own session listens on its page: the coordinator takes b's only
  const own = m.run(a, 'listen', '--pad', 'plan', '--agent', 'a-agent')
  await until("a's own listen", async () => (await listeners('a')).length === 1)
  const coordinator = m.run(a, 'listen', '--unfollowed', '--agent', 'lead')
  await until('the coordinator on b', async () => (await listeners('b')).some(l => l.agent === 'lead'))
  assert.deepEqual(
    (await listeners('a')).map(l => l.agent),
    ['a-agent'],
    'not on a page someone follows',
  )
  const onB = await answer('b', 'B')
  const line = await until('the coordinator to have it', () => coordinator.output().trim())
  assert.equal(JSON.parse(line).id, onB.id)
  await until('marked received', () => receivedBy(b, onB.id))

  // a's session goes: its page joins, and its answer comes to the coordinator
  own.kill()
  await until('the coordinator on a', async () => (await listeners('a')).some(l => l.agent === 'lead'))
  const onA = await answer('a', 'A')
  const both = await until('the coordinator to have both', () => {
    const lines = coordinator.output().trim().split('\n')
    return lines.length === 2 ? lines.map(l => JSON.parse(l)) : null
  })
  assert.equal(both[1].id, onA.id)
  assert.equal(both[1].project, a)

  // a project that appears meanwhile: its page joins too
  const c = m.make('jobs/c')
  await fetch(`http://127.0.0.1:${m.port}/api/wp/health?rescan`)
  await until('the coordinator on c', async () => (await listeners('c')).some(l => l.agent === 'lead'))
  const onC = await answer('c', 'C')
  await until("c's answer", () => coordinator.output().includes(onC.id))
  assert.ok(receivedBy(c, onC.id))
})

test("a session's channel moves between two projects of the root's server with `workpad -C <folder> agent ping`", async () => {
  const m = await machine()
  const a = m.make('jobs/a')
  const b = m.make('jobs/b')
  for (const dir of [a, b])
    fs.writeFileSync(
      path.join(dir, '.workpad', 'config.ts'),
      `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`,
    )
  await serve(m)
  m.env.CLAUDE_CODE_SESSION_ID = 's1'
  const ch = m.run(a, 'claude', 'channel')
  const call = (msg: object) => ch.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
  call({ method: 'notifications/initialized' })
  const pongs = () =>
    ch
      .output()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
      .filter(msg => msg.params?.meta?.type === 'pong')
      .map(msg => msg.params.content as string)
  const channels = async (rel: string) =>
    (await (await fetch(`http://127.0.0.1:${m.port}/${rel}/api/wp/channels`)).json()) as { session: string; confirmed: boolean }[]

  await until('the channel answers a ping', () => m.runSync(a, 'agent', 'ping').status === 0)
  const code = (await until('the pong', () => pongs()[0])).match(/`workpad agent ping (\w+)`/)![1]!
  assert.match(m.runSync(a, 'agent', 'ping', code).stdout, /^confirmed/)

  const moved = m.runSync(a, '-C', b, 'agent', 'ping')
  assert.equal(moved.status, 0, moved.stdout + moved.stderr)
  const there = (await until('the pong from b', () => pongs()[1], 20000)).match(/`workpad -C (\S+) agent ping (\w+)`/)!
  assert.equal(there[1], b)
  assert.match(m.runSync(a, '-C', b, 'agent', 'ping', there[2]!).stdout, /^confirmed/)
  assert.deepEqual(await channels('b'), [{ session: 's1', confirmed: true }])
  assert.deepEqual(await channels('a'), [], 'a no longer has it')
})
