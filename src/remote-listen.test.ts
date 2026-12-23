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
