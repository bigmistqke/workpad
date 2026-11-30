// A server's own health in its log (watchdog.ts), and a stuck server told from one that isn't running
// (running.ts): it accepts connections but doesn't answer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { watchServer, watchStalls } from './watchdog.ts'
import { stuckAt } from './running.ts'

const listening = (server: net.Server) =>
  new Promise<number>(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)))

test('a blocked event loop is logged, with how long', async () => {
  const lines: string[] = []
  const stop = watchStalls(m => lines.push(m), { tick: 50, stall: 200 })
  await new Promise(r => setTimeout(r, 120))
  const until = Date.now() + 400
  while (Date.now() < until) {
    /* blocked */
  }
  await new Promise(r => setTimeout(r, 120))
  stop()
  assert.equal(lines.length, 1, lines.join('\n'))
  assert.match(lines[0]!, /the event loop was blocked for \d+ms/)
})

test('a slow request is logged with its path; a stream and a quick one are not', async t => {
  const lines: string[] = []
  const server = http.createServer((req, res) => {
    if (req.url === '/stream') res.writeHead(200, { 'content-type': 'text/event-stream' })
    setTimeout(() => res.end('ok'), req.url === '/quick' ? 0 : 150)
  })
  watchServer(server, m => lines.push(m), { slow: 100 })
  const port = await listening(server)
  t.after(() => server.close())
  for (const p of ['/quick', '/slow?x=1', '/stream']) await (await fetch(`http://127.0.0.1:${port}${p}`)).text()
  assert.deepEqual(
    lines.map(l => l.replace(/\d+ms/, 'Nms')),
    ['slow request: GET /slow?x=1 took Nms'],
  )
})

test('stuck: accepts connections and never answers; not a closed port, nor a server that answers', async t => {
  // accepts, and holds every connection without a word
  const held: net.Socket[] = []
  const silent = net.createServer(socket => void held.push(socket))
  const silentPort = await listening(silent)
  const answering = http.createServer((_req, res) => res.end('{}'))
  const answeringPort = await listening(answering)
  const closed = net.createServer()
  const closedPort = await listening(closed)
  await new Promise(r => closed.close(r))
  t.after(() => {
    for (const s of held) s.destroy()
    silent.close()
    answering.close()
  })
  assert.equal(await stuckAt(`http://localhost:${silentPort}`), true)
  assert.equal(await stuckAt(`http://localhost:${answeringPort}`), false)
  assert.equal(await stuckAt(`http://localhost:${closedPort}`), false)
  // a server reached at a URL of its own (see serverUrl): asked at its host and port
  assert.equal(await stuckAt(`http://127.0.0.1:${silentPort}`), true)
  assert.equal(await stuckAt(`http://127.0.0.1:${answeringPort}`), false)
})
