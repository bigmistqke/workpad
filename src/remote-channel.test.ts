// An ssh remote's pages on a session's channel, relayed by the shared server (src/remote-relay.ts):
// a stand-in ssh on PATH (test/ssh-stand-in.ts) forwards the tunnels; `mini` is a real shared
// server of this workpad, in this process, for another machine folder; `old` stands for an older
// workpad's one-project server, with no token and no POST /api/wp/append. The laptop's shared server
// runs in this process too, recorded where the commands find it; the commands and the Claude
// channel run as processes.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import type { IndexProject, WpEvent } from './define.ts'
import { createHub } from './hub.ts'
import { followRemote } from './remote-board.ts'
import { remotePage } from './remote-relay.ts'
import { freePort, sshStandIn } from '../test/ssh-stand-in.ts'
import { stopChildren } from '../test/servers.ts'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))
const ssh = sshStandIn()
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-remote-channel-')))
const children: ChildProcess[] = []
const closing: (() => unknown)[] = []
after(async () => {
  await stopChildren(children)
  for (const close of closing.reverse()) await close()
  ssh.remove()
  fs.rmSync(root, { recursive: true, force: true })
})

// the remote's own `workpad`, for what the relay runs there over ssh (an older remote's reply): an
// older workpad takes `--page` where this one takes `--pad`, so the stand-in reads it as that
fs.writeFileSync(
  path.join(ssh.dir, 'bin', 'workpad'),
  `#!/bin/sh\nfor a; do shift; [ "$a" = --page ] && a=--pad; set -- "$@" "$a"; done\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI)} "$@"\n`,
)
fs.chmodSync(path.join(ssh.dir, 'bin', 'workpad'), 0o755)
const sshEnv: NodeJS.ProcessEnv = { ...ssh.env, SHELL: '/bin/sh', WORKPAD_TIMERS: 'tunnelRetry=50' }
delete sshEnv.CLAUDE_CODE_SESSION_ID
delete sshEnv.WORKPAD_AGENT

async function until<T>(what: string, read: () => T | Promise<T>, ms = 15000): Promise<NonNullable<T>> {
  const end = Date.now() + ms
  for (;;) {
    const v = await read()
    if (v) return v as NonNullable<T>
    if (Date.now() > end) assert.fail(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 50))
  }
}
const listenOn = async (server: http.Server) => {
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  closing.push(
    () =>
      new Promise(r => {
        server.closeAllConnections()
        server.close(r)
      }),
  )
  return (server.address() as AddressInfo).port
}
const project = (dir: string, pages: Record<string, string>, config?: string) => {
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  for (const [id, text] of Object.entries(pages)) fs.writeFileSync(path.join(dir, '.workpad', 'pages', `${id}.md`), text)
  if (config) fs.writeFileSync(path.join(dir, '.workpad', 'config.ts'), config)
  return dir
}
const logOf = (dir: string): WpEvent[] =>
  fs
    .readFileSync(path.join(dir, '.workpad', 'events.ndjson'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))

// ---- the mini: a shared server of this workpad, its project `develop` at /develop ----
const miniDir = project(path.join(root, 'mini', 'develop'), {
  'workpad-dev': '# Workpad development\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n\n::chat{name=talk}\n',
})
const miniMachine = path.join(root, 'mini-machine')
fs.mkdirSync(miniMachine)
fs.writeFileSync(path.join(miniMachine, 'config.json'), JSON.stringify({ root: { include: [`${root}/mini/*`] } }))
const miniHub = createHub({ dir: miniMachine, state: path.join(miniMachine, 'state'), interval: 60_000 })
closing.push(() => miniHub.close())
// what reached it: each stream request's path and token, and the streams open now, by path
const miniStreams: { path: string; token: string | undefined }[] = []
const miniOpen = new Map<string, number>()
const miniPort = await listenOn(
  http.createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname
    if (p.endsWith('/api/wp/stream')) {
      miniStreams.push({ path: p, token: req.headers['x-workpad-token'] as string | undefined })
      miniOpen.set(p, (miniOpen.get(p) ?? 0) + 1)
      req.on('close', () => miniOpen.set(p, miniOpen.get(p)! - 1))
    }
    void miniHub.handle(req, res)
  }),
)
ssh.record({ port: miniPort, pid: 1, version: '0.30.0' })
await until('the mini serves develop', async () => {
  const h = (await (await fetch(`http://127.0.0.1:${miniPort}/api/wp/health`)).json()) as { projects: unknown[] }
  return h.projects.length === 1
})
const miniToken = fs.readFileSync(path.join(miniDir, '.workpad', 'token'), 'utf8').trim()
/** The reader on the mini: an event of the browser's on its page. */
const onMini = async (type: string, data: Record<string, unknown>, action: string | null = null) =>
  (await (
    await fetch(`http://127.0.0.1:${miniPort}/develop/api/wp/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page: 'workpad-dev', type, data, action }),
    })
  ).json()) as WpEvent

// ---- old: an older workpad's one project server, without a token or POST /api/wp/append ----
const oldDir = project(path.join(root, 'old'), { plan: '# Plan\n' })
const oldStreams: { token: string | undefined; res: http.ServerResponse }[] = []
const oldPort = await listenOn(
  http.createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname
    if (p === '/api/wp/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(': streaming\n\n')
      const s = { token: req.headers['x-workpad-token'] as string | undefined, res }
      oldStreams.push(s)
      req.on('close', () => oldStreams.splice(oldStreams.indexOf(s), 1))
      return
    }
    const index: IndexProject[] = [
      { entry: 'root', group: '', name: '', label: 'old', dir: oldDir, base: '', pages: [], active: 0, chats: [] },
    ]
    const body =
      p === '/api/wp/health'
        ? { ok: true, dir: oldDir, base: '' }
        : p === '/api/wp/index'
          ? index
          : { error: `plugin wp has no route ${req.method} ${p}` }
    res.writeHead(p === '/api/wp/health' || p === '/api/wp/index' ? 200 : 404, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }),
)
fs.writeFileSync(path.join(oldDir, '.workpad', 'server.json'), JSON.stringify({ port: oldPort, pid: 1 }))

// ---- the laptop: its shared server, with both as ssh remotes, and a project of its root ----
const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
const here = project(path.join(root, 'laptop', 'here'), { notes: '# Notes\n' }, CONFIG)
const machine = path.join(root, 'machine')
const state = path.join(machine, 'state')
fs.mkdirSync(state, { recursive: true })
const [miniLocal, oldLocal, hubPort] = [await freePort(), await freePort(), await freePort()]
fs.writeFileSync(
  path.join(machine, 'config.json'),
  JSON.stringify({
    port: hubPort,
    root: { include: [`${root}/laptop/*`] },
    remotes: {
      mini: { type: 'ssh', host: 'mini', localPort: miniLocal },
      old: { type: 'ssh', host: 'old', localPort: oldLocal, path: oldDir },
    },
  }),
)
// what the laptop's server says, for the token never to be in it
const said: string[] = []
for (const level of ['log', 'error', 'warn'] as const) {
  const was = console[level]
  console[level] = (...args: unknown[]) => {
    said.push(args.map(String).join(' '))
    was(...args)
  }
  closing.push(() => (console[level] = was))
}
const hub = createHub({ dir: machine, state, interval: 60_000, env: sshEnv })
closing.push(() => hub.close())
const hubServer = http.createServer((req, res) => void hub.handle(req, res))
await new Promise<void>(r => hubServer.listen(hubPort, '127.0.0.1', r))
closing.push(
  () =>
    new Promise(r => {
      hubServer.closeAllConnections()
      hubServer.close(r)
    }),
)
fs.writeFileSync(path.join(state, 'server.json'), JSON.stringify({ port: hubPort, pid: process.pid }))
const hubAt = `http://127.0.0.1:${hubPort}`
const hereToken = () => fs.readFileSync(path.join(here, '.workpad', 'token'), 'utf8').trim()
await until('the laptop serves here', async () => {
  const h = (await (await fetch(`${hubAt}/api/wp/health`)).json()) as { projects: unknown[] }
  return h.projects.length === 1
})

const cliEnv = (session: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: machine, CLAUDE_CODE_SESSION_ID: session, WORKPAD_TIMERS: 'channelRound=200,pingPoll=100' }
  delete env.WORKPAD_AGENT
  delete env.WORKPAD_PROJECT
  return env
}
/** `workpad <args>` in the laptop's project, as session `session`: a process, waited for without blocking the servers here. */
function cli(session: string, ...args: string[]): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: here, env: cliEnv(session) })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => (stdout += d))
    child.stderr.on('data', d => (stderr += d))
    child.on('close', status => resolve({ status: status ?? 1, stdout, stderr }))
  })
}

/** The Claude channel of `session`, past its handshake: what it pushed into the session. */
async function channel(session: string) {
  const child = spawn(process.execPath, [CLI, 'claude', 'channel'], { cwd: here, env: cliEnv(session) })
  children.push(child)
  let out = ''
  child.stdout.on('data', d => (out += d))
  const sent = () =>
    out
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
  const call = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
  await until('the channel answers initialize', () => sent().find(m => m.id === 1))
  call({ method: 'notifications/initialized' })
  const pushed = () =>
    sent()
      .filter(m => m.method === 'notifications/claude/channel')
      .map(m => m.params as { content: string; meta: Record<string, string> })
  return { child, pushed }
}

/** A channel's line to the relay, as the channel holds it: what it was sent. */
function line(session: string, pages: string[], token = hereToken()) {
  const ctl = new AbortController()
  const got: { event: string; data: any }[] = []
  const query = new URLSearchParams([['session', session], ...pages.map(p => ['page', p])])
  const done = fetch(`${hubAt}/api/wp/remote/channel?${query}`, { headers: { 'x-workpad-token': token }, signal: ctl.signal })
    .then(async res => {
      let buf = ''
      for await (const chunk of res.body!) {
        buf += Buffer.from(chunk).toString('utf8')
        let end
        while ((end = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, end)
          buf = buf.slice(end + 2)
          const event = /^event: (.*)$/m.exec(block)?.[1]
          const data = /^data: (.*)$/m.exec(block)?.[1]
          if (event && data) got.push({ event, data: JSON.parse(data) })
        }
      }
    })
    .catch(() => {})
  return { got, close: () => (ctl.abort(), done) }
}

test("a remote's pad is named by the remote and its path there", () => {
  assert.deepEqual(remotePage('mini:rg/develop/workpad-dev', ['mini']), { remote: 'mini', path: 'rg/develop/workpad-dev' })
  assert.equal(remotePage('other:rg/develop/workpad-dev', ['mini']), null)
  assert.equal(remotePage('plan', ['mini']), null)
})

test("the remote's tokens are read over ssh when its tunnel opens, kept in memory only, and read again when the tunnel is made again", async () => {
  const boardState = path.join(root, 'board-state')
  const tokenFile = path.join(miniDir, '.workpad', 'token')
  const port = await freePort()
  const board = followRemote('mini', { type: 'ssh', host: 'mini', localPort: port }, { state: boardState, env: sshEnv, onChange: () => {} })
  try {
    await until('its token read', () => board.relay!.token(miniDir))
    assert.equal(board.relay!.token(miniDir), miniToken)
    // an older remote's project without one: none, and so known
    const old = followRemote('old', { type: 'ssh', host: 'old', localPort: await freePort(), path: oldDir }, { state: boardState, env: sshEnv, onChange: () => {} })
    try {
      await until('its tokens read', () => board.relay!.token(miniDir) !== undefined && old.relay!.token(oldDir) !== undefined)
      assert.equal(old.relay!.token(oldDir), null)
    } finally {
      old.close()
    }
    // the tunnel made again: the token as it is there now
    fs.writeFileSync(tokenFile, 'changed-token\n')
    const pid = JSON.parse(fs.readFileSync(path.join(boardState, 'tunnels', 'mini.json'), 'utf8')).pid
    process.kill(pid, 'SIGKILL')
    await until('the token read again', () => board.relay!.token(miniDir) === 'changed-token')
    // nothing of it on disk, in the index, or in what was said
    for (const file of fs.readdirSync(boardState, { recursive: true, withFileTypes: true }))
      if (file.isFile()) assert.ok(!fs.readFileSync(path.join(file.parentPath, file.name), 'utf8').includes('changed-token'))
    assert.ok(!JSON.stringify(board.projects()).includes('changed-token'))
  } finally {
    fs.writeFileSync(tokenFile, miniToken + '\n')
    board.close()
  }
})

test('the relay: one stream per remote project with its token, events of followed pages to each line, dropped when nobody follows', async () => {
  // refused without a token of a project served here, and from a page
  assert.equal((await fetch(`${hubAt}/api/wp/remote/page?page=mini:develop/workpad-dev`)).status, 403)
  assert.equal(
    (await fetch(`${hubAt}/api/wp/remote/page?page=mini:develop/workpad-dev`, { headers: { 'x-workpad-token': miniToken } })).status,
    403,
  )
  const page = await until('the mini reached', async () => {
    const res = await fetch(`${hubAt}/api/wp/remote/page?page=mini:develop/workpad-dev`, { headers: { 'x-workpad-token': hereToken() } })
    return res.ok ? res.json() : null
  })
  assert.deepEqual(page, { name: 'mini:develop/workpad-dev', page: 'workpad-dev', project: 'mini: develop', base: '/develop' })
  const missing = await fetch(`${hubAt}/api/wp/remote/page?page=mini:develop`, { headers: { 'x-workpad-token': hereToken() } })
  assert.equal(missing.status, 404)
  assert.match(((await missing.json()) as { error: string }).error, /not a pad of it/)

  const before = miniStreams.length
  const a = line('s-a', ['mini:develop/workpad-dev'])
  const b = line('s-b', ['mini:develop/workpad-dev'])
  await until('one stream open on the mini', () => miniOpen.get('/develop/api/wp/stream') === 1)
  await new Promise(r => setTimeout(r, 300))
  assert.equal(miniStreams.length - before, 1, 'one connection for both sessions')
  assert.equal(miniStreams.at(-1)!.token, miniToken, "with the project's token")

  const asked = await onMini('chat:message', { chat: 'talk', text: 'from the mini' })
  for (const l of [a, b]) {
    const got = await until('the event relayed', () => l.got.find(g => g.event === 'event' && g.data.id === asked.id))
    assert.equal(got.data.page, 'mini:develop/workpad-dev')
    assert.equal(got.data.data.text, 'from the mini')
    assert.equal(got.data.project, undefined)
  }
  // a quiet message, and the browser's own bookkeeping, aren't relayed
  await onMini('chat:message', { chat: 'talk', text: 'tool call', quiet: true })
  await onMini('chat:read', { chat: 'talk' })
  const last = await onMini('chat:message', { chat: 'talk', text: 'after' })
  await until('the last relayed', () => a.got.find(g => g.data.id === last.id))
  assert.deepEqual(
    a.got.filter(g => g.event === 'event').map(g => g.data.data.text),
    ['from the mini', 'after'],
  )

  // nobody follows: the connection goes
  await a.close()
  await new Promise(r => setTimeout(r, 200))
  assert.equal(miniOpen.get('/develop/api/wp/stream'), 1, 'one still follows')
  await b.close()
  await until('the stream closed', () => miniOpen.get('/develop/api/wp/stream') === 0)

  // nothing of the token in the index, the overview or anything the server said or wrote
  assert.ok(!(await (await fetch(`${hubAt}/api/wp/index`)).text()).includes(miniToken))
  assert.ok(!(await (await fetch(`${hubAt}/`)).text()).includes(miniToken))
  assert.ok(!said.some(s => s.includes(miniToken)))
  for (const file of fs.readdirSync(state, { recursive: true, withFileTypes: true }))
    if (file.isFile()) assert.ok(!fs.readFileSync(path.join(file.parentPath, file.name), 'utf8').includes(miniToken), file.name)
})

test('a remote without a token: its stream followed without one, and a reply goes over ssh as the agent', async () => {
  // (the overview follows its stream as well, once its tunnel is up)
  await until('its tunnel up', async () => {
    const res = await fetch(`${hubAt}/api/wp/remote/page?page=old:plan`, { headers: { 'x-workpad-token': hereToken() } })
    return res.ok
  })
  const before = oldStreams.length
  const l = line('s-old', ['old:plan'])
  await until('its stream open', () => oldStreams.length === before + 1)
  assert.equal(oldStreams.at(-1)!.token, undefined)
  const e = { id: 'o1', ts: new Date().toISOString(), page: 'plan', type: 'chat:message', action: null, data: { chat: 'page', text: 'old answer' } }
  for (const s of oldStreams) s.res.write(`event: event\nid: o1\ndata: ${JSON.stringify(e)}\n\n`)
  const got = await until('relayed', () => l.got.find(g => g.data.id === 'o1'))
  assert.equal(got.data.page, 'old:plan')
  await l.close()
  await until('its stream closed', () => oldStreams.length === before)

  const r = await cli('s-old', 'append', '--pad', 'old:plan', '--type', 'note', '--data', '{"text":"over ssh"}')
  assert.equal(r.status, 0, r.stderr)
  const id = /^appended (\S+)$/m.exec(r.stdout)![1]
  const written = logOf(oldDir).find(x => x.id === id)!
  assert.equal(written.by, 's-old')
  assert.equal(written.from, 'cli')
  assert.equal(written.page, 'plan')
  assert.deepEqual(written.data, { text: 'over ssh' })
})

test("a session follows a remote's page on its channel, and replies, handles and reads a thread there as itself", { timeout: 60000 }, async () => {
  const ch = await channel('s1')
  // its ping, and the pong confirmed, as a session's
  const ping = await until('the channel answers a ping', async () => {
    const r = await cli('s1', 'agent', 'ping')
    return r.status === 0 ? r : null
  })
  assert.match(ping.stdout, /^pinged this session’s channel/)
  const pong = await until('the pong', () => ch.pushed().find(m => m.meta.type === 'pong'))
  const code = /`workpad agent ping (\w+)`/.exec(pong.content)![1]!
  assert.match((await cli('s1', 'agent', 'ping', code)).stdout, /^confirmed/)

  // a listen on a remote's page without the channel is refused; with it, it is the session's
  const wait = await cli('s1', 'listen', '--wait', '--pad', 'mini:develop/workpad-dev')
  assert.equal(wait.status, 1)
  assert.match(wait.stderr, /followed through the session's channel/)
  const unknown = await cli('s1', 'listen', '--channel', '--pad', 'mini:nowhere/page')
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /no project of mini is at \/nowhere\/page/)
  const taken = await cli('s1', 'listen', '--channel', '--pad', 'mini:develop/workpad-dev')
  assert.equal(taken.status, 0, taken.stderr)
  assert.match(taken.stdout, /the channel brings the answers on mini:develop\/workpad-dev \(pad workpad-dev of mini: develop, relayed by the shared server\)/)
  assert.ok(logOf(here).some(e => e.type === 'workpad:subscribe' && e.by === 's1' && e.page === 'mini:develop/workpad-dev'))

  // the reader's message on the mini reaches the session, named as the remote's page
  const streams = miniStreams.length
  await until('the relay follows the mini', () => miniStreams.length > streams && miniOpen.get('/develop/api/wp/stream') === 1)
  const asked = await onMini('chat:message', { chat: 'talk', text: 'hello from the mini' })
  const got = await until('pushed', () => ch.pushed().find(m => m.meta.id === asked.id))
  assert.equal(got.meta.page, 'mini:develop/workpad-dev')
  assert.equal(got.meta.type, 'chat:message')
  assert.match(got.content, /^mini:develop\/workpad-dev: chat talk: "hello from the mini" \(id \S+; on a remote's pad: `workpad thread \S+ --pad mini:develop\/workpad-dev`/)

  // its reply, as itself, through the relay with the mini's token
  const reply = await cli('s1', 'append', '--pad', 'mini:develop/workpad-dev', '--type', 'chat:message', '--data', '{"chat":"talk","text":"a reply from the laptop"}')
  assert.equal(reply.status, 0, reply.stderr)
  const replyId = /^appended (\S+)$/m.exec(reply.stdout)![1]
  const written = logOf(miniDir).find(e => e.id === replyId)!
  assert.equal(written.by, 's1')
  assert.equal(written.from, 'cli')
  assert.equal(written.page, 'workpad-dev')
  assert.equal(written.data.text, 'a reply from the laptop')
  // the remote's route takes the token only
  const bare = await fetch(`http://127.0.0.1:${miniPort}/develop/api/wp/append`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ page: 'workpad-dev', type: 'chat:message', data: { chat: 'talk', text: 'x' }, agent: 'me' }),
  })
  assert.equal(bare.status, 403)

  // a form's answer: pushed, then handled there; its thread read there
  const answer = await onMini('pick', { x: 'A' }, 'Send')
  await until('the answer pushed', () => ch.pushed().find(m => m.meta.id === answer.id))
  const thread = await cli('s1', 'thread', answer.id, '--pad', 'mini:develop/workpad-dev')
  assert.equal(thread.status, 0, thread.stderr)
  assert.match(thread.stdout, /pick/)
  const handled = await cli('s1', 'handled', answer.id, '--pad', 'mini:develop/workpad-dev')
  assert.equal(handled.status, 0, handled.stderr)
  assert.equal(handled.stdout.trim(), `handled ${answer.id}`)
  assert.ok(logOf(miniDir).some(e => e.type === 'workpad:handled' && e.by === 's1' && JSON.stringify(e.data).includes(answer.id)))

  // its own reply never came back to it
  await new Promise(r => setTimeout(r, 300))
  assert.ok(!ch.pushed().some(m => m.meta.id === replyId))
  ch.child.stdin.end()
  await until('the stream closed once the channel ended', () => miniOpen.get('/develop/api/wp/stream') === 0)
})
