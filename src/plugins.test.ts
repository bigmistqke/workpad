// Plugins' routes: how a key mounts, which route a path and method go to, the token checked before a
// route runs, and `json`, which checks a route's fields and answers JSON.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { dispatch, findRoute, mountRoutes, type MountedRoute } from './plugins.ts'
import { failure, json, route, sse } from './routes.ts'
import type { PluginRoute, RouteContext } from './define.ts'
import { handOutWarnings } from './loader.ts'
import commentsPlugin from '../plugins/comments/index.ts'
import chatPlugin from '../plugins/chat/index.ts'

const ok = (what: string): PluginRoute => () => Response.json({ what })

test('mountRoutes: under /api/<plugin>; "GET /" is the plugin itself, "/*" all below; malformed keys refused', () => {
  const table = mountRoutes('feed', { 'GET /': ok('root'), 'POST /a/': ok('a'), 'GET /files/*': ok('files'), '* /any': ok('any') })
  assert.deepEqual(
    table.map(r => [r.method, r.path, r.prefix]),
    [
      ['GET', '/api/feed', false],
      ['POST', '/api/feed/a', false],
      ['GET', '/api/feed/files', true],
      ['*', '/api/feed/any', false],
    ],
  )
  assert.throws(() => mountRoutes('feed', { 'GET a': ok('x') }), /route "GET a" must look like "GET \/path"/)
  assert.throws(() => mountRoutes('feed', { 'GET /a': { run() {} } as any }), /is a function, \(req, ctx\) => Response/)
  assert.throws(() => mountRoutes('feed', { 'GET /a': ok('1'), 'GET /a/': ok('2') }), /declared twice/)
})

test('findRoute: an exact path before a /* one, the longer before the shorter; 405 says which methods', () => {
  const table = mountRoutes('feed', {
    'GET /*': ok('all'),
    'GET /files/*': ok('files'),
    'GET /files/top': ok('top'),
    'POST /files/top': ok('post top'),
    '* /any': ok('any'),
  })
  const at = (p: string, method = 'GET') => {
    const found = findRoute(table, p, method)
    return found && ('hit' in found ? found.hit.key : found.allow)
  }
  assert.equal(at('/api/feed'), 'GET /*')
  assert.equal(at('/api/feed/x/y'), 'GET /*')
  assert.equal(at('/api/feed/files'), 'GET /files/*')
  assert.equal(at('/api/feed/files/a/b'), 'GET /files/*')
  assert.equal(at('/api/feed/files/top'), 'GET /files/top')
  assert.equal(at('/api/feed/files/top/'), 'GET /files/top', 'a trailing slash is the same path')
  assert.equal(at('/api/feed/files/top', 'POST'), 'POST /files/top')
  assert.equal(at('/api/feed/any', 'DELETE'), '* /any')
  assert.deepEqual(at('/api/feed/files/a', 'PUT'), ['GET'])
  assert.equal(at('/api/feeds'), null, 'another plugin')
  assert.equal(at('/api/other'), null)
  const exact = mountRoutes('chat', { 'POST /prune': ok('prune') })
  assert.equal(findRoute(exact, '/api/chat/prune/more', 'POST'), null, 'no /*: nothing below it')
})

/** A server whose plugin `t` has these routes, dispatched as the project's server does; the token is `secret`. */
async function serving(routes: Record<string, PluginRoute>) {
  const table: MountedRoute[] = mountRoutes('t', routes)
  const context = { authorized: false } as RouteContext
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const authorized = (r: http.IncomingMessage) => r.headers['x-workpad-token'] === 'secret'
    const handled = await dispatch(table, req, res, url, authorized, () => ({ ...context, authorized: authorized(req) }))
    if (!handled) {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { at, close: () => new Promise(r => server.close(r)) }
}

test('a plugin route: Request in, Response out, with the token unless it says auth: false', async t => {
  const s = await serving({
    'GET /who/*': (req, ctx) => Response.json({ path: new URL(req.url).pathname, authorized: ctx.authorized }),
    'GET /open': route({ auth: false, description: 'for any page' }, (_req, ctx) => Response.json({ authorized: ctx.authorized })),
    'GET /ticks': () =>
      sse(async send => {
        for (let i = 1; i <= 2; i++) send({ tick: i })
      }),
  })
  t.after(s.close)
  const token = { 'x-workpad-token': 'secret' }
  const refused = await fetch(`${s.at}/api/t/who/a`)
  assert.equal(refused.status, 403)
  assert.match((await refused.json()).error, /needs the project's token/)
  assert.deepEqual(await (await fetch(`${s.at}/api/t/who/a/b?x=1`, { headers: token })).json(), {
    path: '/api/t/who/a/b',
    authorized: true,
  })
  assert.deepEqual(await (await fetch(`${s.at}/api/t/open`)).json(), { authorized: false })
  assert.deepEqual(await (await fetch(`${s.at}/api/t/open`, { headers: token })).json(), { authorized: true })
  const wrong = await fetch(`${s.at}/api/t/open`, { method: 'POST' })
  assert.equal(wrong.status, 405)
  assert.equal(wrong.headers.get('allow'), 'GET')
  const ticks = await fetch(`${s.at}/api/t/ticks`, { headers: token })
  assert.equal(ticks.headers.get('content-type'), 'text/event-stream; charset=utf-8')
  assert.match(await ticks.text(), /data: \{"tick":1\}\n\ndata: \{"tick":2\}/)
})

test('json: the fields checked before it runs, its value answered as JSON, a thrown status kept', async t => {
  const s = await serving({
    'POST /add': json({ auth: false, body: { a: 'number', b: 'number?' } }, ({ body }) => ({
      sum: (body.a as number) + ((body.b as number) ?? 0),
    })),
    'GET /find': json({ auth: false, query: { n: 'number', all: 'boolean?' } }, ({ query }) => {
      if (query.n === 0) throw failure('none is 0', 404)
      return { n: query.n, all: query.all ?? false }
    }),
    'POST /nothing': json({ auth: false }, () => undefined),
    'POST /raw': json({ auth: false, raw: true }, async ({ req }) => ({ text: await req.text() })),
    'GET /picture': json({ auth: false }, () => new Response('bytes', { headers: { 'content-type': 'image/png' } })),
    'POST /locked': json({ body: { a: 'string' } }, () => ({ ran: true })),
  })
  t.after(s.close)
  const post = (p: string, body: string, headers: Record<string, string> = {}) =>
    fetch(`${s.at}/api/t${p}`, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } })
  assert.deepEqual(await (await post('/add', '{"a":2,"b":3}')).json(), { sum: 5 })
  // open without the token: a body not declared JSON is refused (another site's form could send it)
  assert.equal((await post('/add', '{"a":2}', { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post('/raw', 'x', { 'content-type': 'text/plain' })).status, 200, 'a raw route checks its own')
  const missing = await post('/add', '{}')
  assert.equal(missing.status, 400)
  assert.deepEqual(await missing.json(), { error: 'body: a is missing' })
  assert.deepEqual(await (await post('/add', '{"a":1,"c":1}')).json(), { error: 'body: unknown field c' })
  assert.deepEqual(await (await post('/add', 'not json')).json(), { error: 'the body is not JSON' })
  assert.deepEqual(await (await fetch(`${s.at}/api/t/find?n=4&all`)).json(), { n: 4, all: true })
  const none = await fetch(`${s.at}/api/t/find?n=0`)
  assert.equal(none.status, 404)
  assert.deepEqual(await none.json(), { error: 'none is 0' })
  assert.equal((await fetch(`${s.at}/api/t/find`)).status, 400)
  assert.deepEqual(await (await post('/nothing', '')).json(), { ok: true })
  assert.deepEqual(await (await post('/raw', 'diff --stat')).json(), { text: 'diff --stat' })
  const picture = await fetch(`${s.at}/api/t/picture`)
  assert.equal(picture.headers.get('content-type'), 'image/png')
  assert.equal(await picture.text(), 'bytes')
  // the token is checked before json reads anything
  const locked = await post('/locked', '{}')
  assert.equal(locked.status, 403)
  assert.deepEqual(await (await post('/locked', '{"a":"x"}', { 'x-workpad-token': 'secret' })).json(), { ran: true })
  assert.throws(() => json({ body: { a: 'date' as any } }, () => null), /unknown type "date"/)
})

test("handOutWarnings: a handed-out event that carries the reader's words but names no chat to reply in", () => {
  const warned = handOutWarnings({
    name: 'wave',
    events: {
      // the reader's note, for an agent and for the reader: no chat to answer in
      'wave:note': { handOut: true, forReader: true },
      'wave:said': { handOut: true, requires: ['text'] },
      'wave:thread': { handOut: true, requires: ['text'], replyIn: e => `note-${e.id}` },
      // a nudge or a choice is an answer: `workpad handled` takes it
      'wave:nudge': { handOut: true },
      'wave:quiet': { requires: ['text'] },
    },
  })
  assert.equal(warned.length, 2)
  assert.match(warned[0]!, /^plugin wave: event `wave:note` is handed to agents .* give it `replyIn`$/)
  assert.match(warned[1]!, /`wave:said`/)
  assert.deepEqual([chatPlugin(), commentsPlugin()].flatMap(handOutWarnings), [], 'the built-in ones say where')
})
