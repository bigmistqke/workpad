import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { configRoutes, routeOf, serveRoute, sse, type NamedRoute } from './routes.ts'
import { reach } from './reach.ts'
import { bodyOf, fetchTarget, parseFetchArgs, printResponse, sseEvents } from './fetch.ts'

test('configRoutes: each a function, named with letters, digits, - and _; its description from the function', () => {
  const commits = Object.assign(() => Response.json([]), { description: 'the last commits' })
  const [r] = configRoutes({ commits }, 'config.ts')
  assert.equal(r!.name, 'commits')
  assert.equal(r!.description, 'the last commits')
  assert.deepEqual(configRoutes(undefined, 'config.ts'), [])
  assert.throws(() => configRoutes({ 'a b': () => new Response() }, 'config.ts'), /route "a b" in config.ts: name it/)
  assert.throws(() => configRoutes({ x: 'nope' as any }, 'config.ts'), /a route is a function/)
  assert.throws(() => configRoutes([] as any, 'config.ts'), /an object of functions/)
})

test('routeOf: the route a path names, and what follows its name', () => {
  assert.deepEqual(routeOf('/api/routes/commits'), { name: 'commits', rest: '' })
  assert.deepEqual(routeOf('/api/routes/build/log/3'), { name: 'build', rest: '/log/3' })
  assert.equal(routeOf('/api/routes/'), null)
  assert.equal(routeOf('/api/forms'), null)
})

test('reach: a relative URL is a route, @workpad/… the API, anything else refused', () => {
  assert.deepEqual(reach('commits?n=5'), { kind: 'route', name: 'commits', path: '/api/routes/commits?n=5' })
  assert.deepEqual(reach('./build/log'), { kind: 'route', name: 'build', path: '/api/routes/build/log' })
  assert.deepEqual(reach('@workpad/forms?state=open'), {
    kind: 'workpad',
    call: 'forms',
    path: '/api/forms?state=open',
  })
  assert.deepEqual(reach('@workpad/forms/hold'), { kind: 'workpad', call: 'forms/hold', path: '/api/forms/hold' })
  for (const url of [
    'https://example.com/x',
    '//example.com',
    '/api/health',
    '../x',
    'data:text/plain,x',
    'javascript:x',
    '',
    '@workpad/',
    '@workpad/../x',
  ])
    assert.equal(reach(url).kind, 'refused', url)
})

test("parseFetchArgs: curl's flags; a body makes a POST; headers repeat", () => {
  assert.deepEqual(parseFetchArgs(['commits?n=5']), {
    url: 'commits?n=5',
    method: 'GET',
    headers: [],
    data: null,
    help: false,
  })
  const post = parseFetchArgs(['review', '-d', '@-', '-H', 'content-type: text/plain', '-H', 'x-a:b'])
  assert.equal(post.method, 'POST')
  assert.equal(post.data, '@-')
  assert.deepEqual(post.headers, [
    ['content-type', 'text/plain'],
    ['x-a', 'b'],
  ])
  assert.equal(parseFetchArgs(['x', '-XPUT', '-d', 'a=1', '-d', 'b=2']).method, 'PUT')
  assert.equal(parseFetchArgs(['x', '-d', 'a=1', '-d', 'b=2']).data, 'a=1&b=2')
  assert.equal(parseFetchArgs(['x', '--request', 'delete']).method, 'DELETE')
  assert.throws(() => parseFetchArgs(['x', '-H', 'nocolon']), /'name: value'/)
  assert.throws(() => parseFetchArgs(['x', '--nope']), /unknown option --nope/)
  assert.throws(() => parseFetchArgs([]), /usage: workpad fetch/)
  assert.throws(() => parseFetchArgs(['a', 'b']), /one URL at a time/)
  assert.throws(() => parseFetchArgs(['x', '-d']), /-d needs a value/)
  assert.equal(new TextDecoder().decode(bodyOf('@-', () => Buffer.from('from stdin')) as Uint8Array), 'from stdin')
  assert.equal(
    bodyOf('plain', () => Buffer.from('')),
    'plain',
  )
  assert.equal(fetchTarget('commits?n=5', 'http://x:1/p'), 'http://x:1/p/api/routes/commits?n=5')
  assert.equal(fetchTarget('@workpad/forms', 'http://x:1'), 'http://x:1/api/forms')
  assert.throws(() => fetchTarget('https://example.com', 'http://x:1'), /refused/)
})

/** What is written to a stream, kept. */
const sink = () => {
  let text = ''
  return {
    write: (c: string | Uint8Array) => (text += typeof c === 'string' ? c : new TextDecoder().decode(c)),
    text: () => text,
  }
}

test('printResponse: the body; server-sent events one data per line; not 2xx to standard error, exit 1', async () => {
  const out = sink()
  const err = sink()
  assert.equal(await printResponse(Response.json({ a: 1 }), out, err), 0)
  assert.equal(out.text(), '{"a":1}')
  const events = sink()
  const stream = sse(async send => {
    send({ n: 1 })
    send('two')
  })
  assert.equal(await printResponse(stream, events, err), 0)
  assert.equal(events.text(), '{"n":1}\n"two"\n')
  assert.equal(await printResponse(new Response('no route x', { status: 404, statusText: 'Not Found' }), out, err), 1)
  assert.equal(err.text(), '404 Not Found: no route x\n')
  const failing = sink()
  const bad = sse(async send => {
    send(1)
    throw new Error('the build log is gone')
  })
  assert.equal(await printResponse(bad, out, failing), 1)
  assert.equal(failing.text(), 'the build log is gone\n')
})

test('sse: events as they are sent; its signal aborts when the reader cancels', async () => {
  let aborted = false
  let tick: () => void = () => {}
  const res = sse(async (send, signal) => {
    signal.addEventListener('abort', () => (aborted = true))
    for (let i = 0; !signal.aborted; i++) {
      send({ i })
      await new Promise<void>(r => (tick = r))
    }
  })
  assert.match(res.headers.get('content-type')!, /^text\/event-stream/)
  const seen: string[] = []
  for await (const e of sseEvents(res.body!)) {
    seen.push(e.data)
    if (seen.length === 3) break
    tick()
  }
  tick()
  assert.deepEqual(seen, ['{"i":0}', '{"i":1}', '{"i":2}'])
  await new Promise(r => setTimeout(r, 10))
  assert.equal(aborted, true, 'cancelled: the route hears it')
})

/** A server of one route, at an address of its own. */
async function serving(handler: NamedRoute['handler']) {
  const route: NamedRoute = { name: 't', description: '', handler }
  const server = http.createServer((req, res) => void serveRoute(route, req, res, `http://${req.headers.host}`))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { at, close: () => new Promise(r => server.close(r)) }
}

test('serveRoute: the Request has the URL, query and body; the Response its status, headers and body', async t => {
  const s = await serving(async req => {
    const url = new URL(req.url)
    return Response.json(
      {
        path: url.pathname,
        n: url.searchParams.get('n'),
        method: req.method,
        body: req.method === 'POST' ? await req.text() : null,
      },
      { status: 201, headers: { 'x-route': 'yes' } },
    )
  })
  t.after(s.close)
  const get = await fetch(`${s.at}/api/routes/t/sub?n=5`)
  assert.equal(get.status, 201)
  assert.equal(get.headers.get('x-route'), 'yes')
  assert.equal(get.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await get.json(), { path: '/api/routes/t/sub', n: '5', method: 'GET', body: null })
  const post = await fetch(`${s.at}/api/routes/t`, { method: 'POST', body: 'diff --git' })
  assert.equal((await post.json()).body, 'diff --git')
})

test('serveRoute: a route that throws or returns no Response answers 500 with why', async t => {
  const throws = await serving(() => {
    throw new Error('git: not a repository')
  })
  t.after(throws.close)
  const res = await fetch(throws.at)
  assert.equal(res.status, 500)
  assert.match((await res.json()).error, /route t: git: not a repository/)
  const nothing = await serving((() => ({ a: 1 })) as any)
  t.after(nothing.close)
  assert.match((await (await fetch(nothing.at)).json()).error, /not a Response/)
})

test('serveRoute: a stream goes out as it comes, and the route hears the client go', async t => {
  let gone: () => void
  const left = new Promise<void>(r => (gone = r))
  let next: () => void = () => {}
  const s = await serving(() =>
    sse(async (send, signal) => {
      signal.addEventListener('abort', () => gone())
      for (let i = 0; !signal.aborted; i++) {
        send(i)
        await new Promise<void>(r => (next = r))
      }
    }),
  )
  t.after(s.close)
  const stop = new AbortController()
  const res = await fetch(s.at, { signal: stop.signal })
  const seen: string[] = []
  // each event arrives before the next is sent: nothing waits for the end
  for await (const e of sseEvents(res.body!)) {
    seen.push(e.data)
    if (seen.length === 3) break
    next()
  }
  assert.deepEqual(seen, ['0', '1', '2'])
  stop.abort()
  await left
})
