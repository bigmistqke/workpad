// A project's server, in-process: a throwaway project, createServer, and requests through a plain
// HTTP server on a free port.
import { after, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from './config.ts'
import { createServer, type ServerOptions, type WorkpadServer } from './server.ts'
import { answersFor } from './status.ts'
import { appendEvent } from './events.ts'
import { padsFolder } from '../test/fixture.ts'

const PAGE = `# Plan

:::form{name=pick}
:radio[A]{name=x} :radio[B]{name=x}
:::
`

/** A project with the page `q`, its server, and its base URL. Torn down after the tests. */
async function serve(
  files: Record<string, string> = {},
  options: ServerOptions = {},
): Promise<{ base: string; dir: string; server: WorkpadServer }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-server-'))
  padsFolder(dir)
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, '.workpad', file)), { recursive: true })
    fs.writeFileSync(path.join(dir, '.workpad', file), text)
  }
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'q.md'), PAGE)
  fs.mkdirSync(path.join(dir, '.workpad', 'pads', 'notes'))
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'notes', 'a.md'), '# A\n')
  const server = createServer(projectAt(dir)!, options)
  const http_ = http.createServer((req, res) => {
    void server.handle(req, res)
  })
  http_.on('upgrade', (req, conn, head) => server.upgrade(req, conn, head))
  await new Promise<void>(r => http_.listen(0, '127.0.0.1', r))
  after(() => {
    server.close()
    http_.closeAllConnections()
    http_.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { base: `http://127.0.0.1:${(http_.address() as AddressInfo).port}`, dir, server }
}

const until = async <T>(what: string, check: () => T | Promise<T>, timeout = 3000): Promise<NonNullable<T>> => {
  const end = Date.now() + timeout
  for (;;) {
    const v = await check()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 25))
  }
}

/** Open the page's live channel (a WebSocket) and collect the names of what it says. */
function live(url: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(url.replace(/^http/, 'ws'), { headers } as unknown as string[])
  const seen: string[] = []
  const opened = new Promise<boolean>(r => {
    ws.onopen = () => r(true)
    ws.onerror = () => r(false)
  })
  ws.onmessage = e => seen.push(JSON.parse(String(e.data)).event)
  const done = new Promise<string>(r => (ws.onclose = () => r('ended')))
  return { seen, opened, done, stop: () => ws.close() }
}

/** Open a server-sent event stream and collect the names of its events. */
function stream(url: string) {
  const controller = new AbortController()
  const seen: string[] = []
  const done = fetch(url, { signal: controller.signal })
    .then(async res => {
      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return 'ended'
        for (const m of decoder.decode(value).matchAll(/^event: (\w+)$/gm)) seen.push(m[1]!)
      }
    })
    .catch(() => 'aborted')
  return { seen, done, stop: () => controller.abort() }
}

const { base, dir, server } = await serve()

test('health names the project', async () => {
  const health = await (await fetch(`${base}/api/wp/health`)).json()
  assert.equal(health.dir, dir)
})

test('a page renders as markdown, and a missing one is a 404', async () => {
  const page = await fetch(`${base}/q`)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /<form name="pick"/)
  assert.equal((await fetch(`${base}/nope`)).status, 404)
})

test('a folder of pages is served with its slash', async () => {
  const res = await fetch(`${base}/notes`, { redirect: 'manual' })
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), '/notes/')
})

test("the browser's id is kept, and the same send again is appended once", async () => {
  const send = (id: string) =>
    fetch(`${base}/api/wp/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, pad: 'retry', type: 'note', data: { n: 1 } }),
    }).then(r => r.json())
  const first = await send('m0abc12-0123456789ab')
  assert.equal(first.id, 'm0abc12-0123456789ab')
  assert.deepEqual(await send('m0abc12-0123456789ab'), first, 'a retry gets what the first send got')
  const listed = await (await fetch(`${base}/api/wp/events?pad=retry`)).json()
  assert.equal(listed.length, 1)
  // an id not of the log's form is not taken: the server makes one
  assert.notEqual((await send('../x')).id, '../x')
})

test('a send retried after the server restarted is appended once: the server knows the log’s ids', async () => {
  // the first try got into the log before the server went; its answer never got out
  const first = {
    id: 'm0abc12-00000000000a',
    ts: '2026-12-01T10:00:00.000Z',
    pad: 'q',
    type: 'pick',
    action: null,
    data: { x: 'A' },
  }
  const { base, dir } = await serve({ 'events.ndjson': JSON.stringify(first) + '\n' })
  const again = await (
    await fetch(`${base}/api/wp/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: first.id, pad: 'q', type: 'pick', data: { x: 'A' } }),
    })
  ).json()
  assert.deepEqual(again, first, 'answered with what the log has')
  const lines = fs
    .readFileSync(path.join(dir, '.workpad', 'events.ndjson'), 'utf8')
    .trim()
    .split('\n')
  assert.equal(lines.length, 1, 'not appended again')
})

test('events say who received them: the name the agent gave itself, else its id cut short', async () => {
  const line = (e: Record<string, unknown>) => JSON.stringify({ action: null, data: {}, ...e }) + '\n'
  const { base } = await serve({
    'events.ndjson':
      line({ id: 'm0abc12-00000000000a', ts: '2026-12-01T10:00:00.000Z', pad: 'q', type: 'pick' }) +
      line({ id: 'm0abc12-00000000000b', ts: '2026-12-01T10:00:01.000Z', pad: 'q', type: 'pick' }) +
      line({ id: 'm0abc12-00000000000c', ts: '2026-12-01T10:00:02.000Z', pad: 'q', type: 'pick' }) +
      line({
        id: 'm0abc12-00000000000d',
        ts: '2026-12-01T10:00:03.000Z',
        pad: '',
        type: 'workpad:name',
        data: { name: 'Helper' },
        from: 'cli',
        by: 'h1',
      }) +
      line({
        id: 'm0abc12-00000000000e',
        ts: '2026-12-01T10:00:04.000Z',
        pad: 'q',
        type: 'workpad:received',
        data: { event: 'm0abc12-00000000000a' },
        from: 'cli',
        by: 'h1',
      }) +
      line({
        id: 'm0abc12-00000000000f',
        ts: '2026-12-01T10:00:05.000Z',
        pad: 'q',
        type: 'workpad:received',
        data: { event: 'm0abc12-00000000000b' },
        from: 'cli',
        by: '0123456789abcdef-session',
      }),
  })
  const listed: { id: string; received?: true; receivedBy?: string }[] = await (
    await fetch(`${base}/api/wp/events?pad=q&type=pick`)
  ).json()
  assert.deepEqual(
    listed.map(e => [e.received ?? null, e.receivedBy ?? null]),
    [
      [true, 'Helper'],
      [true, '01234567'],
      [null, null],
    ],
  )
})

test("a tab's events come whole, then only what came after and the earlier ones' marks; whole again once the log was written anew", async () => {
  const { base, dir } = await serve()
  const log = path.join(dir, '.workpad', 'events.ndjson')
  type Got = {
    full?: true
    events: { id: string; data: Record<string, unknown>; received?: true }[]
    marks?: Record<string, object>
    cursor: string
  }
  const load = async (cursor: string): Promise<Got> =>
    (await fetch(`${base}/api/wp/events?pad=q&cursor=${encodeURIComponent(cursor)}`)).json()
  const post = async (data: Record<string, unknown>) =>
    (
      await fetch(`${base}/api/wp/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pad: 'q', type: 'chat:message', data }),
      })
    ).json()
  const first = await post({ chat: 'c', text: 'one' })
  const whole = await load('')
  assert.equal(whole.full, true)
  assert.deepEqual(
    whole.events.map(e => e.id),
    [first.id],
  )

  // a new message, and an agent's received mark for the first: the new events, the first's mark apart
  const second = await post({ chat: 'c', text: 'two' })
  fs.appendFileSync(
    log,
    JSON.stringify({
      id: 'm0abc12-0000000000aa',
      ts: new Date().toISOString(),
      pad: 'q',
      type: 'workpad:received',
      action: null,
      data: { event: first.id },
      from: 'cli',
      by: 'h1',
    }) + '\n',
  )
  const step = await load(whole.cursor)
  assert.equal(step.full, undefined)
  assert.deepEqual(
    step.events.map(e => e.id),
    [second.id, 'm0abc12-0000000000aa'],
  )
  assert.deepEqual(step.marks, { [first.id]: { received: true, receivedBy: 'h1' } })
  // nothing since: nothing
  assert.deepEqual(await load(step.cursor), { events: [], marks: {}, cursor: step.cursor })

  // the first edited in place: the log up to the cursor is not what it was, so it comes whole
  fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace('"one"', '"one, edited"'))
  const again = await load(step.cursor)
  assert.equal(again.full, true)
  assert.equal(again.events.find(e => e.id === first.id)!.data.text, 'one, edited')
  // without a cursor, the list as ever
  assert.ok(Array.isArray(await (await fetch(`${base}/api/wp/events?pad=q`)).json()))
})

test('events go into the log and come back filtered, picked ones marked', async () => {
  const posted = await (
    await fetch(`${base}/api/wp/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pad: 'q', type: 'note', data: { a: 1 } }),
    })
  ).json()
  assert.equal(posted.type, 'note')
  const listed = await (await fetch(`${base}/api/wp/events?pad=q&type=note`)).json()
  assert.deepEqual(
    listed.map((e: { id: string }) => e.id),
    [posted.id],
  )
  assert.equal(listed[0].pickedUp, undefined)
})

test('status: an unanswered question is open whoever listens; unheard says whether a listen takes it', async () => {
  const status = async () => (await server.status('q'))[0]!
  assert.equal((await status()).questions.find(q => q.name === 'pick')!.state, 'open')
  assert.deepEqual((await status()).unheard, ['pick'])
  const watch = live(`${base}/api/wp/live?pad=q`)
  const listen = stream(`${base}/api/wp/listen?pad=q&type=pick&agent=lead`)
  await until('heard', async () => !(await status()).unheard.length)
  assert.equal(
    (await status()).questions.find(q => q.name === 'pick')!.state,
    'open',
    'still open: it waits for the reader',
  )
  assert.deepEqual((await status()).listeners, [{ pad: 'q', type: 'pick', agent: 'lead' }])
  // an open page is told that someone listens
  await until('the page heard of the listener', () => watch.seen.includes('listeners'))
  listen.stop()
  await until('unheard again', async () => (await status()).unheard.length === 1)
  watch.stop()
})

test('any number listen on a page, the same identity too; each is held until it goes', async () => {
  const listeners = async () => (await server.status('q'))[0]!.listeners
  const a = stream(`${base}/api/wp/listen?pad=q&agent=a`)
  const b = stream(`${base}/api/wp/listen?pad=q&agent=b`)
  const again = stream(`${base}/api/wp/listen?pad=q&agent=a`)
  const all = stream(`${base}/api/wp/listen`)
  await until('all four held', async () => (await listeners()).length === 4 || null)
  assert.deepEqual(
    (await listeners()).map(l => `${l.pad}:${l.agent}`).sort(),
    [':null', 'q:a', 'q:a', 'q:b'],
  )
  a.stop()
  await until('one gone', async () => (await listeners()).length === 3 || null)
  b.stop()
  again.stop()
  all.stop()
  await until('none left', async () => (await listeners()).length === 0 || null)
})

test("status: a page's questions are kept until its file changes, then read again", async () => {
  const file = path.join(dir, '.workpad', 'pads', 'kept.md')
  fs.writeFileSync(file, '# Kept\n\n:::form{name=first}\n:button[Go]\n:::\n')
  const asks = async () => (await server.status('kept'))[0]!.asks
  assert.deepEqual(await asks(), ['first'])
  assert.deepEqual(await asks(), ['first'], 'asked again: the same')
  fs.writeFileSync(
    file,
    '# Kept, renamed\n\n:::form{name=first}\n:button[Go]\n:::\n\n:::form{name=second}\n:button[Go]\n:::\n',
  )
  assert.deepEqual(await asks(), ['first', 'second'])
  assert.equal((await server.status('kept'))[0]!.title, 'Kept, renamed')
  fs.rmSync(file)
})

test("status: a page's labels are its frontmatter's, read again when its file changes", async () => {
  const file = path.join(dir, '.workpad', 'pads', 'labelled.md')
  fs.writeFileSync(file, '---\nlabels: [design, chat]\n---\n# Labelled\n')
  const labels = async () => (await server.status('labelled'))[0]!.labels
  assert.deepEqual(await labels(), ['design', 'chat'])
  fs.writeFileSync(file, '---\nlabels: done\n---\n# Labelled, done\n')
  assert.deepEqual(await labels(), ['done'])
  fs.writeFileSync(file, '# Labelled, none\n')
  assert.deepEqual(await labels(), [])
  fs.rmSync(file)
})

test("status: a page's questions, chats and forms come from one reading of it", async () => {
  // a plugin's `end` runs each time the page is made whole for reading: counted, per page
  const { server } = await serve({
    'config.ts':
      "export default { plugins: [{ name: 'count', end(page) { const n = globalThis.wpEnds ??= {}; n[page.id] = (n[page.id] ?? 0) + 1; return null } }] }\n",
  })
  const ends = () => (globalThis as { wpEnds?: Record<string, number> }).wpEnds?.q ?? 0
  const status = (await server.status('q'))[0]!
  assert.deepEqual(status.asks, ['pick'])
  assert.equal(ends(), 1, 'read once for its questions, chats and forms together')
  await server.status('q')
  assert.equal(ends(), 1, 'asked again, unchanged: not read again')
})

test("files a block or the page's markdown names beside the page get the server's address for them", async () => {
  const pics = path.join(dir, '.workpad', 'pads', 'pics')
  fs.mkdirSync(pics, { recursive: true })
  fs.writeFileSync(path.join(pics, 'shot.png'), 'png')
  fs.writeFileSync(path.join(pics, 'raw.png'), 'png')
  fs.writeFileSync(
    path.join(pics, 'p.md'),
    '# Pics\n\n::image[A shot]{src="shot.png"}\n\n![raw](raw.png)\n\n::image{src="https://example.com/x.png"}\n\n::image{src="missing.png"}\n',
  )
  const html = (await (await fetch(`${base}/api/wp/render?pad=pics/p`)).json()).html as string
  assert.match(html, /<img src="\/pics\/shot.png"/, "a block's file, from the page's folder")
  assert.match(html, /<img src="\/pics\/raw.png" alt="raw"/, "the page's own markdown image")
  assert.match(html, /<img src="https:\/\/example.com\/x.png"/, 'a URL as written')
  assert.match(html, /<img src="missing.png"/, "a file that isn't there as written")
  assert.equal((await fetch(`${base}/pics/shot.png`)).status, 200, 'served at that address')
  fs.rmSync(pics, { recursive: true })
})

test('a changed page file tells the open page', async () => {
  const watch = live(`${base}/api/wp/live?pad=q`)
  await new Promise(r => setTimeout(r, 100))
  fs.appendFileSync(path.join(dir, '.workpad', 'pads', 'q.md'), '\nMore.\n')
  await until('change', () => watch.seen.includes('change'))
  watch.stop()
})

test('a repository file changed tells its open page, in a folder made after the start too; node_modules and .git tell nothing', async () => {
  const { base, dir } = await serve()
  // the config loads, and with it the watching, on the first request
  await fetch(`${base}/q`)
  fs.mkdirSync(path.join(dir, 'src'))
  fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true })
  const file = live(`${base}/api/wp/live?pad=-/src/a.txt`)
  const dep = live(`${base}/api/wp/live?pad=-/node_modules/x/a.txt`)
  await Promise.all([file.opened, dep.opened])
  fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'a.txt'), 'dependency\n')
  fs.writeFileSync(path.join(dir, 'src', 'a.txt'), 'mine\n')
  await until('change', () => file.seen.includes('change'))
  assert.ok(!dep.seen.includes('change'), 'a file in node_modules is no page that changes')
  file.stop()
  dep.stop()
})

test('a change to the log its watch never told is told after the next watch is added, as macOS drops it', async () => {
  // every change to the log goes untold, as macOS's one stream of file events drops what it had not
  // told yet when a watch is added: what the catch-up after a watch is added must find by itself
  const real = fs.watch
  const watches = mock.method(fs, 'watch', ((dir: fs.PathLike, options: fs.WatchOptions, fn: fs.WatchListener<string | Buffer>) =>
    real(dir, options, (event, name) => {
      if (name && String(name).endsWith('events.ndjson')) return
      fn(event, name)
    })) as typeof fs.watch)
  try {
    const { base, dir } = await serve()
    await fetch(`${base}/q`)
    const tab = live(`${base}/api/wp/live?pad=q`)
    await tab.opened
    // the agent writes on the page's log, as a command does, straight to the file
    appendEvent(path.join(dir, '.workpad', 'events.ndjson'), { pad: 'q', type: 'note', data: {} }, 'cli', 'agent')
    // a page in a folder not watched yet is opened: its folder's watch is added
    fs.mkdirSync(path.join(dir, '.workpad', 'pads', 'later'))
    fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'later', 'p.md'), '# P\n')
    const other = live(`${base}/api/wp/live?pad=later/p`)
    await other.opened
    await until('the tab told of the log', () => tab.seen.includes('events'))
    tab.stop()
    other.stop()
  } finally {
    watches.mock.restore()
  }
})

test('watched folder by folder (as on Linux): a file at any depth, in a folder made later too; none in node_modules or a dot folder\'s node_modules', async () => {
  const { base, dir } = await serve({}, { watchByFolder: true })
  fs.mkdirSync(path.join(dir, 'src', 'lib'), { recursive: true })
  fs.mkdirSync(path.join(dir, '.claude', 'worktrees', 'x', 'node_modules', 'y'), { recursive: true })
  await fetch(`${base}/q`)
  await new Promise(r => setTimeout(r, 300))
  // made after the start, two deep: found by the watch of the folder it was made in
  fs.mkdirSync(path.join(dir, 'src', 'lib', 'deep'))
  await new Promise(r => setTimeout(r, 300))
  const deep = live(`${base}/api/wp/live?pad=-/src/lib/deep/a.txt`)
  const dep = live(`${base}/api/wp/live?pad=-/.claude/worktrees/x/node_modules/y/a.txt`)
  await Promise.all([deep.opened, dep.opened])
  fs.writeFileSync(path.join(dir, '.claude', 'worktrees', 'x', 'node_modules', 'y', 'a.txt'), 'dependency\n')
  fs.writeFileSync(path.join(dir, 'src', 'lib', 'deep', 'a.txt'), 'mine\n')
  await until('change', () => deep.seen.includes('change'))
  assert.ok(!dep.seen.includes('change'), 'a file in node_modules is no page that changes')
  deep.stop()
  dep.stop()
})

test('a project closed while its folders are still being walked adds no watchers afterwards', async () => {
  const { dir, server } = await serve({}, { watchByFolder: true })
  fs.mkdirSync(path.join(dir, 'src', 'lib', 'deep'), { recursive: true })
  // every watcher made from here on, and whether it is still open
  const open = new Set<unknown>()
  const real = fs.watch
  const spy = mock.method(fs, 'watch', ((...args: Parameters<typeof fs.watch>) => {
    const w = real(...args)
    open.add(w)
    w.on('close', () => open.delete(w))
    return w
  }) as typeof fs.watch)
  try {
    // the config loads: the folders are watched, the walk below them reads off the event loop
    await server.config()
    server.close()
    await new Promise(r => setTimeout(r, 300))
    assert.deepEqual([...open], [], 'a closed project watches nothing')
  } finally {
    spy.mock.restore()
  }
})

test('.workpad/ watched folder by folder (as on Linux), only what the server reads: pages at any depth, the log, a local plugin of the config', async () => {
  const { base, dir, server } = await serve(
    {
      'config.ts': "import mine from './local/plugin.ts'\nexport default { files: false, plugins: [mine] }\n",
      'local/plugin.ts': "export default { name: 'mine' }\n",
      'archive/old-2026-12-01.md': '# Old\n',
    },
    { watchByFolder: true },
  )
  await server.config()
  await new Promise(r => setTimeout(r, 300))
  // a page folder made after the start, two deep, and a page written in it
  fs.mkdirSync(path.join(dir, '.workpad', 'pads', 'notes', 'deep'))
  await new Promise(r => setTimeout(r, 300))
  const deep = live(`${base}/api/wp/live?pad=notes/deep/a`)
  const q = live(`${base}/api/wp/live?pad=q`)
  await Promise.all([deep.opened, q.opened])
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'notes', 'deep', 'a.md'), '# A\n')
  await until('the page made in a folder made later', () => deep.seen.includes('change'))
  // the log
  fs.appendFileSync(
    path.join(dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id: 'e1', ts: Date.now(), pad: 'q', type: 'comment', data: {} }) + '\n',
  )
  await until('the log', () => q.seen.includes('events'))
  // a file the config imports from a folder of .workpad/ of its own: the config loads again
  // (once the catch-up of the watches added for the open pages is over: see catchUps in server.ts)
  await new Promise(r => setTimeout(r, 800))
  q.seen.length = 0
  fs.writeFileSync(
    path.join(dir, '.workpad', 'local', 'plugin.ts'),
    "export default { name: 'mine', style: 'x.css' }\n",
  )
  await until('the config again', () => q.seen.includes('change'))
  deep.stop()
  q.stop()
})

test("the config's files: include and exclude say which of the project's files are listed and served", async () => {
  const { base, dir } = await serve({
    'config.ts': "export default { files: { include: ['docs/**', '*.md'], exclude: ['docs/private'] } }\n",
  })
  for (const [file, text] of Object.entries({
    'README.md': '# Readme\n',
    'docs/guide.md': '# Guide\n',
    'docs/private/secret.md': '# Secret\n',
    'src/a.ts': 'export {}\n',
  })) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  // the project's files are shown with its token (the next test says what is without it)
  const headers = { 'x-workpad-token': fs.readFileSync(path.join(dir, '.workpad', 'token'), 'utf8').trim() }
  const status = async (p: string) => (await fetch(`${base}/${p}`, { headers })).status
  assert.equal(await status('-/README.md'), 200)
  assert.equal(await status('-/docs/guide.md'), 200)
  assert.equal(await status('-/docs/private/secret.md'), 404, 'excluded')
  assert.equal(await status('-/src/a.ts'), 404, 'not included')
  const root = await (await fetch(`${base}/-`, { headers })).text()
  assert.match(root, /README\.md/)
  assert.match(root, />docs\/</)
  assert.doesNotMatch(root, />src\/</, 'a folder holding nothing shown is not listed')
})

test("the project's files (-/) are listed and served only with its token: as a header, or the cookie its link sets", async () => {
  const { base, dir } = await serve()
  fs.writeFileSync(path.join(dir, 'README.md'), '# Readme\n\nthe text of the readme\n')
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'a plain file\n')
  fs.writeFileSync(path.join(dir, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const token = fs.readFileSync(path.join(dir, '.workpad', 'token'), 'utf8').trim()
  // no token: a file, the listing, a raw file, and the API that reads a page by its id refuse
  for (const p of ['-/README.md', '-/notes.txt', '-/shot.png', '-/', '-']) {
    const res = await fetch(`${base}/${p}`, { redirect: 'manual' })
    assert.equal(res.status, 403, p)
    const body = await res.text()
    // nothing of the files: their text, or (a listing) their names; the address asked is in its bar
    assert.doesNotMatch(body, /the text of the readme|a plain file/, p)
    if (p === '-/' || p === '-') assert.doesNotMatch(body, /README\.md|notes\.txt/, p)
    assert.match(body, /only with its token/, `${p}: says why`)
  }
  for (const route of ['pad', 'render', 'anchors']) {
    const res = await fetch(`${base}/api/wp/${route}?pad=${encodeURIComponent('-/README.md')}`)
    assert.equal(res.status, 403, route)
    assert.match((await res.json()).error, /only with its token/)
  }
  // the reader's browser: the cookie the command line's link set
  const auth = await fetch(`${base}/_/auth?token=${token}&to=/q`, { redirect: 'manual' })
  const cookie = auth.headers.get('set-cookie')!.split(';')[0]!
  assert.ok(cookie.endsWith(`=${token}`), cookie)
  // not from another site's page, though it carries the reader's cookie
  assert.equal((await fetch(`${base}/-/README.md`, { headers: { cookie, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' } })).status, 403)
  // a link followed from a page
  const followed = { cookie, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  const readme = await fetch(`${base}/-/README.md`, { headers: followed })
  assert.equal(readme.status, 200)
  assert.match(await readme.text(), /the text of the readme/)
  assert.match(await (await fetch(`${base}/-/`, { headers: followed })).text(), /notes\.txt/)
  assert.equal((await fetch(`${base}/-/shot.png`, { headers: { cookie, 'sec-fetch-site': 'same-origin' } })).status, 200)
  // the command line: the header; the API too
  assert.equal((await fetch(`${base}/-/notes.txt`, { headers: { 'x-workpad-token': token } })).status, 200)
  const rendered = await fetch(`${base}/api/wp/render?pad=${encodeURIComponent('-/README.md')}`, { headers: { 'x-workpad-token': token } })
  assert.equal(rendered.status, 200)
  // a page needs none
  assert.equal((await fetch(`${base}/q`)).status, 200)
  assert.equal((await fetch(`${base}/api/wp/render?pad=q`)).status, 200)
})

test("the project's documents are looked for only in the folders its files can show (no git: walked)", async t => {
  const { base, dir } = await serve({ 'config.ts': "export default { files: { include: ['docs/**', '*.md'] } }\n" })
  for (const file of ['README.md', 'docs/guide.md', 'src/deep/er/notes.md', 'services/x/README.md'])
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }), fs.writeFileSync(path.join(dir, file), '# T\n')
  await fetch(`${base}/q`) // the config loads
  const read: string[] = []
  const readdir = fs.readdirSync
  t.mock.method(fs, 'readdirSync', function (this: unknown, p: fs.PathLike, ...rest: unknown[]) {
    read.push(String(p))
    return (readdir as (...a: unknown[]) => unknown).call(this, p, ...rest)
  })
  const front = await (await fetch(`${base}/`)).text()
  t.mock.restoreAll()
  assert.match(front, /docs\/guide\.md/, 'a document the include names is listed')
  assert.doesNotMatch(front, /notes\.md/)
  const into = (folder: string) => read.some(p => p.startsWith(path.join(dir, folder)))
  assert.ok(into('docs'), 'the folder the include names is walked')
  assert.ok(!into('src') && !into('services'), `no folder the include can't reach is walked: ${read.join(', ')}`)
})

test("in a git repository, the documents are git's, without new ones in a hidden folder (an agent's worktree)", async () => {
  const { base, dir } = await serve()
  execFileSync('git', ['init', '-q'], { cwd: dir })
  const write = (file: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), `# ${path.basename(file, '.md')}\n`)
  }
  for (const file of ['README.md', 'docs/guide.md', '.github/tracked.md', '.claude/worktrees/agent-x/docs/guide.md'])
    write(file)
  execFileSync('git', ['add', '.github/tracked.md'], { cwd: dir })
  const front = await (await fetch(`${base}/`)).text()
  assert.match(front, /docs\/guide\.md/, 'a new document is listed')
  assert.match(front, /\.github\/tracked\.md/, 'a tracked one in a hidden folder is too')
  // (by the copy's own folder: the checkout running the test may itself be in a worktrees/ folder)
  assert.doesNotMatch(front, /agent-x/, "a new one in a hidden folder isn't")
})

test('every page ends with a chat, unless it says not to or has one of that name; a repository file has none', async () => {
  const { base, dir, server } = await serve()
  const pages = path.join(dir, '.workpad', 'pads')
  fs.writeFileSync(path.join(pages, 'plain.md'), '# Plain\n\nText.\n')
  fs.writeFileSync(path.join(pages, 'off.md'), '---\nplugins:\n  chat: false\n---\n# Off\n')
  fs.writeFileSync(path.join(pages, 'own.md'), '# Own\n\n:::chat{name=pad}\nAsk here.\n:::\n')
  fs.writeFileSync(path.join(pages, 'id.md'), '# Id\n\n::chat{#page}\n')
  fs.writeFileSync(path.join(pages, 'shown.md'), '# Shown\n\n```md\n:::chat{name=pad}\n:::\n```\n')
  fs.writeFileSync(path.join(dir, 'README.md'), '# Readme\n')
  const main = async (p: string) => {
    const page = await (await fetch(`${base}/${p}`)).text()
    return page.slice(page.indexOf('id="wp-main"'), page.indexOf('</main>'))
  }
  const chats = (html: string) => [...html.matchAll(/data-chat="pad"/g)].length
  assert.equal(chats(await main('plain')), 1, 'at the bottom of a page')
  assert.match(await main('plain'), /Text\.<\/p>[\s\S]*data-chat="pad"/, 'after its content')
  assert.equal(chats(await main('off')), 0, 'the page turns it off')
  assert.equal(chats(await main('own')), 1, 'one of its own: not a second')
  assert.equal(chats(await main('id')), 1, 'one named by its id: not a second')
  assert.equal(chats(await main('shown')), 1, 'one shown as an example in a fence is none: the page gets its own')
  assert.equal(chats(await main('-/README.md')), 0, "a repository's own file")
  // on the page as far as the rest knows: its chat is one of the page's
  const [plain] = await server.status('plain')
  assert.deepEqual(plain!.asks, [])
})

test('a page opened before its folder is made goes live once the folder is made and written into at once', async () => {
  // a real folder in the pages: on a mount that tells nothing of it (a container's), the watch of
  // the served page's folder is what hears it; here the watch over .workpad/ may hear it too
  const { base, dir } = await serve()
  assert.equal((await fetch(`${base}/later/plan`)).status, 404)
  const watch = live(`${base}/api/wp/live?pad=later/plan`)
  assert.equal(await watch.opened, true)
  await new Promise(r => setTimeout(r, 100))
  fs.mkdirSync(path.join(dir, '.workpad', 'pads', 'later'))
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'later', 'plan.md'), '# Later\n')
  await until('the change', () => watch.seen.includes('change'))
  watch.stop()
  assert.equal((await fetch(`${base}/later/plan`)).status, 200)
})

test('a folder in the pages linked in from outside the project holds no page: not served, not watched', async () => {
  const { base, dir } = await serve()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-outside-'))
  after(() => fs.rmSync(outside, { recursive: true, force: true }))
  fs.writeFileSync(path.join(outside, 'a.md'), '# A\n')
  fs.symlinkSync(outside, path.join(dir, '.workpad', 'pads', 'linked'))
  assert.equal((await fetch(`${base}/linked/a`)).status, 404)
  assert.equal((await fetch(`${base}/linked/later/plan`)).status, 404, 'nor a page in a folder made there later')
  const watch = live(`${base}/api/wp/live?pad=linked/a`)
  assert.equal(await watch.opened, true)
  await new Promise(r => setTimeout(r, 100))
  fs.writeFileSync(path.join(outside, 'a.md'), '# A, again\n')
  fs.mkdirSync(path.join(outside, 'later'))
  fs.writeFileSync(path.join(outside, 'later', 'plan.md'), '# Later\n')
  // nothing watches it: no change is told
  await new Promise(r => setTimeout(r, 500))
  assert.ok(!watch.seen.includes('change'))
  watch.stop()
  assert.equal((await fetch(`${base}/linked/later/plan`)).status, 404)
})

test('a pages folder that is itself a link to outside the project serves no page', async () => {
  const { base, dir } = await serve()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-outside-'))
  after(() => fs.rmSync(outside, { recursive: true, force: true }))
  const pages = path.join(dir, '.workpad', 'pads')
  fs.cpSync(pages, outside, { recursive: true })
  fs.rmSync(pages, { recursive: true })
  fs.symlinkSync(outside, pages)
  assert.equal((await fetch(`${base}/q`)).status, 404)
  assert.equal((await fetch(`${base}/notes/a`)).status, 404)
})

test('close ends the live connections', async () => {
  const { base, server } = await serve()
  const watch = live(`${base}/api/wp/live?pad=q`)
  await new Promise(r => setTimeout(r, 100))
  server.close()
  assert.equal(await watch.done, 'ended')
})

test('the live channel: a WebSocket from a page of this machine, not from another site', async () => {
  const ours = live(`${base}/api/wp/live?pad=q`, { origin: base })
  assert.equal(await ours.opened, true)
  ours.stop()
  const theirs = live(`${base}/api/wp/live?pad=q`, { origin: 'https://example.com' })
  assert.equal(await theirs.opened, false, 'refused: a WebSocket has no CORS to keep other sites out')
})

test("an open write from another site is refused: the page's own and the command line's go through", async () => {
  const { base, dir } = await serve()
  const post = (text: string, headers: Record<string, string>) =>
    fetch(`${base}/api/wp/events`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ pad: 'q', type: 'chat:message', data: { chat: 'talk', text } }),
    })
  const json = { 'content-type': 'application/json' }
  // the command line: no Origin, no Sec-Fetch-Site
  assert.equal((await post('cli', json)).status, 200)
  // the page itself
  assert.equal((await post('page', { ...json, origin: base, 'sec-fetch-site': 'same-origin' })).status, 200)
  // what a form or a no-cors fetch of another site can send: no preflight for text/plain
  assert.equal((await post('plain', { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post('form', { 'content-type': 'application/x-www-form-urlencoded' })).status, 415)
  assert.equal((await post('site', { ...json, origin: 'https://example.com' })).status, 403)
  assert.equal((await post('port', { ...json, origin: 'http://localhost:1' })).status, 403, 'another server on this machine')
  assert.equal((await post('cross', { ...json, 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await post('same-site', { ...json, 'sec-fetch-site': 'same-site' })).status, 403)
  const said = fs
    .readFileSync(path.join(dir, '.workpad', 'events.ndjson'), 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l).data.text)
  assert.deepEqual(said, ['cli', 'page'])
})

/** The status a held GET answers with (its headers), then let go of: a stream never ends by itself. */
async function heldStatus(url: string, headers: Record<string, string> = {}): Promise<number> {
  const controller = new AbortController()
  const res = await fetch(url, { headers, signal: controller.signal })
  controller.abort()
  return res.status
}

test("an agent's channel and its pings need the project's token: no other process confirms one", async () => {
  const { base, dir } = await serve()
  const token = fs.readFileSync(path.join(dir, '.workpad', 'token'), 'utf8').trim()
  const ping = (headers: Record<string, string>) =>
    fetch(`${base}/api/wp/ping`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ session: 's1' }),
    })
  assert.equal((await ping({})).status, 403, 'a ping without the token')
  assert.equal((await ping({ 'x-workpad-token': 'wrong' })).status, 403)
  assert.equal((await ping({ 'x-workpad-token': token })).status, 200, "the command line's, with it")
  const line = `${base}/api/wp/channel?id=c1&session=s1&confirmed`
  assert.equal(await heldStatus(line), 403, 'a line that says it was confirmed, without the token')
  assert.equal(await heldStatus(line, { 'sec-fetch-site': 'cross-site' }), 403, "another site's link or picture")
  assert.equal(await heldStatus(line, { 'x-workpad-token': token, 'sec-fetch-site': 'cross-site' }), 403)
  await until('no channel was held', async () => ((await (await fetch(`${base}/api/wp/channels`)).json()) as unknown[]).length === 0)
  assert.equal(await heldStatus(line, { 'x-workpad-token': token }), 200, "the channel's own line")
})

test('a listener is never held for a page of another site: the command line and the page itself are', async () => {
  const { base } = await serve()
  const listen = `${base}/api/wp/listen?pad=q&agent=a1`
  assert.equal(await heldStatus(listen, { 'sec-fetch-site': 'cross-site' }), 403, "another site's link or picture")
  assert.equal(await heldStatus(listen, { 'sec-fetch-site': 'same-site' }), 403, 'another port of localhost')
  assert.equal(await heldStatus(listen, { origin: 'https://example.com' }), 403, "another site's fetch")
  assert.equal(await heldStatus(`${base}/api/wp/listen?unfollowed=1`, { 'sec-fetch-site': 'cross-site' }), 403)
  assert.equal(await heldStatus(listen), 200, 'the command line')
  assert.equal(await heldStatus(listen, { origin: base, 'sec-fetch-site': 'same-origin' }), 200, 'the page itself')
})

test('the live channel: not from a page of another server on this machine', async () => {
  const other = live(`${base}/api/wp/live?pad=q`, { origin: 'http://localhost:1' })
  assert.equal(await other.opened, false, 'a page at another port is another origin')
})

test('a request for a host name the server is not known by is refused: DNS rebinding', async () => {
  const at = new URL(base)
  const get = (host: string) =>
    new Promise<number>((resolve, reject) =>
      http
        .get({ host: at.hostname, port: at.port, path: '/api/wp/health', headers: { host } }, res => {
          res.resume()
          resolve(res.statusCode ?? 0)
        })
        .on('error', reject),
    )
  assert.equal(await get(`localhost:${at.port}`), 200)
  assert.equal(await get(`127.0.0.1:${at.port}`), 200)
  assert.equal(await get(`[::1]:${at.port}`), 200)
  assert.equal(await get(`evil.example.com:${at.port}`), 421)
  const named = await serve({}, { origins: () => ['https://workpad.local'] })
  const port = new URL(named.base).port
  const getNamed = (host: string) =>
    new Promise<number>((resolve, reject) =>
      http
        .get({ host: '127.0.0.1', port, path: '/api/wp/health', headers: { host } }, res => {
          res.resume()
          resolve(res.statusCode ?? 0)
        })
        .on('error', reject),
    )
  assert.equal(await getNamed('workpad.local'), 200, 'a name the config gives')
  assert.equal(await getNamed('evil.example.com'), 421)
  // the live channel too: its handshake, by hand (a WebSocket sends the Host of its URL)
  const handshake = (host: string) =>
    new Promise<number>((resolve, reject) =>
      http
        .get({
          host: at.hostname,
          port: at.port,
          path: '/api/wp/live?pad=q',
          headers: { host, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' },
        })
        .on('upgrade', (res, socket) => {
          socket.destroy()
          resolve(res.statusCode ?? 0)
        })
        .on('response', res => {
          res.resume()
          resolve(res.statusCode ?? 0)
        })
        .on('error', reject),
    )
  assert.equal(await handshake(`localhost:${at.port}`), 101)
  assert.equal(await handshake(`evil.example.com:${at.port}`), 421)
})

test('the live channel is the core plugin\'s: /api/live and /api/watch are gone', async () => {
  const old = live(`${base}/api/live?page=q`)
  assert.equal(await old.opened, false)
  assert.equal((await fetch(`${base}/api/watch?page=q`)).status, 404)
})

test("the core's endpoints are the wp plugin's: the old /api/<name> and /api/workpad/<name> paths answer nothing", async () => {
  const gets = [
    'projects', 'pads', 'forms', 'chats', 'subscriptions', 'agents', 'events?pad=q', 'status', 'listeners',
    'health', 'attention?pad=q', 'channels', 'stamps', 'handed-out', 'docs', 'pad?pad=q', 'render?pad=q',
    'anchors?pad=q', 'stream', 'listen?pad=q', 'channel?id=c&session=s',
  ]
  const posts = [
    'markdown', 'render', 'blocks', 'messages', 'events', 'scroll', 'created', 'ping', 'forms/hold',
    'shutdown', 'forms/release', 'forms/settle', 'handled', 'pad', 'move',
  ]
  for (const prefix of ['', 'workpad/'])
    for (const path of gets) {
      const res = await fetch(`${base}/api/${prefix}${path}`)
      assert.equal(res.status, 404, `GET /api/${prefix}${path}`)
      await res.body?.cancel()
    }
  for (const prefix of ['', 'workpad/'])
    for (const path of posts) {
      const res = await fetch(`${base}/api/${prefix}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      assert.equal(res.status, 404, `POST /api/${prefix}${path}`)
      await res.body?.cancel()
    }
})

test('a config that fails to load keeps the live channel, so its tabs hear the fix', async () => {
  const { base, dir } = await serve({ 'config.ts': 'export default {\n' })
  const watch = live(`${base}/api/wp/live?pad=q`)
  assert.equal(await watch.opened, true)
  await new Promise(r => setTimeout(r, 100))
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'q.md'), '# Changed\n')
  await until('the change', () => watch.seen.includes('change'))
  watch.stop()
})

test("a plugin's route hears what the server hears (ctx.onChange), and its tabs count (ctx.follow)", async () => {
  const { base, dir } = await serve({
    'config.ts': `export default { plugins: [{ name: 'probe', setup: () => ({ routes: {
  'GET /heard': (req, ctx) => {
    const heard = []
    const off = ctx.onChange(change => heard.push(change))
    const release = ctx.follow('q')
    return new Promise(r => setTimeout(() => { off(); release(); r(Response.json(heard)) }, 400))
  },
} }) }] }
`,
    token: 'secret\n',
  })
  const token = 'secret'
  const heard = fetch(`${base}/api/probe/heard`, { headers: { 'x-workpad-token': token } }).then(r => r.json())
  await new Promise(r => setTimeout(r, 150))
  const scrolled = await fetch(`${base}/api/wp/scroll`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-workpad-token': token },
    body: JSON.stringify({ pad: 'q', to: 'Q' }),
  })
  assert.deepEqual(await scrolled.json(), { tabs: 1 }, 'the route follows q: one tab shows it')
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'q.md'), '# Changed\n')
  const changes = (await heard) as { type: string; pad?: string; pads?: string[] }[]
  assert.ok(changes.some(c => c.type === 'events' && c.pads?.includes('q')), 'the scroll, an event of q')
  assert.ok(changes.some(c => c.type === 'change' && c.pad === 'q'), 'q changed')
})

test("a plugin's files go in .workpad/assets/<name>/, made once read, kept out of the repository", async () => {
  const { base, dir } = await serve({
    'config.ts': `export default { plugins: [{ name: 'probe', setup: () => ({ routes: {
  'GET /assets': (req, ctx) => Response.json({ dir: ctx.assetsDir }),
} }) }] }
`,
    token: 'secret\n',
  })
  const assets = path.join(dir, '.workpad', 'assets', 'probe')
  assert.equal(fs.existsSync(assets), false, 'nothing made before it is read')
  const res = await fetch(`${base}/api/probe/assets`, { headers: { 'x-workpad-token': 'secret' } })
  assert.deepEqual(await res.json(), { dir: assets })
  assert.ok(fs.statSync(assets).isDirectory())
  assert.match(fs.readFileSync(path.join(assets, '.gitignore'), 'utf8'), /^\*$/m)
})

test("a plugin's public folder is served, TypeScript stripped; nothing beside it: not the token, the log, the config", async () => {
  // a plugin written inline in the config: its public folder is .workpad/public/
  const { base } = await serve({
    'config.ts': "export default { plugins: [{ name: 'probe', setup: () => ({ client: 'probe.client.ts' }) }] }\n",
    'public/probe.client.ts':
      "import { twice } from './helper.ts'\nimport type { Api } from './types.ts'\nconst n: number = twice(2)\nexport default (_root: HTMLElement, _page: unknown, _api: Api) => n\n",
    'public/helper.ts': 'export const twice = (x: number): number => x * 2\n',
    'public/look.css': 'p { color: red }\n',
    'beside.js': 'export const secret = 1\n',
    token: 'secret\n',
    'events.ndjson': '',
  })
  const page = await (await fetch(`${base}/q`)).text()
  const client = /"client":"([^"]*probe\.client\.ts)"/.exec(page)?.[1]
  assert.ok(client, "the page names the plugin's module")
  const res = await fetch(`${base}${client}`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8')
  assert.doesNotMatch(await res.text(), /: number|import type/, 'its types are gone')
  // in the folder: what the module imports, and anything else in it (the temporary folder may sit behind a symlink, so named as the server names it)
  const at = (file: string) =>
    `${base}${client.replace(/public\/probe\.client\.ts$/, file.split('/').map(encodeURIComponent).join('/'))}`
  const helper = await fetch(at('public/helper.ts'))
  assert.equal(helper.status, 200)
  assert.doesNotMatch(await helper.text(), /: number/)
  assert.equal((await fetch(at('public/look.css'))).status, 200)
  // beside it: never
  for (const file of ['token', 'events.ndjson', 'config.ts', 'beside.js', 'public'])
    assert.equal((await fetch(at(file))).status, 404, file)
})

test('a plugin naming a file outside its public folder is a config error, shown on the page', async () => {
  const { base } = await serve({
    'config.ts': "export default { plugins: [{ name: 'leaky', style: new URL('./token', import.meta.url) }] }\n",
    token: 'secret\n',
  })
  const page = await (await fetch(`${base}/q`)).text()
  assert.match(page, /plugin leaky: style: .*token is not in its public folder/)
  assert.doesNotMatch(page, /secret/)
})

test('the built-in plugins bring their blocks without any config', async () => {
  const { base, dir } = await serve()
  fs.writeFileSync(
    path.join(dir, '.workpad', 'pads', 'blocks.md'),
    '> [!TIP] Hi\n> There.\n\n:::chat{name=talk}\n:::\n',
  )
  const page = await (await fetch(`${base}/blocks`)).text()
  assert.match(page, /class="wp-alert"/)
  assert.match(page, /data-chat="talk"/)
})

test('a form has its chat under it, unless it says chat=false', async () => {
  const { base, dir } = await serve()
  fs.writeFileSync(
    path.join(dir, '.workpad', 'pads', 'f.md'),
    ':::form{name=ask}\n:radio[A]{name=x}\n:::\n\n:::form{name=go chat=false}\n:button[Start it]\n:::\n',
  )
  const page = await (await fetch(`${base}/f`)).text()
  const form = (name: string) => new RegExp(`<form name="${name}"[^]*?<\\/form>`).exec(page)?.[0] ?? ''
  assert.match(form('ask'), /data-block="chat-thread"[^>]*id="chat:ask"/, 'ask has its chat')
  assert.ok(form('go'), 'the form go')
  assert.doesNotMatch(form('go'), /chat-thread|id="chat:/, 'go has none')
})

test("alerts: a quote that starts with its type, GitHub's and Obsidian's; another type, or none, a quote", async () => {
  const { base, dir } = await serve()
  fs.writeFileSync(
    path.join(dir, '.workpad', 'pads', 'alerts.md'),
    [
      '> [!WARNING] Heads *up*',
      '> Solid 2 is a release candidate.',
      '>',
      '> - a list too',
      '',
      '> [!tip]',
      '> No title of its own.',
      '',
      '> [!NOTE]- Folded, as Obsidian writes it',
      '',
      '> [!FOO] Not a type',
      '> Stays a quote.',
      '',
      '> Just a quote.',
      '',
      ':::alert{type=note}',
      'Not a directive.',
      ':::',
      '',
    ].join('\n'),
  )
  // (each block's version, data-wp-version, left out: what is asked here is the block's own HTML)
  const page = (await (await fetch(`${base}/alerts`)).text()).replace(/ data-wp-version="[^"]*"/g, '')
  const boxes = [...page.matchAll(/<aside class="wp-alert" data-type="(\w+)"><div class="wp-alert-title">([\s\S]*?)<\/div>([\s\S]*?)<\/aside>/g)]
  assert.deepEqual(
    boxes.map(m => [m[1], m[2]]),
    [
      ['warning', 'Heads <em>up</em>'],
      ['tip', 'Tip'],
      ['note', 'Folded, as Obsidian writes it'],
    ],
    'its type; the title after it, else the type named; a fold marker dropped',
  )
  assert.match(boxes[0][3], /<p>Solid 2 is a release candidate.<\/p>[\s\S]*<li>a list too<\/li>/, 'the rest of the quote, any markdown')
  assert.match(page, /<blockquote>\s*<p>\[!FOO\] Not a type<\/p>[\s\S]*Stays a quote/, 'an unknown type: the quote as written')
  assert.match(page, /<blockquote>\s*<p>Just a quote.<\/p>/)
  assert.match(page, /class="wp-unknown" data-directive="alert"/, ':::alert is no block: one way to write it')
})

test("what is wrong on a page is told above it: a block nobody brings, an input outside its form, an attribute not read, a missing anchor; a right page, nothing", async () => {
  const { base, dir } = await serve()
  const write = (name: string, text: string) => fs.writeFileSync(path.join(dir, '.workpad', 'pads', `${name}.md`), text)
  write(
    'wrong',
    [
      '# Wrong',
      '',
      ':::tabz[Typo]',
      'a',
      ':::',
      '',
      ':::form{name=q}',
      ':::details[Why]',
      'Because.',
      ':::',
      ':radio[Yes]{name=a}',
      ':::',
      '',
      '::::grid{wide cols=2}',
      ':::item[A]',
      'a',
      ':::',
      '::::',
      '',
      '[a link](#nowhere), [one that works](#wrong), at 10:30.',
      '',
    ].join('\n'),
  )
  write(
    'right',
    [
      '# Right',
      '',
      '::::form{name=q}',
      ':::details[Why]',
      'Because.',
      ':::',
      ':radio[Yes]{name=a}',
      '::::',
      '',
      '::::grid{cols=2 compose=window wide}',
      ':::item[A]',
      'a',
      ':::',
      '::::',
      '',
      '[to the form](#form:q), at 10:30.',
      '',
    ].join('\n'),
  )
  const notices = async (page: string) =>
    ((await (await fetch(`${base}/api/wp/render?pad=${page}`)).json()) as { notices: string[] }).notices
  const wrong = await notices('wrong')
  assert.equal(wrong.length, 4, wrong.join('\n'))
  assert.ok(wrong.some(n => /^`:radio` is outside any form/.test(n)))
  assert.ok(wrong.some(n => /^no block `:::tabz` here/.test(n)))
  assert.ok(wrong.some(n => /^`:::grid` doesn't read `wide`/.test(n)))
  assert.ok(wrong.some(n => /^a link to `#nowhere`/.test(n)))
  assert.deepEqual(await notices('right'), [], 'nothing, also for 10:30, a composed block, a working link')
})

test('a page that is not there: a styled page saying so, the path in it as written, never markup', async () => {
  const { base } = await serve()
  const res = await fetch(`${base}/nothing-here`)
  assert.equal(res.status, 404)
  // (each block's version, data-wp-version, left out: what is asked here is the block's own HTML)
  const page = (await res.text()).replace(/ data-wp-version="[^"]*"/g, '')
  assert.match(page, /<link rel="stylesheet" href="[^"]*base\.css"/, "the page's styles")
  assert.match(page, /<h1 id="not-found">Not found<\/h1>/)
  assert.match(page, /nothing-here does not exist yet/)
  const crafted = await (await fetch(`${base}/x%3Cb%3Ey%3C%2Fb%3E%3A%3Abutton%5BGo%5D`)).text()
  const main = crafted.slice(crafted.indexOf('<main'), crafted.indexOf('</main>'))
  assert.doesNotMatch(main, /<b>|<button/, 'neither markup nor a block from the path')
  assert.match(main, /x&#x3C;b>y&#x3C;\/b>::button\[Go\]|x&lt;b&gt;y/)
})

test('code fences show their text: ```text is code, not a text field, and a diff without hunks shows every line', async () => {
  const { base, dir } = await serve()
  fs.writeFileSync(
    path.join(dir, '.workpad', 'pads', 'code.md'),
    '# Code\n\n```text\nError: it failed\n```\n\n```diff\n function f() {\n-  return 1\n+  return 2\n }\n```\n\nAfter.\n',
  )
  // (each block's version, data-wp-version, left out: what is asked here is the block's own HTML)
  const page = (await (await fetch(`${base}/code`)).text()).replace(/ data-wp-version="[^"]*"/g, '')
  const main = page.slice(page.indexOf('<main'), page.indexOf('</main>')).replace(/<span[^>]*>|<\/span>/g, '')
  assert.doesNotMatch(main, /<input/, 'no text field')
  assert.match(main, /Error: it failed/)
  assert.match(main, /return 1[\s\S]*return 2/, "the diff's lines")
  assert.match(main, /<p>After\.<\/p>/)
})

test('a message is markdown, rendered like a page, diagrams too, without raw HTML or directives', async () => {
  const { base } = await serve()
  const res = await fetch(`${base}/api/wp/markdown`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      texts: [
        '**bold**, `code` and <b onclick="x()">raw</b> :button[Go]{name=go}',
        '```ts\nconst a = 1\n```',
        '```mermaid\nflowchart LR\n  A["one<br/>two"] --> B\n```',
      ],
    }),
  })
  const { html, styles } = (await res.json()) as { html: string[]; styles: string[] }
  assert.match(html[0], /<strong>bold<\/strong>, <code>code<\/code>/)
  assert.doesNotMatch(html[0], /<b onclick/, 'raw HTML is text')
  assert.match(html[0], /&#x3C;b onclick="x\(\)">raw&#x3C;\/b>|&lt;b onclick/)
  assert.match(html[0], /:button\[Go\]\{name="go"\}/, 'a directive as written')
  assert.doesNotMatch(html[0], /<button/)
  assert.match(html[1], /<pre class="shiki/, 'a fence goes to the code block')
  assert.ok(styles.length >= 1, "with the code block's stylesheet")
  assert.match(html[2], /<figure class="wp-diagram[^"]*"[^>]*><svg/, 'a diagram, as a forge draws one in a comment')
})

test("an agent's chat message is a small page: every block, its forms named in its chat; the reader's is not", async () => {
  const msg = (id: string, text: string, from?: 'cli') =>
    JSON.stringify({
      id,
      ts: '2026-01-01T00:00:00Z',
      pad: 'q',
      type: 'chat:message',
      action: null,
      data: { chat: 'talk', text },
      ...(from ? { from } : {}),
    })
  const { base } = await serve({
    'events.ndjson':
      [
        msg('a1', ':::form\n:button[One]\n:::', 'cli'),
        msg('r1', ':::form{name=mine}\n:::'),
        msg(
          'a2',
          'Pick:\n\n:::form{name=pick}\n:radio[A]{name=x value=a}\n:::\n\n:::form\n:button[Two]\n:::\n\n:::details[More]\nText.\n:::',
          'cli',
        ),
      ].join('\n') + '\n',
  })
  const res = await fetch(`${base}/api/wp/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids: ['a1', 'r1', 'a2', 'nope'] }),
  })
  const { html } = (await res.json()) as { html: string[] }
  assert.match(
    html[0]!,
    /<form name="talk\/1" class="wp-form wp-window"\s+id="form:talk\/1">/,
    'an unnamed form numbered in its chat',
  )
  assert.equal(html[1], '', "the reader's message is no page")
  assert.match(html[2]!, /<form name="talk\/pick"/, 'a named one under its chat')
  assert.match(html[2]!, /<form name="talk\/2"/, "numbered after the earlier message's")
  assert.match(html[2]!, /<details class="wp-details"\s+id="details:talk\/more"/)
  assert.doesNotMatch(html[2]!, /data-block="chat-thread"/, 'a form in a message has the chat it is in')
  assert.equal(html[3], '')
})

test("blocks a plugin's client asks for: every block as on the page, islands named apart, never outside the project", async () => {
  const { base } = await serve()
  const ask = (page: string, texts: string[]) =>
    fetch(`${base}/api/wp/blocks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pad: page, texts }),
    })
  const res = await ask('notes', ['::chat{name=note-1}', '::chat{name=note-2}'])
  const { html, islands } = (await res.json()) as { html: string[]; islands: Record<string, { block: string; props: any }> }
  assert.match(html[0]!, /data-chat="note-1"/, 'a chat block')
  assert.match(html[0]!, /data-wp-island="(b[0-9a-f]{10}-1)"/, 'its island, named by its text')
  const ids = Object.keys(islands)
  assert.equal(ids.length, 2, 'one island per chat, apart')
  for (const id of ids) assert.match((islands[id] as any).client, /^\/_\//, 'its client at an address the server serves')
  assert.deepEqual(
    ids.map(id => islands[id]!.props.chat).sort(),
    ['note-1', 'note-2'],
  )
  // what is wrong in each text, as a page's render says
  const checked = (await (await ask('notes', ['Fine.', ':::nosuchblock\nx\n:::'])).json()) as { problems: string[][] }
  assert.deepEqual(checked.problems[0], [])
  assert.match(checked.problems[1]![0]!, /no block `:::nosuchblock`/)
  assert.equal((await ask('../../etc/passwd', ['x'])).status, 200, 'resolved inside the pages')
  assert.equal((await ask('', 'x' as any)).status, 400)
})

test("status: the forms in the agent's messages are the page's questions, in a chat still on the page", async () => {
  const msg = (id: string, chat: string, text: string) =>
    JSON.stringify({
      id,
      ts: '2026-01-01T00:00:00Z',
      pad: 'talks',
      type: 'chat:message',
      action: null,
      data: { chat, text },
      from: 'cli',
    })
  const { dir, server } = await serve({
    'events.ndjson':
      [
        msg('a1', 'talk', ':::form{name=way}\n:::\n\n:::form\n:::'),
        msg('a2', 'gone', ':::form{name=left}\n:::'),
        JSON.stringify({
          id: 'r1',
          ts: '2026-01-01T00:00:01Z',
          pad: 'talks',
          type: 'talk/way',
          action: 'Send',
          data: {},
        }),
      ].join('\n') + '\n',
  })
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'talks.md'), '# Talks\n\n:::chat{name=talk}\n:::\n')
  const [p] = await server.status('talks')
  assert.deepEqual(p!.asks, ['talk/way', 'talk/1'], 'not the one in a chat no longer on the page')
  assert.deepEqual(p!.open, ['talk/1'], 'one answered, one open')
})

test("a form named with a slash on the page is refused: those are a chat message's", async () => {
  const { base, dir } = await serve()
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'slash.md'), ':::form{name=a/b}\n:::\n')
  const page = await (await fetch(`${base}/slash`)).text()
  assert.match(page, /form name &quot;a\/b&quot; has a slash/)
})

test("#n and !n link to the issues and merge requests of the project's GitLab remote", async () => {
  const { base, dir } = await serve()
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['remote', 'add', 'origin', 'git@gitlab.example.com:team/app.git'], { cwd: dir })
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'refs.md'), 'Closes #7 via !8; `#9` stays.\n')
  const page = await (await fetch(`${base}/refs`)).text()
  assert.match(page, /<a href="https:\/\/gitlab.example.com\/team\/app\/-\/issues\/7"[^>]*>#7<\/a>/)
  assert.match(page, /<a href="https:\/\/gitlab.example.com\/team\/app\/-\/merge_requests\/8"[^>]*>!8<\/a>/)
  assert.match(page, /<code>#9<\/code>/)
})

test('an iframe shows an HTML file next to the pages, as it is; a script src is refused', async () => {
  const { base, dir } = await serve()
  const pages = path.join(dir, '.workpad', 'pads')
  fs.writeFileSync(path.join(pages, 'demo.html'), '<!doctype html><p id="inside">inside</p>')
  fs.writeFileSync(
    path.join(pages, 'f.md'),
    '::iframe[The demo]{src="demo.html" height=300}\n\n::iframe{src="javascript:alert(1)"}\n',
  )
  const page = await (await fetch(`${base}/f`)).text()
  assert.match(page, /<iframe src="\/demo.html" title="The demo"/, "the server's address for it")
  assert.match(page, /style="height: 300px"/)
  assert.match(page, /iframe: src must be an http\(s\) URL or a path, not javascript:/)
  assert.doesNotMatch(page, /src="javascript:/)
  const framed = await fetch(`${base}/demo.html`)
  assert.equal(framed.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.match(await framed.text(), /id="inside"/)
})

test("a config plugin with a built-in's name replaces it; a plugin's style is on every page", async () => {
  const { base, dir } = await serve({
    'config.ts': `export default { plugins: [{ name: 'details', style: 'every.css', blocks: { details: { html: () => '<p class="mine">mine</p>' } } }] }\n`,
    'public/every.css': 'p { color: red }\n',
  })
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'c.md'), ':::details[Why]\nThere.\n:::\n')
  const page = await (await fetch(`${base}/c`)).text()
  assert.match(page, /class="mine"/)
  // in the content: the page's own folded "no longer on this page" after it is the core's
  assert.doesNotMatch(page.slice(page.indexOf('<main'), page.indexOf('</main>')), /<details/)
  assert.match(page, /every\.css/)
})

test('two plugins bringing the same block is a config error, shown on the page', async () => {
  const { base, dir } = await serve({
    'config.ts': `export default { plugins: [{ name: 'other', blocks: { grid: { html: () => '' } } }] }\n`,
  })
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'g.md'), '# G\n')
  assert.match(await (await fetch(`${base}/g`)).text(), /block &quot;grid&quot; comes from two plugins: grid and other/)
})

test("status counts the reader's events for an agent: answers and declared ones, not other plugin events", async () => {
  const { base, server } = await serve()
  const post = (type: string, data = {}) =>
    fetch(`${base}/api/wp/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pad: 'q', type, data }) })
  await post('votes:up')
  await post('chat:message', { chat: 'talk', text: 'hi' }) // the chat plugin declares it handOut
  await post('pick', { x: 'A' })
  const types = answersFor((await server.status('q'))[0]!, 'not-received').map(e => e.type)
  assert.deepEqual(types.sort(), ['chat:message', 'pick'])
})

test("a plugin's event types must be named after it", async () => {
  const { base, dir } = await serve({
    'config.ts': `export default { plugins: [{ name: 'votes', events: { 'up': {} } }] }\n`,
  })
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'v.md'), '# V\n')
  assert.match(
    await (await fetch(`${base}/v`)).text(),
    /event type &quot;up&quot; must be named after it: votes:&lt;what&gt;/,
  )
})

test('compose: a block goes in what the plugins its compose attribute names compose, in the order written', async () => {
  const { base, server } = await serve({
    'config.ts': [
      'export default { plugins: [',
      '  { name: \'outer\', compose: ({ children, attrs }) => `<section class="outer" data-title="${attrs.title ?? \'\'}">${children}</section>` },',
      '  { name: \'inner\', compose: ({ children, block, open }) => `<div class="inner" data-block="${block}" data-open="${open}">${children}</div>` },',
      '] }',
      '',
    ].join('\n'),
    'pads/c.md': [
      '# Composed',
      '',
      '::image{src="shot.png" compose=inner,outer title="the title"}',
      '',
      '::::grid{compose=outer}',
      ':::item',
      'Inside.',
      ':::',
      '::::',
      '',
      '::image{src="plain.png" outer inner}',
      '',
      '```text {compose="inner"}',
      'code',
      '```',
      '',
      '::image{src="typo.png" compose=nobody}',
      '',
    ].join('\n'),
  })
  // (each block's version, data-wp-version, left out: what is asked here is the block's own HTML)
  const page = (await (await fetch(`${base}/c`)).text()).replace(/ data-wp-version="[^"]*"/g, '')
  // the first named innermost; what the block shows on its own, as `open`; its attributes
  assert.match(
    page,
    /<section class="outer" data-title="the title"><div class="inner" data-block="image" data-open="shot.png"><img src="shot.png"/,
  )
  assert.match(page, /<section class="outer" data-title="">[\s\S]*?wp-grid/)
  assert.match(page, /<div class="inner" data-block="code" data-open="null">/, 'fences too, nothing to open')
  assert.doesNotMatch(
    page,
    /<(section|div) class="(outer|inner)"[^>]*>(<[^>]+>)*<img src="plain.png"/,
    "a plugin's name alone is no compose",
  )
  assert.match(
    page,
    /compose: no plugin named "nobody" composes around blocks/,
    'a name nobody composes: said in place',
  )

  // a build that skips a plugin leaves its composing out, quietly
  const result = await server.build({ pads: ['.workpad/pads/c.md'], out: 'site', skip: ['outer'] })
  const built = fs.readFileSync(result.pages[0]!.to, 'utf8')
  assert.doesNotMatch(built, /class="outer"/)
  assert.doesNotMatch(built, /no plugin named "outer"/)
  assert.match(built, /class="inner"/)
})

test("a project's own overview is a board of its pages, its rows without the project's name", async () => {
  const { base } = await serve()
  const html = await (await fetch(`${base}/`)).text()
  assert.match(html, /class="wp-board wp-columns" data-board="state"/)
  // q holds an open question: its card waits for the reader, linked to where it waits
  assert.match(html, /<section class="wp-board-column wp-window wp-board-waiting wp-board-waits">[\s\S]*href="\/q"/)
  assert.match(
    html,
    /<a class="wp-count-pill" href="\/q#form:pick" title="1 question waiting for you" data-kind="question"\s*><svg[\s\S]*?<\/svg>1</,
  )
  assert.doesNotMatch(html, /wp-board-project/)
  // nothing under it: the board takes the window's height
  assert.doesNotMatch(html, /how to write pads/)
})

test("the overview's unread pill links the first unread message's own anchor: a chat's message, one in a comment's thread", async () => {
  const line = (e: Record<string, unknown>) => JSON.stringify({ action: null, ...e }) + '\n'
  const { base } = await serve({
    'pads/r.md': '# R\n\n:::chat{name=talk}\n:::\n',
    'pads/s.md': '# S\n\nA passage to talk about.\n',
    'events.ndjson':
      line({ id: 'm1', ts: '2026-01-01T00:00:00Z', pad: 'r', type: 'chat:message', data: { chat: 'talk', text: 'hi' }, from: 'cli' }) +
      line({ id: 'c1', ts: '2026-01-01T00:00:01Z', pad: 's', type: 'comments:new', data: { quote: 'passage', text: 'why?' } }) +
      line({ id: 'b1', ts: '2026-01-01T00:00:01Z', pad: 's', type: 'chat:new', data: { chat: 'comment-c1', source: 'comments', about: 'c1' } }) +
      line({ id: 'x1', ts: '2026-01-01T00:00:02Z', pad: 's', type: 'chat:message', data: { chat: 'comment-c1', text: 'because' }, from: 'cli' }),
  })
  // the page draws its chat once, so the chat is on it (chat:new)
  await fetch(`${base}/r`)
  const html = await (await fetch(`${base}/`)).text()
  // the chat's message itself, and the reply in the thread's chat, itself too (the thread draws it): each its own id
  assert.match(html, /<a class="wp-count-pill" href="\/r#message:m1" title="1 message you haven’t read" data-kind="unread"/)
  assert.match(html, /<a class="wp-count-pill" href="\/s#message:x1" title="1 message you haven’t read" data-kind="unread"/)
})

test('a project without pages keeps the plain overview', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-server-'))
  padsFolder(dir)
  const server = createServer(projectAt(dir)!)
  const http_ = http.createServer((req, res) => void server.handle(req, res))
  await new Promise<void>(r => http_.listen(0, '127.0.0.1', r))
  after(() => {
    server.close()
    http_.closeAllConnections()
    http_.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const html = await (await fetch(`http://127.0.0.1:${(http_.address() as AddressInfo).port}/`)).text()
  assert.match(html, /No pads yet/)
  assert.doesNotMatch(html, /class="wp-board[ "]/)
})

test('a change made just as the server adds a watch is not lost', async () => {
  // The config changes and a new page is written, and the page opens at once, so the server adds a
  // watch for its folder before it heard of either: on macOS adding a watch can drop what the
  // watches had not told yet. Several servers, to meet it
  for (let round = 0; round < 20; round++) {
    const { base, dir, server } = await serve({ 'config.ts': 'export default {}\n' })
    const notices = async (page: string) =>
      ((await (await fetch(`${base}/api/wp/render?pad=${page}`)).json()) as { notices: string[] }).notices
    // started as `workpad serve` starts it: its config loaded, so the project's files are watched
    await server.config()
    fs.writeFileSync(path.join(dir, '.workpad', 'config.ts'), "export default { roles: { w: { hears: 'jobs/*' } } }\n")
    fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'p.md'), '# P\n')
    await notices('p')
    await until(`server ${round}: the config changed`, async () =>
      (await notices('notes/a')).some(n => n.includes("'*' stands alone")),
    )
  }
})

test('an event on a page id with `..` is refused (400), and the log keeps nothing of it', async () => {
  const { base, dir } = await serve({})
  const res = await fetch(`${base}/api/wp/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pad: '../../outside', type: 'note', data: { n: 1 } }),
  })
  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /\.\./)
  const log = path.join(dir, '.workpad', 'events.ndjson')
  assert.ok(!fs.existsSync(log) || !fs.readFileSync(log, 'utf8').includes('outside'))
})

test("a sketch's document is served at its own address, sandboxed by its own policy, with no token", async () => {
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'sketched.md'), '# Sketched\n\n:::iframe\n<script>document.title = "x"</script>\n:::\n')
  const html = (await (await fetch(`${base}/api/wp/render?pad=sketched`)).json()).html as string
  const src = /<iframe src="(\/_\/sandbox\/[0-9a-f]+\.html)" sandbox="allow-scripts allow-popups allow-forms"/.exec(html)?.[1]
  assert.ok(src, html)
  const res = await fetch(`${base}${src}`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-security-policy'), 'sandbox allow-scripts allow-popups allow-forms')
  assert.match(res.headers.get('content-type')!, /^text\/html/)
  assert.match(await res.text(), /^<!doctype html><base href="\/"><meta charset="utf-8">\n<script>document.title = "x"<\/script>/)
  assert.equal((await fetch(`${base}/_/sandbox/${'0'.repeat(32)}.html`)).status, 404, 'one not kept')
})

test('a page, a missing one and the overview are sent with a policy: scripts only from the server, its theme script by hash', async () => {
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'policed.md'), '# Policed\n\nText.\n')
  for (const at of ['/policed', '/nothing-here', '/']) {
    const res = await fetch(`${base}${at}`)
    const policy = res.headers.get('content-security-policy') ?? ''
    assert.match(policy, /^script-src 'self' 'sha256-[A-Za-z0-9+/]+=*'/, at)
    assert.match(policy, /object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'$/, at)
    const body = await res.text()
    // every inline script that runs is one the policy names
    for (const m of body.matchAll(/<script>([\s\S]*?)<\/script>/g))
      assert.ok(policy.includes(crypto.createHash('sha256').update(m[1]!).digest('base64')), `${at}: ${m[1]!.slice(0, 40)}`)
  }
})
