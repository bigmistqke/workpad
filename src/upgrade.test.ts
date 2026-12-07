// A plugin's route that answers with a WebSocket (upgradeWebSocket): through upgradeRoute on a plain
// HTTP server, then through a project's server, with its token and origin checks.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { serveRoute, type Handler } from './routes.ts'
import { upgradeRoute, upgradeWebSocket } from './upgrade.ts'
import { project as projectAt } from './config.ts'
import { createServer } from './server.ts'

/** A server whose one route answers both requests and upgrades. */
async function serving(handler: (req: Request) => Response | Promise<Response>) {
  const server = http.createServer(
    (req, res) => void serveRoute('t', handler as Handler, req, res, `http://${req.headers.host}`),
  )
  const conns = new Set<import('node:stream').Duplex>()
  server.on('upgrade', (req, conn, head) => {
    conns.add(conn)
    void upgradeRoute('t', handler as Handler, req, conn, head, `http://${req.headers.host}`)
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    at,
    ws: at.replace(/^http/, 'ws'),
    close: () => {
      server.closeAllConnections()
      for (const conn of conns) conn.destroy()
      return new Promise(r => server.close(r))
    },
  }
}

/** A WebSocket's messages, and promises of its open (or failure) and close. */
function client(url: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(url, { headers } as unknown as string[])
  const got: string[] = []
  ws.onmessage = e => got.push(String(e.data))
  const opened = new Promise<boolean>(r => {
    ws.onopen = () => r(true)
    ws.onerror = () => r(false)
  })
  const closed = new Promise<{ code: number; reason: string }>(
    r => (ws.onclose = e => r({ code: e.code, reason: e.reason })),
  )
  const received = async (n: number) => {
    const end = Date.now() + 3000
    while (got.length < n && Date.now() < end) await new Promise(r => setTimeout(r, 10))
    return got
  }
  return { ws, got, opened, closed, received }
}

/** Ask for an upgrade by hand, to see an answer that turns it down: its status and body, or 101. */
function handshake(url: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const req = http.request(url, {
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
        ...headers,
      },
    })
    req.on('upgrade', (res, socket) => {
      socket.destroy()
      resolve({ status: res.statusCode!, body: '', headers: res.headers })
    })
    req.on('response', res => {
      let body = ''
      res.on('data', c => (body += c))
      res.on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('upgradeWebSocket: echo both ways, the Request has the sub-path and query, and close is heard', async t => {
  let closedWith: [number, string] | null = null
  let url = ''
  const s = await serving(req => {
    url = req.url
    const { socket, response } = upgradeWebSocket(req)
    socket.onopen = () => socket.send(`hi ${socket.readyState}`)
    socket.onmessage = e => socket.send(`echo ${e.data}`)
    socket.onclose = e => (closedWith = [e.code, e.reason])
    return response
  })
  t.after(s.close)
  const c = client(`${s.ws}/api/t/sub?n=5`)
  assert.equal(await c.opened, true)
  c.ws.send('one')
  c.ws.send('two')
  assert.deepEqual(await c.received(3), ['hi 1', 'echo one', 'echo two'])
  assert.equal(new URL(url).pathname, '/api/t/sub')
  assert.equal(new URL(url).searchParams.get('n'), '5')
  c.ws.close(4000, 'done')
  await c.closed
  const end = Date.now() + 3000
  while (!closedWith && Date.now() < end) await new Promise(r => setTimeout(r, 10))
  assert.deepEqual(closedWith, [4000, 'done'])
})

test('upgradeWebSocket: what is sent before it opens arrives first; addEventListener works too; an async route', async t => {
  const order: string[] = []
  const s = await serving(async req => {
    await new Promise(r => setTimeout(r, 20))
    const { socket, response } = upgradeWebSocket(req)
    assert.equal(socket.readyState, 0)
    socket.send('early')
    socket.addEventListener('open', () => (order.push('open'), socket.send('opened')))
    socket.addEventListener('message', e => socket.send(`heard ${(e as MessageEvent).data}`))
    // a listener that throws is logged, and the rest goes on
    socket.addEventListener('message', () => {
      throw new Error('a listener that throws')
    })
    return response
  })
  t.after(s.close)
  const c = client(`${s.ws}/api/t`)
  assert.equal(await c.opened, true)
  c.ws.send('x')
  assert.deepEqual(await c.received(3), ['early', 'opened', 'heard x'])
  assert.deepEqual(order, ['open'])
  c.ws.close()
})

test('upgradeWebSocket: a socket closed before it opens closes with its code', async t => {
  const s = await serving(req => {
    const { socket, response } = upgradeWebSocket(req)
    socket.close(4001, 'not now')
    return response
  })
  t.after(s.close)
  const c = client(`${s.ws}/api/t`)
  assert.deepEqual(await c.closed, { code: 4001, reason: 'not now' })
})

test('a route that answers an upgrade with another Response turns it down with that answer; one that throws, 500', async t => {
  let failed = ''
  const s = await serving(req => {
    const kind = new URL(req.url).searchParams.get('kind')
    if (kind === 'throw') throw new Error('no socket for you')
    if (kind === 'nothing') return undefined as unknown as Response
    if (kind === 'other') {
      // asked to upgrade, then answers otherwise: the socket hears it never opens
      const { socket } = upgradeWebSocket(req)
      socket.onerror = () => (failed += 'error ')
      socket.onclose = e => (failed += `close ${e.code}`)
    }
    return new Response('not today', { status: 429, headers: { 'x-why': 'busy' } })
  })
  t.after(s.close)
  const plain = await handshake(`${s.at}/api/t`)
  assert.equal(plain.status, 429)
  assert.equal(plain.body, 'not today')
  assert.equal(plain.headers['x-why'], 'busy')
  assert.equal(plain.headers.connection, 'close')
  assert.equal((await handshake(`${s.at}/api/t?kind=other`)).status, 429)
  assert.equal(failed, 'error close 1006')
  const thrown = await handshake(`${s.at}/api/t?kind=throw`)
  assert.equal(thrown.status, 500)
  assert.match(JSON.parse(thrown.body).error, /route t: no socket for you/)
  assert.match(JSON.parse((await handshake(`${s.at}/api/t?kind=nothing`)).body).error, /not a Response/)
  // and the browser's WebSocket sees a refusal
  assert.equal(await client(`${s.ws}/api/t`).opened, false)
})

test("a route that returns another request's upgrade answers 500", async t => {
  let first: Response | null = null
  const s = await serving(req => {
    const { response } = upgradeWebSocket(req)
    if (!first) {
      first = response
      return new Promise<Response>(() => {})
    }
    return first
  })
  t.after(s.close)
  void handshake(`${s.at}/api/t`).catch(() => {})
  await new Promise(r => setTimeout(r, 50))
  const second = await handshake(`${s.at}/api/t`)
  assert.equal(second.status, 500)
  assert.match(JSON.parse(second.body).error, /another request's upgradeWebSocket/)
})

test('upgradeWebSocket outside an upgrade throws, as in Deno: a plain request answers 500 with why', async t => {
  assert.throws(() => upgradeWebSocket(new Request('http://localhost/api/t')), /isn't a WebSocket upgrade/)
  const s = await serving(req => upgradeWebSocket(req).response)
  t.after(s.close)
  const res = await fetch(`${s.at}/api/t`)
  assert.equal(res.status, 500)
  assert.match((await res.json()).error, /isn't a WebSocket upgrade; open the route with new WebSocket/)
})

// Through a project's server: a plugin written inline in its config imports upgradeWebSocket from the
// package, and the server checks the origin, and the token unless the route says auth: false, before
// the route runs.

const CONFIG = `import { definePlugin, route, upgradeWebSocket } from '@bigmistqke/workpad'
const echo = (req) => {
  const { socket, response } = upgradeWebSocket(req)
  socket.onmessage = e => socket.send('echo ' + e.data)
  return response
}
export default {
  plugins: [
    definePlugin({
      name: 'echo',
      setup: () => ({ routes: { 'GET /': echo, 'GET /open': route({ auth: false }, echo) } }),
    }),
  ],
}
`

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-upgrade-'))
fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
fs.writeFileSync(path.join(dir, '.workpad', 'config.ts'), CONFIG)
fs.writeFileSync(path.join(dir, '.workpad', 'token'), 'secret\n')
const server = createServer(projectAt(dir)!)
const http_ = http.createServer((req, res) => void server.handle(req, res))
http_.on('upgrade', (req, conn, head) => server.upgrade(req, conn, head))
await new Promise<void>(r => http_.listen(0, '127.0.0.1', r))
const base = `ws://127.0.0.1:${(http_.address() as AddressInfo).port}`
after(() => {
  server.close()
  http_.closeAllConnections()
  http_.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test("a plugin's route: a WebSocket with the token, refused without it or from another site", async () => {
  const c = client(`${base}/api/echo`, { 'x-workpad-token': 'secret' })
  assert.equal(await c.opened, true)
  c.ws.send('hello')
  assert.deepEqual(await c.received(1), ['echo hello'])
  c.ws.close()

  const http = base.replace(/^ws/, 'http')
  assert.equal((await handshake(`${http}/api/echo`)).status, 403, 'no token')
  assert.equal(
    (await handshake(`${http}/api/echo`, { 'x-workpad-token': 'secret', origin: 'https://example.com' })).status,
    403,
    'another site',
  )
  assert.equal((await handshake(`${http}/api/echo/none`, { 'x-workpad-token': 'secret' })).status, 404)
  assert.equal(await client(`${base}/api/echo`).opened, false)
})

test("a plugin's route with auth: false: a WebSocket without the token, but never from another site", async () => {
  const c = client(`${base}/api/echo/open`)
  assert.equal(await c.opened, true)
  c.ws.send('hi')
  assert.deepEqual(await c.received(1), ['echo hi'])
  c.ws.close()
  const http = base.replace(/^ws/, 'http')
  assert.equal((await handshake(`${http}/api/echo/open`, { origin: 'https://example.com' })).status, 403)
})

test("a plugin route's sockets close when its server stops", async () => {
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-upgrade-'))
  fs.mkdirSync(path.join(dir2, '.workpad', 'pages'), { recursive: true })
  fs.writeFileSync(path.join(dir2, '.workpad', 'config.ts'), CONFIG)
  fs.writeFileSync(path.join(dir2, '.workpad', 'token'), 'secret\n')
  const s = createServer(projectAt(dir2)!)
  const h = http.createServer((req, res) => void s.handle(req, res))
  h.on('upgrade', (req, conn, head) => s.upgrade(req, conn, head))
  await new Promise<void>(r => h.listen(0, '127.0.0.1', r))
  try {
    const c = client(`ws://127.0.0.1:${(h.address() as AddressInfo).port}/api/echo`, {
      'x-workpad-token': 'secret',
    })
    assert.equal(await c.opened, true)
    s.close()
    assert.equal((await c.closed).code, 1001)
  } finally {
    h.closeAllConnections()
    h.close()
    fs.rmSync(dir2, { recursive: true, force: true })
  }
})
