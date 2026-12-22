// A server's own health in its log (watchdog.ts), and a stuck server told from one that isn't running
// (running.ts): it accepts connections but doesn't answer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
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

test('a certificate Node rejects is named, with the fix, not taken for a stuck server', { timeout: 20000 }, async t => {
  // a private CA and a certificate it signed, served with the CA in its chain, as workpad.local's
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-ca-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const at = (name: string) => path.join(dir, name)
  const steps = [
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=Test CA', '-keyout', at('ca.key'), '-out', at('ca.pem')],
    ['req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-keyout', at('key.pem'), '-out', at('leaf.csr')],
    ['x509', '-req', '-in', at('leaf.csr'), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-CAcreateserial', '-days', '1', '-out', at('leaf.pem')],
  ]
  for (const args of steps) if (spawnSync('openssl', args).status !== 0) return t.skip('no openssl to make a certificate with')
  const server = https.createServer(
    { key: fs.readFileSync(at('key.pem')), cert: fs.readFileSync(at('leaf.pem')) + fs.readFileSync(at('ca.pem'), 'utf8') },
    (_req, res) => res.end('{}'),
  )
  const port = await listening(server)
  t.after(() => server.close())
  await assert.rejects(stuckAt(`https://127.0.0.1:${port}`), (err: Error) => {
    assert.match(err.message, /certificate/)
    assert.match(err.message, /SELF_SIGNED_CERT_IN_CHAIN/)
    assert.match(err.message, /NODE_EXTRA_CA_CERTS/)
    assert.match(err.message, /NODE_OPTIONS=--use-system-ca/)
    assert.doesNotMatch(err.message, /stuck/)
    return true
  })
})
