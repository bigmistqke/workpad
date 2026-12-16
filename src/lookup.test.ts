// A server's name, looked up once per process (lookup.ts), and waited for before a server's health
// check (running.ts). dns.lookup is stood in for: names under .test go to 127.0.0.1, after a delay
// a test sets, and each lookup is counted.
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { lookupOf, serverName } from './lookup.ts'
import { sharedServer } from './running.ts'

let looked: string[] = []
let delay = 0
const real = dns.lookup
dns.lookup = ((host: string, options: dns.LookupOptions, callback: (...args: unknown[]) => void) => {
  if (!host.endsWith('.test')) return real(host, options, callback as never)
  looked.push(host)
  setTimeout(() => {
    if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }])
    else callback(null, '127.0.0.1', 4)
  }, delay)
}) as typeof dns.lookup
after(() => {
  dns.lookup = real
})
beforeEach(() => {
  looked = []
  delay = 0
  delete process.env.WORKPAD_TIMERS
})

/** A shared server's health on a port of its own, every request on a new connection. */
async function server(): Promise<{ port: number; requests: () => number; close(): Promise<void> }> {
  let requests = 0
  const s = http.createServer((req, res) => {
    requests++
    res.setHeader('connection', 'close')
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ hub: true, pid: 1, version: '1.0.0', projects: [] }))
  })
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  return {
    port: (s.address() as { port: number }).port,
    requests: () => requests,
    close: () => new Promise(r => (s.closeAllConnections(), s.close(() => r()))),
  }
}

/** A record of the shared server, at `url`. */
function record(url: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-lookup-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'server.json')
  fs.writeFileSync(file, JSON.stringify({ port: 1, pid: 1, url }))
  return file
}

test("a server's name is looked up once for many requests, each on a connection of its own", async () => {
  const s = await server()
  after(() => s.close())
  const file = record(`http://once.test:${s.port}`)
  for (let i = 0; i < 5; i++) assert.ok(await sharedServer(file), 'it answers')
  for (let i = 0; i < 5; i++) await (await fetch(`http://once.test:${s.port}/api/wp/health`)).json()
  assert.equal(s.requests(), 10)
  assert.deepEqual(looked, ['once.test'])
})

test('a name is looked up again after a connection to it failed', async () => {
  const s = await server()
  const origin = `http://moved.test:${s.port}`
  await serverName('moved.test')
  await (await fetch(`${origin}/api/wp/health`)).json()
  assert.deepEqual(looked, ['moved.test'])
  await s.close()
  await assert.rejects(fetch(`${origin}/api/wp/health`), 'refused')
  assert.equal(lookupOf('moved.test'), null, 'forgotten')
  await serverName('moved.test')
  assert.deepEqual(looked, ['moved.test', 'moved.test'])
})

test('a name nobody asked for as a server is looked up as Node does, every time', async () => {
  const s = await server()
  after(() => s.close())
  for (let i = 0; i < 3; i++) await (await fetch(`http://other.test:${s.port}/`)).json()
  assert.deepEqual(looked, ['other.test', 'other.test', 'other.test'])
})

test('a lookup slower than the health check is waited for: the server answers', async () => {
  const s = await server()
  after(() => s.close())
  process.env.WORKPAD_TIMERS = 'health=200,lookup=5000'
  delay = 600
  const shared = await sharedServer(record(`http://slowish.test:${s.port}`))
  assert.equal(shared?.version, '1.0.0')
})
