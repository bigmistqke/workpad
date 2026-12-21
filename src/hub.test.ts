// The shared server, in-process: a throwaway machine folder and projects, createHub, and requests
// through a plain HTTP server on a free port.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createHub, shutdownTokenFile } from './hub.ts'

const PAGE = `# Plan\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n`

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-hub-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))

function project(rel: string, pages: Record<string, string> = { plan: PAGE }) {
  const dir = path.join(root, rel)
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  for (const [name, text] of Object.entries(pages))
    fs.writeFileSync(path.join(dir, '.workpad', 'pages', `${name}.md`), text)
  return dir
}

project('rg/develop')
fs.writeFileSync(path.join(root, 'rg/develop/README.md'), '# Develop\n')
fs.mkdirSync(path.join(root, 'rg/develop/docs/adr'), { recursive: true })
fs.writeFileSync(path.join(root, 'rg/develop/docs/adr/0001-entries.md'), '# Entries\n')
project('rg/develop/.claude/worktrees/cmux', { notes: '# Notes\n' })
const machine = path.join(root, 'machine')
fs.mkdirSync(machine)
fs.writeFileSync(
  path.join(machine, 'config.json'),
  JSON.stringify({
    origins: ['https://workpad.local'],
    root: { include: ['~/rg/develop', '~/rg/develop/.claude/worktrees/*'] },
  }),
)

let shutdowns = 0
const hub = createHub({
  dir: machine,
  state: path.join(machine, 'state'),
  home: root,
  interval: 60_000,
  version: '1.2.0',
  onShutdown: () => shutdowns++,
})
const server = http.createServer((req, res) => void hub.handle(req, res))
server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
after(() => {
  hub.close()
  server.closeAllConnections()
  server.close()
})

test('each project is served under its path, its URLs starting with it', async () => {
  const res = await fetch(`${base}/develop/plan`)
  assert.equal(res.status, 200)
  const page = await res.text()
  assert.match(page, /"base":"\/develop"/)
  assert.match(page, /src="\/develop\/_\/runtime\.js"/)
  assert.ok(!/(href|src)="\/_\//.test(page), 'no URL of the server outside the project path')
  const notes = await fetch(`${base}/cmux/notes`)
  assert.equal(notes.status, 200)
  assert.match(await notes.text(), /Notes/)
  // the project's own API, under its path
  const status = (await (await fetch(`${base}/develop/api/wp/status`)).json()) as { page: string; open: string[] }[]
  assert.deepEqual(
    status.map(s => [s.page, s.open]),
    [['plan', ['pick']]],
  )
  // its overview is at its folder
  const bare = await fetch(`${base}/develop`, { redirect: 'manual' })
  assert.equal(bare.status, 302)
  assert.equal(bare.headers.get('location'), '/develop/')
})

test("a project is at its folder's own name, with no group in front, and the path beside it is not special", async () => {
  const at = (p: string) => fetch(`${base}${p}`, { redirect: 'manual' })
  // a project's own path is its own: its base without the slash goes to its folder
  const project = await at('/develop')
  assert.equal(project.headers.get('location'), '/develop/')
  assert.equal((await at('/develop/')).status, 200)
  assert.equal((await at('/cmux/notes')).status, 200)
  // the old group in front is no address, nor a part of a name, nor a folder that is not a project
  for (const p of ['/rg/', '/rg/develop/', '/dev', '/zzz/', '/worktrees/cmux/notes']) assert.equal((await at(p)).status, 404, p)
  assert.equal((await at('/api/wp/health')).status, 200)
  assert.equal((await at('/')).status, 200)
})

test("the overview at /: every project's pages as columns, by state and by project, projects without pages folded", async () => {
  const empty = project('rg/develop/.claude/worktrees/bare', {})
  hub.rescan()
  try {
    const res = await fetch(`${base}/`)
    assert.equal(res.status, 200)
    const index = await res.text()
    // rendered as any page is: the page's own runtime and styles, from the overview's own project
    assert.match(index, /src="\/_\/runtime\.js"/)
    assert.match(index, /<title>workpad<\/title>/)
    // one entry: nothing to pick, no Entries ▾
    assert.doesNotMatch(index, /wp-filter-servers/)
    const board = (view: string) =>
      new RegExp(`<div class="wp-board wp-columns" data-board="${view}" data-wp-items>([\\s\\S]*?)</div>\\s*(<div|<p)`).exec(index)?.[1] ?? ''
    const columns = (html: string) =>
      [...html.matchAll(/<section class="wp-board-column[^"]*">([\s\S]*?)<\/section>/g)].map(m => m[1]!)
    // a column's title, in its window's bar
    const title = (t: string) => `<h2 class="wp-window-title">${t}</h2>`
    // by state: the page with a question waiting first, the rest changed just now
    const states = columns(board('state'))
    assert.equal(states.length, 3)
    assert.match(states[0]!, new RegExp(`${title('Waiting for you')}[\\s\\S]*1 page<`))
    assert.match(
      states[0]!,
      /href="\/develop\/plan"[\s\S]*href="\/develop\/plan#form:pick" title="1 question waiting for you" data-kind="question"\s*><svg[\s\S]*?<\/svg>1</,
    )
    assert.match(states[1]!, new RegExp(`${title('Active')}[\\s\\S]*href="/cmux/notes"[\\s\\S]*cmux`))
    assert.match(states[2]!, new RegExp(`${title('Quiet')}[\\s\\S]*Nothing here`))
    // by project: a column each, named as text; its folder said when hovered
    const projects = columns(board('project'))
    assert.equal(projects.length, 2)
    const develop = projects.find(p => p.includes(title('develop')))!
    assert.match(develop, /title="[^"]*rg\/develop"/)
    // its documents, folded, linked where the project serves them
    assert.match(develop, /<details class="wp-documents wp-folded-documents">[\s\S]*href="\/develop\/-\/README\.md"/)
    // a document's path and when it was edited are two lines, with no divider between them
    assert.match(develop, /<span class="wp-meta">(<code>[^<]*<\/code>)?<span class="wp-meta-line">edited /)
    assert.doesNotMatch(develop, /<\/code> · /)
    // a card's when and project likewise: two spans, no divider
    assert.match(states[1]!, /<span class="wp-board-when">updated [\s\S]*?<\/span><span class="wp-board-project">/)
    // by folder: one holding only a folder is shown as one, with how many it holds
    assert.match(
      develop,
      /<details class="wp-folder">\s*<summary>docs\/adr\/ <span class="wp-meta">1<\/span><\/summary>[\s\S]*href="\/develop\/-\/docs\/adr\/0001-entries\.md"/,
    )
    assert.match(projects.find(p => p.includes(title('cmux')))!, /href="\/cmux\/notes"/)
    // a project without pages, folded away at the end of both
    for (const view of ['state', 'project'])
      assert.match(
        board(view),
        /<details class="wp-board-column wp-board-empty wp-window">\s*<summary class="wp-board-head wp-window-bar">[\s\S]*Without pages[\s\S]*1 project<[\s\S]*bare/,
      )
    // the version, and whether it is boxed
    assert.match(
      index,
      /<div class="wp-part"[^>]*><dt>workpad<\/dt><dd>1\.2\.0<\/dd><\/div><div class="wp-part"[^>]*><dt>boxed<\/dt><dd>no<\/dd><\/div><div class="wp-part" data-shrinks><dt>config<\/dt><dd><code>/,
    )
    // and it is live: the overview's own channel answers at the root
    const watch = new WebSocket(`${base.replace(/^http/, 'ws')}/api/wp/live?page=&dir`)
    assert.ok(await new Promise(r => ((watch.onopen = () => r(true)), (watch.onerror = () => r(false)))))
    watch.close()
  } finally {
    fs.rmSync(empty, { recursive: true })
    hub.rescan()
  }
  const health = (await (await fetch(`${base}/api/wp/health`)).json()) as {
    hub: boolean
    version: string
    projects: { group: string; name: string }[]
  }
  assert.equal(health.hub, true)
  assert.equal(health.version, '1.2.0')
  assert.deepEqual(
    health.projects.map(p => [p.group, p.name]),
    [
      ['', 'develop'],
      ['', 'cmux'],
    ],
  )
})

test('a held question waits for no one: not open in the index, its page not in the overview\'s waiting column', async () => {
  const log = path.join(root, 'rg/develop/.workpad/events.ndjson')
  const append = (type: string, data: Record<string, unknown>) =>
    fs.appendFileSync(
      log,
      JSON.stringify({ id: `${Date.now().toString(36)}-${type.length}abcdef`, ts: new Date().toISOString(), page: 'plan', type, action: null, data, from: 'cli' }) + '\n',
    )
  const plan = async () =>
    ((await (await fetch(`${base}/api/wp/index`)).json()) as { base: string; pages: { page: string; open: string[] }[] }[])
      .find(p => p.base === '/develop')!
      .pages.find(p => p.page === 'plan')!
  const waiting = async () =>
    /<h2 class="wp-window-title">Waiting for you<\/h2>[\s\S]*?href="\/develop\/plan"/.test(
      /data-board="state" data-wp-items>([\s\S]*?)<\/section>/.exec(await (await fetch(`${base}/`)).text())?.[1] ?? '',
    )
  append('workpad:hold', { forms: ['pick'], reason: 'waits for !2145' })
  try {
    assert.deepEqual((await plan()).open, [])
    assert.equal(await waiting(), false)
  } finally {
    append('workpad:release', { forms: ['pick'] })
  }
  assert.deepEqual((await plan()).open, ['pick'])
  assert.equal(await waiting(), true)
})

test("the shared server's own endpoints are at /api/wp/…: the old paths answer nothing", async () => {
  for (const path of ['health', 'index', 'files?base=/develop', 'pages', 'forms', 'stream', 'listen?entry=root'])
    for (const prefix of ['', 'workpad/'])
      assert.equal((await fetch(`${base}/api/${prefix}${path}`)).status, 404, `/api/${prefix}${path}`)
  for (const prefix of ['', 'workpad/'])
    assert.equal((await fetch(`${base}/api/${prefix}shutdown`, { method: 'POST', body: '{}' })).status, 404)
})

test("an entry's projects, as a page's menu of what waits elsewhere asks for them", async () => {
  const projects = (await (await fetch(`${base}/api/wp/index?entry=root`)).json()) as {
    label: string
    pages: { url: string; open: string[] }[]
  }[]
  assert.deepEqual(
    projects.map(p => p.label),
    ['develop', 'cmux'],
  )
  assert.deepEqual(projects[0]!.pages, [{ ...projects[0]!.pages[0]!, url: '/develop/plan', open: ['pick'] }])
  assert.deepEqual(await (await fetch(`${base}/api/wp/index?entry=other`)).json(), [])
  // the project's crumb names it as the entry does
  const crumbs = /<nav class="wp-nav"[^>]*>\s*<span>([\s\S]*?)<\/span>/.exec(
    await (await fetch(`${base}/cmux/notes`)).text(),
  )?.[1]
  // the first crumb is the overview, named as it is; then the project, named as the entry does
  assert.match(
    crumbs ?? '',
    /<a href="\/">workpad<\/a> \/ <a href="\/cmux\/">cmux<\/a\s*>/,
  )
})

test('a page is told when what waits in another project changes, not asked to poll', async () => {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/cmux/api/wp/live?page=notes`)
  const seen: string[] = []
  ws.onmessage = e => seen.push(JSON.parse(String(e.data)).event)
  await new Promise(r => (ws.onopen = r))
  // develop's server watches its folder once a page of it is served; a watch just begun may miss a
  // write, so an event goes in every half second until the page hears it
  await (await fetch(`${base}/develop/plan`)).text()
  const end = Date.now() + 10_000
  while (!seen.includes('elsewhere') && Date.now() < end) {
    await fetch(`${base}/develop/api/wp/events`, {
      method: 'POST',
      body: JSON.stringify({ page: 'plan', type: 'note', data: {} }),
    })
    for (let i = 0; i < 20 && !seen.includes('elsewhere'); i++) await new Promise(r => setTimeout(r, 25))
  }
  ws.close()
  assert.ok(seen.includes('elsewhere'), `heard: ${seen.join(', ') || 'nothing'}`)
})

test('a project appearing or going is served or not, without a restart', async () => {
  assert.equal((await fetch(`${base}/fresh/plan`)).status, 404)
  const fresh = project('rg/develop/.claude/worktrees/fresh')
  // what a command does for a project it does not find
  await fetch(`${base}/api/wp/health?rescan`)
  assert.equal((await fetch(`${base}/fresh/plan`)).status, 200)
  fs.rmSync(fresh, { recursive: true })
  hub.rescan()
  assert.equal((await fetch(`${base}/fresh/plan`)).status, 404)
})

test('a listen over an entry is told its projects, held on each, and follows them coming and going', async () => {
  type Told = { projects: { base: string }[] }
  const told: Told[] = []
  const controller = new AbortController()
  void fetch(`${base}/api/wp/listen?entry=root&agent=lead`, { signal: controller.signal })
    .then(async res => {
      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        buf += decoder.decode(value)
        for (const m of buf.matchAll(/^event: projects\ndata: (.*)$/gm)) told.push(JSON.parse(m[1]!))
        buf = buf.slice(buf.lastIndexOf('\n\n') + 2)
      }
    })
    .catch(() => {})
  const until = async (what: string, check: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 100 && !(await check()); i++) await new Promise(r => setTimeout(r, 30))
    assert.ok(await check(), what)
  }
  const last = () => told.at(-1)?.projects ?? []
  const leads = async (project: string) =>
    ((await (await fetch(`${base}${project}/api/wp/listeners`)).json()) as { agent: string | null }[]).filter(
      l => l.agent === 'lead',
    ).length
  await until('told at once', () => told.length > 0)
  assert.deepEqual(
    last()
      .map(p => p.base)
      .toSorted(),
    ['/cmux', '/develop'],
  )
  await until('held on each project', async () => (await leads('/develop')) === 1 && (await leads('/cmux')) === 1)
  // a second over the same entry is held too
  const second = new AbortController()
  void fetch(`${base}/api/wp/listen?entry=root&agent=lead`, { signal: second.signal }).catch(() => {})
  await until('both held', async () => (await leads('/develop')) === 2)
  second.abort()
  await until('the second let go', async () => (await leads('/develop')) === 1)
  // a project appearing is held and told; going, it is no longer named
  const fresh = project('rg/develop/.claude/worktrees/fresh')
  hub.rescan()
  await until('told of the new project', () => last().some(p => p.base === '/fresh'))
  await until('held on it', async () => (await leads('/fresh')) === 1)
  fs.rmSync(fresh, { recursive: true })
  hub.rescan()
  await until('told it went', () => !last().some(p => p.base === '/fresh'))
  controller.abort()
  await until('released', async () => (await leads('/develop')) === 0)
})

test("a listen over an entry, or on the unfollowed pages, is never held for another site's page", async () => {
  const leads = async () =>
    ((await (await fetch(`${base}/develop/api/wp/listeners`)).json()) as { agent: string | null }[]).filter(
      l => l.agent === 'cross',
    ).length
  for (const query of ['entry=root&agent=cross', 'unfollowed=1&entry=root&agent=cross']) {
    const controller = new AbortController()
    const res = await fetch(`${base}/api/wp/listen?${query}`, {
      headers: { 'sec-fetch-site': 'cross-site' },
      signal: controller.signal,
    })
    controller.abort()
    assert.equal(res.status, 403, query)
    const theirs = await fetch(`${base}/api/wp/listen?${query}`, { headers: { origin: 'https://example.com' } })
    assert.equal(theirs.status, 403, `${query}, another site's fetch`)
  }
  assert.equal(await leads(), 0)
  // one of the config's origins is the server's own
  const controller = new AbortController()
  const ours = await fetch(`${base}/api/wp/listen?entry=root&agent=cross`, {
    headers: { origin: 'https://workpad.local' },
    signal: controller.signal,
  })
  assert.equal(ours.status, 200)
  controller.abort()
})

test("a request for /api/… outside every project is the overview's, whichever page asked", async () => {
  // the overview has no pages; the project's has one
  const res = await fetch(`${base}/api/wp/status`, { headers: { referer: `${base}/develop/plan` } })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), [])
  assert.equal(((await (await fetch(`${base}/develop/api/wp/status`)).json()) as unknown[]).length, 1)
})

test('only the names it is known by: localhost, and those of the config\'s origins', async () => {
  const at = new URL(base)
  const get = (host: string, p: string) =>
    new Promise<number>((resolve, reject) =>
      http
        .get({ host: at.hostname, port: at.port, path: p, headers: { host } }, res => {
          res.resume()
          resolve(res.statusCode ?? 0)
        })
        .on('error', reject),
    )
  for (const p of ['/api/wp/index', '/develop/plan', '/']) {
    assert.equal(await get(`localhost:${at.port}`, p), 200, p)
    assert.equal(await get('workpad.local', p), 200, `${p}, at a name the config gives`)
    assert.equal(await get(`rebound.example.com:${at.port}`, p), 421, `${p}, at a name pointed at 127.0.0.1`)
  }
})

test("a page at one of the config's origins opens its live channel; another site does not", async () => {
  const opens = (origin: string) =>
    new Promise<boolean>(resolve => {
      const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/develop/api/wp/live?page=plan`, {
        headers: { origin },
      } as unknown as string[])
      ws.onopen = () => (ws.close(), resolve(true))
      ws.onerror = () => resolve(false)
    })
  assert.equal(await opens('https://workpad.local'), true)
  assert.equal(await opens('https://example.com'), false)
})

test("a project's plugin route opens a WebSocket under the project's path, with its token", async t => {
  const config = path.join(root, 'rg/develop/.workpad/config.ts')
  fs.writeFileSync(
    config,
    `import { definePlugin, upgradeWebSocket } from '@bigmistqke/workpad'
export default { plugins: [definePlugin({ name: 'echo', setup: () => ({ routes: { 'GET /*'(req) {
  const { socket, response } = upgradeWebSocket(req)
  socket.onmessage = e => socket.send(new URL(req.url).pathname + ' ' + e.data)
  return response
} } }) })] }
`,
  )
  t.after(() => fs.rmSync(config))
  // the project's token, made when it was first served
  const token = fs.readFileSync(path.join(root, 'rg/develop/.workpad/token'), 'utf8').trim()
  const open = (headers: Record<string, string>) => {
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/develop/api/echo/sub`, {
      headers,
    } as unknown as string[])
    const said = new Promise<string>(r => (ws.onmessage = e => r(String(e.data))))
    const opened = new Promise<boolean>(r => {
      ws.onopen = () => r(true)
      ws.onerror = () => r(false)
    })
    return { ws, said, opened }
  }
  // the config is read again once it changed: until then the project has no plugin echo. A plain
  // request to its route is an error of the route's: upgradeWebSocket wants an upgrade
  const end = Date.now() + 5000
  for (;;) {
    const res = await fetch(`${base}/develop/api/echo`, { headers: { 'x-workpad-token': token } })
    const said = await res.text()
    if (res.status === 500) {
      assert.match(said, /isn't a WebSocket upgrade/)
      break
    }
    if (Date.now() > end) assert.fail(`the route never came: ${res.status} ${said}`)
    await new Promise(r => setTimeout(r, 50))
  }
  const ok = open({ 'x-workpad-token': token })
  assert.equal(await ok.opened, true)
  ok.ws.send('hi')
  // the Request's path is the project's own, the prefix taken off
  assert.equal(await ok.said, '/api/echo/sub hi')
  ok.ws.close()
  assert.equal(await open({}).opened, false, 'without the token')
  assert.equal(
    await open({ 'x-workpad-token': token, origin: 'https://example.com' }).opened,
    false,
    'from another site',
  )
})

test("an entry's files: false: its projects serve none of their files, unless a project's config says otherwise", async t => {
  const plain = project('box/plain')
  fs.writeFileSync(path.join(plain, 'README.md'), '# Plain\n')
  const own = project('box/own')
  fs.writeFileSync(path.join(own, 'README.md'), '# Own\n')
  fs.writeFileSync(path.join(own, '.workpad', 'config.ts'), 'export default { files: true }\n')
  const machine = path.join(root, 'machine-box')
  fs.mkdirSync(machine)
  fs.writeFileSync(
    path.join(machine, 'config.json'),
    JSON.stringify({ root: { include: ['~/box/*'], files: false } }),
  )
  const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
  const server = http.createServer((req, res) => void hub.handle(req, res))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    hub.close()
    server.closeAllConnections()
    server.close()
  })
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  assert.equal((await fetch(`${at}/plain/plan`)).status, 200, 'its pages are served')
  // a project's files are shown with its token alone
  const withToken = (dir: string) => ({ 'x-workpad-token': fs.readFileSync(path.join(dir, '.workpad', 'token'), 'utf8').trim() })
  await fetch(`${at}/own/plan`)
  assert.equal((await fetch(`${at}/plain/-/README.md`, { headers: withToken(plain) })).status, 404)
  assert.equal((await fetch(`${at}/own/-/README.md`, { headers: withToken(own) })).status, 200, "the project's config wins")
})

test('two folders with one name are served at /<name> and /<name>-2, each its own project', async t => {
  project('twin/a/same', { plan: '# First\n' })
  project('twin/b/same', { plan: '# Second\n' })
  const machine = path.join(root, 'machine-twin')
  fs.mkdirSync(machine)
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root: { include: ['~/twin/*/same'] } }))
  const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
  const server = http.createServer((req, res) => void hub.handle(req, res))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    hub.close()
    server.closeAllConnections()
    server.close()
  })
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  assert.match(await (await fetch(`${at}/same/plan`)).text(), /First/)
  assert.match(await (await fetch(`${at}/same-2/plan`)).text(), /Second/)
  assert.deepEqual(hub.projects().map(p => p.base), ['/same', '/same-2'])
})

test("the overview's list of a project's files keeps to its config's include and exclude", async t => {
  const dir = project('fil/proj')
  for (const f of ['README.md', 'docs/guide.md', 'secret/keys.md', 'notes/todo.md']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), `# ${f}\n`)
  }
  fs.writeFileSync(
    path.join(dir, '.workpad', 'config.ts'),
    "export default { files: { include: ['docs', 'secret', 'README.md'], exclude: ['secret'] } }\n",
  )
  const machine = path.join(root, 'machine-fil')
  fs.mkdirSync(machine)
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root: { include: ['~/fil/*'] } }))
  const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
  const server = http.createServer((req, res) => void hub.handle(req, res))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    hub.close()
    server.closeAllConnections()
    server.close()
  })
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const { html } = (await (await fetch(`${at}/api/wp/files?base=/proj`)).json()) as { html: string }
  assert.match(html, /docs\/guide\.md/)
  assert.match(html, /README\.md/)
  assert.doesNotMatch(html, /keys\.md/, 'excluded')
  assert.doesNotMatch(html, /todo\.md/, 'not included')
  // as the project serves them, to one with its token
  const token = fs.readFileSync(path.join(dir, '.workpad', 'token'), 'utf8').trim()
  assert.equal((await fetch(`${at}/proj/-/secret/keys.md`, { headers: { 'x-workpad-token': token } })).status, 404)
})

test('only a newer workpad of the user makes it exit; an older one, one as new, a page or another process cannot', async () => {
  const token = fs.readFileSync(shutdownTokenFile(path.join(machine, 'state')), 'utf8').trim()
  const ask = (version: string, headers: Record<string, string> = { 'x-workpad-token': token }) =>
    fetch(`${base}/api/wp/shutdown`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ version }),
    })
  assert.equal((await ask('1.3.0', {})).status, 403, 'a process without the token')
  assert.equal((await ask('1.3.0', { 'x-workpad-token': 'guess' })).status, 403)
  assert.equal((await ask('1.1.9')).status, 409)
  assert.equal((await ask('1.2.0')).status, 409)
  assert.equal((await ask('1.3.0', { origin: base })).status, 403)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(shutdowns, 0)
  assert.equal((await ask('1.3.0')).status, 200)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(shutdowns, 1)
})
