// An ssh remote named in a project's config, relayed by the server that serves that one project
// (src/hub.ts, src/remote-relay.ts), and `workpad listen` on its pads without a channel. A stand-in
// ssh on PATH (test/ssh-stand-in.ts) forwards the tunnel; `mini` is a server of this workpad for
// another machine folder, in this process; `old` stands for a workpad older than the relay takes.
// The laptop's server serves its one project, in this process too, recorded where the commands find
// it; the commands run as processes.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import type { IndexProject, WpEvent } from './define.ts'
import { createHub } from './hub.ts'
import { project as projectAt } from './config.ts'
import { OLDEST_REMOTE } from './remote-relay.ts'
import { freePort, sshStandIn } from '../test/ssh-stand-in.ts'
import { padsFolder } from '../test/fixture.ts'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))
const ssh = sshStandIn()
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-remote-listen-')))
const closing: (() => unknown)[] = []
after(async () => {
  for (const close of closing.reverse()) await close()
  ssh.remove()
  fs.rmSync(root, { recursive: true, force: true })
})

const sshEnv: NodeJS.ProcessEnv = { ...ssh.env, SHELL: '/bin/sh', WORKPAD_TIMERS: 'tunnelRetry=50' }

async function until<T>(what: string, read: () => T | Promise<T>, ms = 15000): Promise<NonNullable<T>> {
  const end = Date.now() + ms
  for (;;) {
    const v = await read()
    if (v) return v as NonNullable<T>
    if (Date.now() > end) assert.fail(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 50))
  }
}
const listenOn = async (server: http.Server, port = 0) => {
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
  closing.push(
    () =>
      new Promise(r => {
        server.closeAllConnections()
        server.close(r)
      }),
  )
  return (server.address() as AddressInfo).port
}
const makeProject = (dir: string, pages: Record<string, string>, config?: string) => {
  padsFolder(dir)
  for (const [id, text] of Object.entries(pages)) fs.writeFileSync(path.join(dir, '.workpad', 'pads', `${id}.md`), text)
  if (config) fs.writeFileSync(path.join(dir, '.workpad', 'config.ts'), config)
  return dir
}
const logOf = (dir: string): WpEvent[] => {
  const file = path.join(dir, '.workpad', 'events.ndjson')
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
}

// ---- the mini: a server of this workpad serving its root, its project `develop` at /develop ----
const miniDir = makeProject(path.join(root, 'mini', 'develop'), {
  'workpad-dev': '# Workpad development\n\n::chat{name=talk}\n',
})
const miniMachine = path.join(root, 'mini-machine')
fs.mkdirSync(miniMachine)
fs.writeFileSync(path.join(miniMachine, 'config.json'), JSON.stringify({ root: { include: [`${root}/mini/*`] } }))
// as new as the relay takes, whatever this checkout's version is
const miniHub = createHub({ dir: miniMachine, state: path.join(miniMachine, 'state'), interval: 60_000, version: OLDEST_REMOTE })
closing.push(() => miniHub.close())
const miniPort = await listenOn(http.createServer((req, res) => void miniHub.handle(req, res)))
ssh.record({ port: miniPort, pid: 1, version: OLDEST_REMOTE })
await until('the mini serves develop', async () => {
  const h = (await (await fetch(`http://127.0.0.1:${miniPort}/api/wp/health`)).json()) as { projects: unknown[] }
  return h.projects.length === 1
})
/** The reader on the mini: an event of the browser's on its pad. */
const onMini = async (type: string, data: Record<string, unknown>, action: string | null = null) =>
  (await (
    await fetch(`http://127.0.0.1:${miniPort}/develop/api/wp/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pad: 'workpad-dev', type, data, action }),
    })
  ).json()) as WpEvent
/** Another agent on the mini, writing on its pad as `workpad append` does there. */
const agentOnMini = async (agent: string, text: string) => {
  const token = fs.readFileSync(path.join(miniDir, '.workpad', 'token'), 'utf8').trim()
  return (await (
    await fetch(`http://127.0.0.1:${miniPort}/develop/api/wp/append`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-workpad-token': token },
      body: JSON.stringify({ pad: 'workpad-dev', type: 'chat:message', data: { chat: 'talk', text }, agent }),
    })
  ).json()) as WpEvent
}

// ---- old: a one-project server of an older workpad ----
const oldDir = makeProject(path.join(root, 'old'), { plan: '# Plan\n' })
const oldPort = await listenOn(
  http.createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname
    if (p === '/api/wp/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(': streaming\n\n')
      return
    }
    const index: IndexProject[] = [{ server: 'root', group: '', name: '', label: 'old', dir: oldDir, base: '', pads: [], active: 0, chats: [] }]
    const body = p === '/api/wp/health' ? { ok: true, hub: true, version: '0.30.0', dir: oldDir, base: '' } : p === '/api/wp/index' ? index : null
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }),
)
fs.writeFileSync(path.join(oldDir, '.workpad', 'server.json'), JSON.stringify({ port: oldPort, pid: 1 }))

// ---- the laptop: a server of its one project, whose config names both remotes ----
const [miniLocal, oldLocal] = [await freePort(), await freePort()]
const here = makeProject(
  path.join(root, 'laptop', 'here'),
  { notes: '# Notes\n' },
  `export default { remotes: { mini: { type: 'ssh', host: 'mini', localPort: ${miniLocal} }, old: { type: 'ssh', host: 'old', localPort: ${oldLocal}, path: ${JSON.stringify(oldDir)} } } }\n`,
)
const configFile = path.join(here, '.workpad', 'config.ts')
// a machine folder with no config: no server of a root serves the laptop's project
const machine = path.join(root, 'machine')
fs.mkdirSync(machine)
const hub = createHub({ project: projectAt(here)!, state: path.join(here, '.workpad'), interval: 60_000, env: sshEnv })
closing.push(() => hub.close())
await hub.ready()
const hubPort = await listenOn(http.createServer((req, res) => void hub.handle(req, res)))
fs.writeFileSync(path.join(here, '.workpad', 'server.json'), JSON.stringify({ port: hubPort, pid: process.pid }))
const hubAt = `http://127.0.0.1:${hubPort}`
const hereToken = () => fs.readFileSync(path.join(here, '.workpad', 'token'), 'utf8').trim()
const ask = (route: string) => fetch(`${hubAt}/api/wp/remote/${route}`, { headers: { 'x-workpad-token': hereToken() } })

/** `workpad <args>` in the laptop's project: a process, waited for without blocking the servers here. */
function cli(agent: string | null, ...args: string[]): Promise<{ status: number; stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: machine }
  delete env.WORKPAD_PROJECT
  delete env.CLAUDE_CODE_SESSION_ID
  if (agent) env.WORKPAD_AGENT = agent
  else delete env.WORKPAD_AGENT
  return new Promise(resolve => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: here, env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => (stdout += d))
    child.stderr.on('data', d => (stderr += d))
    child.on('close', status => resolve({ status: status ?? 1, stdout, stderr }))
  })
}
const lines = (stdout: string): WpEvent[] =>
  stdout
    .split('\n')
    .filter(l => l.startsWith('{'))
    .map(l => JSON.parse(l))

test("a server of one project relays the remotes its project's config names", async () => {
  const listed = (await (await ask('remotes')).json()) as { remotes: string[]; configured: string[] }
  assert.deepEqual(listed.remotes.sort(), ['mini', 'old'])
  assert.deepEqual(listed.configured, [configFile])
  const page = await until('the mini reached', async () => {
    const res = await ask('pad?pad=mini:develop/workpad-dev')
    return res.ok ? res.json() : null
  })
  assert.deepEqual(page, { name: 'mini:develop/workpad-dev', pad: 'workpad-dev', project: 'mini: develop', base: '/develop' })
  // its tunnel's pid is kept in the project's own folder
  assert.ok(fs.existsSync(path.join(here, '.workpad', 'tunnels', 'mini.json')))
  const unknown = await ask('pad?pad=nope:develop/workpad-dev')
  assert.equal(unknown.status, 404)
  assert.equal(((await unknown.json()) as { error: string }).error, `no remote named nope; remotes are configured in ${configFile}`)
})

test("a listen without a channel takes a remote's pad: what waits for the agent first, received there, then the first to come", { timeout: 60000 }, async () => {
  // before the agent ever followed it: the reader's question, and another agent's talk
  const asked = await onMini('chat:message', { chat: 'talk', text: 'are you there?' })
  const old = await agentOnMini('other-agent', 'old talk between agents')
  const first = await cli('laptop-agent', 'listen', '--wait', '--pad', 'mini:develop/workpad-dev', '--timeout', '20')
  assert.equal(first.status, 0, first.stderr)
  const got = lines(first.stdout)
  // the reader's, named as here; not the other agent's old talk
  assert.deepEqual(got.map(e => e.id), [asked.id])
  assert.equal(got[0]!.pad, 'mini:develop/workpad-dev')
  assert.equal(got[0]!.data.text, 'are you there?')
  assert.ok(!got.some(e => e.id === old.id))
  assert.match(first.stderr, /workpad append --pad mini:develop\/workpad-dev/)
  // received there, by the agent; and the pad is the agent's here
  assert.ok(logOf(miniDir).some(e => e.type === 'workpad:received' && e.by === 'laptop-agent' && e.data.event === asked.id))
  assert.ok(logOf(here).some(e => e.type === 'workpad:subscribe' && e.by === 'laptop-agent' && e.pad === 'mini:develop/workpad-dev'))

  // not handled yet: the next listen brings it again, saying so
  const again = await cli('laptop-agent', 'listen', '--wait', '--pad', 'mini:develop/workpad-dev', '--timeout', '20')
  assert.equal(again.status, 0, again.stderr)
  assert.deepEqual(lines(again.stdout).map(e => [e.id, (e as WpEvent & { again?: boolean }).again]), [[asked.id, true]])
  const handled = await cli('laptop-agent', 'handled', asked.id, '--pad', 'mini:develop/workpad-dev')
  assert.equal(handled.status, 0, handled.stderr)

  // nothing waits: it waits for the first to come, another agent's message too now that it follows
  const waiting = cli('laptop-agent', 'listen', '--wait', '--pad', 'mini:develop/workpad-dev', '--timeout', '20')
  await until('the relay follows the mini', async () => {
    await new Promise(r => setTimeout(r, 300))
    return true
  })
  await new Promise(r => setTimeout(r, 1500))
  const news = await agentOnMini('other-agent', 'news after the laptop followed')
  const next = await waiting
  assert.equal(next.status, 0, next.stderr)
  assert.deepEqual(lines(next.stdout).map(e => e.id), [news.id])
  // and its own reply never comes back to it
  const reply = await cli('laptop-agent', 'append', '--pad', 'mini:develop/workpad-dev', '--type', 'chat:message', '--data', '{"chat":"talk","text":"mine"}')
  assert.equal(reply.status, 0, reply.stderr)
  const quiet = await cli('laptop-agent', 'listen', '--wait', '--pad', 'mini:develop/workpad-dev', '--timeout', '3')
  assert.equal(quiet.status, 2, 'nothing for it: it times out')
  assert.deepEqual(lines(quiet.stdout), [])
})

test("a followed remote's pad is remembered: status says when nothing listens on it, and not while a listen does", { timeout: 60000 }, async () => {
  // laptop-agent followed it (the test before): no listen runs now
  const idle = await cli('laptop-agent', 'status')
  assert.equal(idle.status, 0, idle.stderr)
  assert.match(idle.stdout, /you follow mini:develop\/workpad-dev, a remote's pad, and nothing listens on it: run `workpad listen --wait --pad mini:develop\/workpad-dev` in the background/)
  // another agent follows nothing there: nothing said for it
  assert.doesNotMatch((await cli('someone-else', 'status')).stdout, /you follow mini:/)
  // while a listen runs on it: nothing said
  const waiting = cli('laptop-agent', 'listen', '--wait', '--pad', 'mini:develop/workpad-dev', '--timeout', '20')
  await until('the listen held here', async () => {
    const r = await cli('laptop-agent', 'status')
    return r.status === 0 && !/you follow mini:/.test(r.stdout)
  })
  await agentOnMini('other-agent', 'ends the listen')
  assert.equal((await waiting).status, 0)
})

test('a remote no config names is said, with where remotes are configured', async () => {
  const r = await cli('laptop-agent', 'listen', '--wait', '--pad', 'nope:develop/workpad-dev', '--timeout', '5')
  assert.equal(r.status, 1)
  assert.match(r.stderr, new RegExp(`no remote named nope; remotes are configured in ${configFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  // a pad of this project with a colon in its name stays this project's
  fs.writeFileSync(path.join(here, '.workpad', 'pads', 'notes:old.md'), '# Old notes\n')
  const local = await cli('laptop-agent', 'listen', '--wait', '--pad', 'notes:old', '--timeout', '1')
  assert.equal(local.status, 2, local.stderr)
})

test('a remote too old for the relay is refused, naming it, its version and the fix', async () => {
  const r = await cli('laptop-agent', 'listen', '--wait', '--pad', 'old:plan', '--timeout', '20')
  assert.equal(r.status, 1)
  assert.match(r.stderr, /old runs workpad 0\.30\.0, older than 0\.31\.0, which renamed page to pad in the API: update workpad there/)
})
