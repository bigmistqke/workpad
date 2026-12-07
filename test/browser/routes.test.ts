// The config's routes (`routes: { name: req => Response }`): mounted at /api/routes/<name> with the
// project's token, a sub-path and query in the Request's URL, a body streamed as it comes; reached
// from the command line with `workpad fetch`, which takes curl's flags, and listed in `workpad help`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

const CONFIG = `import { defineConfig, sse } from '@bigmistqke/workpad'
export default defineConfig({
  routes: {
    echo: Object.assign(
      async req => {
        const url = new URL(req.url)
        return Response.json({
          method: req.method,
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          type: req.headers.get('content-type'),
          extra: req.headers.get('x-extra'),
          body: req.method === 'GET' ? null : await req.text(),
        })
      },
      { description: 'what it was asked, as JSON' },
    ),
    ticks: req =>
      sse(async (send, signal) => {
        const n = Number(new URL(req.url).searchParams.get('n') ?? 3)
        for (let i = 1; i <= n && !signal.aborted; i++) {
          send({ tick: i })
          await new Promise(r => setTimeout(r, 150))
        }
      }),
    teapot: () => new Response('short and stout', { status: 418 }),
  },
})
`

test(
  'routes: workpad fetch with -X, -d (text, @file, @-), -H; sub-path and query; SSE one line per event; non-2xx exits 1',
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG, files: { 'body.txt': 'from a file' } })
    t.after(() => proj.close())

    const get = JSON.parse(proj.cli('fetch', 'echo/sub/path?n=5&who=me'))
    assert.deepEqual(get, {
      method: 'GET',
      path: '/api/routes/echo/sub/path',
      query: { n: '5', who: 'me' },
      type: null,
      extra: null,
      body: null,
    })

    const post = JSON.parse(
      proj.cli('fetch', 'echo', '-d', 'plain text', '-H', 'x-extra: one', '-H', 'content-type: text/plain'),
    )
    assert.equal(post.method, 'POST', 'a body makes a POST')
    assert.equal(post.body, 'plain text')
    assert.equal(post.type, 'text/plain')
    assert.equal(post.extra, 'one')
    assert.equal(JSON.parse(proj.cli('fetch', 'echo', '-X', 'PUT', '-d', '@body.txt')).body, 'from a file')
    const stdin = proj.run(['fetch', 'echo', '-d', '@-'], { input: 'diff --git a b\n' })
    assert.equal(stdin.status, 0)
    assert.equal(JSON.parse(stdin.stdout).body, 'diff --git a b\n')

    // a stream: one line per event, each as it comes
    assert.equal(proj.cli('fetch', 'ticks?n=3'), '{"tick":1}\n{"tick":2}\n{"tick":3}\n')
    const child = proj.spawn('fetch', 'ticks?n=40')
    await until(
      'the first events before the stream ends',
      () => (child.output().split('\n').length > 2 ? child.output() : null),
      15000,
    )
    assert.equal(child.exitCode, null, 'still streaming')
    child.kill()

    // not 2xx: the body on standard error, exit 1; an unknown route 404
    const teapot = proj.run(['fetch', 'teapot'])
    assert.equal(teapot.status, 1)
    assert.equal(teapot.stdout, '')
    assert.match(teapot.stderr, /418.*short and stout/)
    const missing = proj.run(['fetch', 'nowhere'])
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /404.*the config has no route nowhere/)
    // workpad's own API too; anything else refused
    assert.deepEqual(JSON.parse(proj.cli('fetch', '@workpad/forms')), [])
    const away = proj.run(['fetch', 'https://example.com/'])
    assert.equal(away.status, 1)
    assert.match(away.stderr, /refused: only the config's routes/)

    // the help lists the routes, with their description
    assert.match(
      proj.cli('help'),
      /the routes of this project's config \(workpad fetch '<route>…'\):\n\n {2}echo\n {6}what it was asked, as JSON\n {2}ticks\n {2}teapot/,
    )
    assert.match(proj.cli('fetch', '--help'), /^usage: workpad fetch <url>/)
  },
)

test("routes: only with the project's token; a route that throws answers 500 with why", { timeout: 60000 }, async t => {
  const proj = await project({
    config: `export default { routes: { ok: () => Response.json({ ok: 1 }), broken: () => { throw new Error('git: not a repository') } } }\n`,
  })
  t.after(() => proj.close())
  const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
  const without = await fetch(proj.url('api/routes/ok'))
  assert.equal(without.status, 403)
  assert.match((await without.json()).error, /needs the project's token/)
  const withToken = await fetch(proj.url('api/routes/ok'), { headers: { 'x-workpad-token': token } })
  assert.deepEqual(await withToken.json(), { ok: 1 })
  const unknown = await fetch(proj.url('api/routes/nope'), { headers: { 'x-workpad-token': token } })
  assert.equal(unknown.status, 404)
  const broken = await fetch(proj.url('api/routes/broken'), { headers: { 'x-workpad-token': token } })
  assert.equal(broken.status, 500)
  assert.match((await broken.json()).error, /route broken: git: not a repository/)
})

test(
  "a config's routes: a name that isn't letters, digits, - and _ is refused, saying why",
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: `export default { routes: { 'a b': () => new Response('x') } }\n` })
    t.after(() => proj.close())
    assert.match(proj.run(['help']).stderr, /route "a b" in .*config\.ts: name it with letters, digits, - and _/)
  },
)

test(
  "routes: a page opens a route's WebSocket (upgradeWebSocket) with the token's cookie, and talks both ways",
  { timeout: 60000 },
  async t => {
    const proj = await project({
      config: `import { upgradeWebSocket } from '@bigmistqke/workpad'
export default { routes: { feed(req) {
  const { socket, response } = upgradeWebSocket(req)
  socket.send('before open')
  socket.onopen = () => socket.send('hi')
  socket.onmessage = e => socket.send('echo ' + e.data)
  return response
} } }
`,
      pages: { q: '# Q\n' },
    })
    t.after(() => proj.close())
    const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
    const { browser: b, page } = await browser()
    t.after(() => b.close())
    const talk = () =>
      page.evaluate(
        () =>
          new Promise<string[]>(resolve => {
            const ws = new WebSocket('/api/routes/feed')
            const got: string[] = []
            ws.onmessage = e => {
              got.push(String(e.data))
              if (got.length === 2) ws.send('ping')
              if (got.length === 3) (ws.close(), resolve(got))
            }
            ws.onerror = () => resolve(['refused'])
          }),
      )
    // without the token's cookie, the upgrade is refused
    await page.goto(proj.url('q'))
    assert.deepEqual(await talk(), ['refused'])
    await page.goto(proj.url(`_/auth?token=${token}&to=/q`))
    assert.deepEqual(await talk(), ['before open', 'hi', 'echo ping'])
    // a plain request to it is the route's error: it answers WebSockets only
    const plain = await fetch(proj.url('api/routes/feed'), { headers: { 'x-workpad-token': token } })
    assert.equal(plain.status, 500)
    assert.match((await plain.json()).error, /isn't a WebSocket upgrade/)
  },
)
