// A plugin's routes (`'GET /path': (req, ctx) => Response`), from a plugin written inline in the
// config: mounted at /api/<plugin>/… with the project's token, a sub-path and query in the Request's
// URL, a body streamed as it comes; reached from the command line with `workpad fetch
// <plugin>/<path>`, which takes curl's flags, and listed in `workpad docs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

const CONFIG = `import { defineConfig, definePlugin, route, sse } from '@bigmistqke/workpad'
export default defineConfig({
  plugins: [definePlugin({ name: 'mine', setup: () => ({ routes: {
    // /echo and all below it, any method
    '* /echo/*': route(
      { description: 'what it was asked, as JSON' },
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
    ),
    'GET /ticks': req =>
      sse(async (send, signal) => {
        const n = Number(new URL(req.url).searchParams.get('n') ?? 3)
        for (let i = 1; i <= n && !signal.aborted; i++) {
          send({ tick: i })
          await new Promise(r => setTimeout(r, 150))
        }
      }),
    'GET /teapot': () => new Response('short and stout', { status: 418 }),
  } }) })],
})
`

test(
  "a plugin's routes: workpad fetch with -X, -d (text, @file, @-), -H; sub-path and query; SSE one line per event; non-2xx exits 1",
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG, files: { 'body.txt': 'from a file' } })
    t.after(() => proj.close())

    const get = JSON.parse(proj.cli('fetch', 'mine/echo/sub/path?n=5&who=me'))
    assert.deepEqual(get, {
      method: 'GET',
      path: '/api/mine/echo/sub/path',
      query: { n: '5', who: 'me' },
      type: null,
      extra: null,
      body: null,
    })

    const post = JSON.parse(
      proj.cli('fetch', 'mine/echo', '-d', 'plain text', '-H', 'x-extra: one', '-H', 'content-type: text/plain'),
    )
    assert.equal(post.method, 'POST', 'a body makes a POST')
    assert.equal(post.body, 'plain text')
    assert.equal(post.type, 'text/plain')
    assert.equal(post.extra, 'one')
    assert.equal(JSON.parse(proj.cli('fetch', 'mine/echo', '-X', 'PUT', '-d', '@body.txt')).body, 'from a file')
    const stdin = proj.run(['fetch', 'mine/echo', '-d', '@-'], { input: 'diff --git a b\n' })
    assert.equal(stdin.status, 0)
    assert.equal(JSON.parse(stdin.stdout).body, 'diff --git a b\n')

    // a stream: one line per event, each as it comes
    assert.equal(proj.cli('fetch', 'mine/ticks?n=3'), '{"tick":1}\n{"tick":2}\n{"tick":3}\n')
    const child = proj.spawn('fetch', 'mine/ticks?n=40')
    await until(
      'the first events before the stream ends',
      () => (child.output().split('\n').length > 2 ? child.output() : null),
      15000,
    )
    assert.equal(child.exitCode, null, 'still streaming')
    child.kill()

    // not 2xx: the body on standard error, exit 1; an unknown route 404
    const teapot = proj.run(['fetch', 'mine/teapot'])
    assert.equal(teapot.status, 1)
    assert.equal(teapot.stdout, '')
    assert.match(teapot.stderr, /418.*short and stout/)
    const missing = proj.run(['fetch', 'mine/nowhere'])
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /404.*plugin mine has no route GET \/api\/mine\/nowhere/)
    // workpad's own API too; anything else refused
    assert.deepEqual(JSON.parse(proj.cli('fetch', '@workpad/forms')), [])
    const away = proj.run(['fetch', 'https://example.com/'])
    assert.equal(away.status, 1)
    assert.match(away.stderr, /refused: only a plugin's routes/)

    // the docs list the routes, with their description
    assert.match(proj.cli('docs', 'mine'), /- `\* \/api\/mine\/echo\/\*` \(auth\): what it was asked, as JSON/)
    assert.match(proj.cli('fetch', '--help'), /^usage: workpad fetch <url>/)
  },
)

test("a plugin's routes: the token unless auth: false; a route that throws answers 500 with why", { timeout: 60000 }, async t => {
  const proj = await project({
    config: `import { definePlugin, route } from '@bigmistqke/workpad'
export default { plugins: [definePlugin({ name: 'mine', setup: () => ({ routes: {
  'GET /ok': () => Response.json({ ok: 1 }),
  'GET /open': route({ auth: false }, (req, ctx) => Response.json({ authorized: ctx.authorized })),
  'GET /broken': () => { throw new Error('git: not a repository') },
} }) })] }
`,
  })
  t.after(() => proj.close())
  const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
  const without = await fetch(proj.url('api/mine/ok'))
  assert.equal(without.status, 403)
  assert.match((await without.json()).error, /needs the project's token/)
  const withToken = await fetch(proj.url('api/mine/ok'), { headers: { 'x-workpad-token': token } })
  assert.deepEqual(await withToken.json(), { ok: 1 })
  assert.deepEqual(await (await fetch(proj.url('api/mine/open'))).json(), { authorized: false })
  const unknown = await fetch(proj.url('api/mine/nope'), { headers: { 'x-workpad-token': token } })
  assert.equal(unknown.status, 404)
  const broken = await fetch(proj.url('api/mine/broken'), { headers: { 'x-workpad-token': token } })
  assert.equal(broken.status, 500)
  assert.match((await broken.json()).error, /route mine GET \/broken: git: not a repository/)
})

test(
  'a plugin named workpad is refused, saying why; forms and health are accepted',
  { timeout: 60000 },
  async t => {
    const refused = await project({ config: `export default { plugins: [{ name: 'workpad' }] }\n` })
    t.after(() => refused.close())
    assert.match(
      refused.run(['help']).stderr,
      /plugin name "workpad" in .*config\.ts is taken by the core's API \(\/api\/workpad\)/,
    )
    const accepted = await project({
      config: `export default { plugins: [{ name: 'forms' }, { name: 'health' }] }\n`,
    })
    t.after(() => accepted.close())
    assert.doesNotMatch(accepted.run(['help']).stderr, /taken by the core/)
  },
)

test(
  "a plugin's route: a page opens its WebSocket (upgradeWebSocket) with the token's cookie, and talks both ways",
  { timeout: 60000 },
  async t => {
    const proj = await project({
      config: `import { definePlugin, upgradeWebSocket } from '@bigmistqke/workpad'
export default { plugins: [definePlugin({ name: 'mine', setup: () => ({ routes: { 'GET /feed'(req) {
  const { socket, response } = upgradeWebSocket(req)
  socket.send('before open')
  socket.onopen = () => socket.send('hi')
  socket.onmessage = e => socket.send('echo ' + e.data)
  return response
} } }) })] }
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
            const ws = new WebSocket('/api/mine/feed')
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
    const plain = await fetch(proj.url('api/mine/feed'), { headers: { 'x-workpad-token': token } })
    assert.equal(plain.status, 500)
    assert.match((await plain.json()).error, /isn't a WebSocket upgrade/)
  },
)
