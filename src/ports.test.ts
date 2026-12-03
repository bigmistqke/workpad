// Which port is whose: a port belongs to the server that took it first, and a server starting up
// takes only its own or nobody's (ports.ts, listenOwn in serve.ts). Claims in a throwaway folder;
// the servers on ports the system hands out.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { claimPort, holdPort, ownedPorts, ownerOf, releasePort } from './ports.ts'
import { listenOwn } from './serve.ts'

function folder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-ports-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Two owners (their folders, as .workpad folders are) and the claims' folder. */
function machine() {
  const root = folder()
  const a = path.join(root, 'a', '.workpad')
  const b = path.join(root, 'b', '.workpad')
  fs.mkdirSync(a, { recursive: true })
  fs.mkdirSync(b, { recursive: true })
  return { a, b, claims: path.join(root, 'ports') }
}

/** Ports free now, as the system hands them out. */
async function freePorts(n: number): Promise<number[]> {
  const servers = await Promise.all(
    Array.from(
      { length: n },
      () => new Promise<net.Server>(resolve => {
        const s = net.createServer().listen(0, '127.0.0.1', () => resolve(s))
      }),
    ),
  )
  const ports = servers.map(s => (s.address() as net.AddressInfo).port)
  await Promise.all(servers.map(s => new Promise(r => s.close(r))))
  return ports
}

/** A server that stays up until the test ends, unless closed before. */
function server() {
  const s = http.createServer((_, res) => res.end())
  after(() => new Promise(r => s.close(r)))
  return s
}
const close = (s: http.Server) => new Promise(r => s.close(r))

test('a port is whose claimed it first; another gets no claim on it, also when nothing listens there', () => {
  const m = machine()
  assert.equal(claimPort(5001, m.a, m.claims), 'new')
  assert.equal(claimPort(5001, m.b, m.claims), 'taken')
  assert.equal(claimPort(5001, m.a, m.claims), 'held')
  assert.equal(ownerOf(5001, m.claims), m.a)
  assert.deepEqual(ownedPorts(m.a, m.claims), [5001])
  assert.deepEqual(ownedPorts(m.b, m.claims), [])
  // only its owner lets it go
  releasePort(5001, m.b, m.claims)
  assert.equal(ownerOf(5001, m.claims), m.a)
  releasePort(5001, m.a, m.claims)
  assert.equal(claimPort(5001, m.b, m.claims), 'new')
})

test("a claim whose owner is gone for good (its folder removed) is nobody's", () => {
  const m = machine()
  assert.equal(claimPort(5002, m.a, m.claims), 'new')
  fs.rmSync(path.dirname(m.a), { recursive: true })
  assert.equal(claimPort(5002, m.b, m.claims), 'new')
  assert.equal(ownerOf(5002, m.claims), m.b)
})

test('a port held by a server listening on it is its own, whoever claimed it at the same moment', () => {
  const m = machine()
  claimPort(5003, m.a, m.claims)
  holdPort(5003, m.b, m.claims)
  assert.equal(ownerOf(5003, m.claims), m.b)
  assert.deepEqual(
    fs.readdirSync(m.claims).filter(n => n.startsWith('.')),
    [],
    'nothing left of writing it',
  )
})

test('where no claims can be kept, every port counts as free', () => {
  const m = machine()
  // a file where the folder would be: it can't be made
  fs.writeFileSync(m.claims, '')
  assert.equal(claimPort(5004, m.a, m.claims), 'unknown')
  assert.deepEqual(ownedPorts(m.a, m.claims), [])
})

test("a server starting up passes over another project's port that is free at the moment, and takes the next", async () => {
  const m = machine()
  const [p1, p2] = await freePorts(2)
  // a's server had p1 and is stopped now
  claimPort(p1!, m.a, m.claims)
  const s = server()
  assert.equal(await listenOwn(s, [p1!, p2!], '127.0.0.1', m.b, undefined, m.claims), p2)
  assert.deepEqual(ownedPorts(m.b, m.claims), [p2])
  assert.equal(ownerOf(p1!, m.claims), m.a, "a's port is still a's")
})

test('two projects restarting in turn keep their ports, whichever starts first', async () => {
  const m = machine()
  const ports = await freePorts(3)
  // both try the same ports in the same order, as two projects with the default do
  const start = (owner: string) => {
    const s = server()
    return listenOwn(s, [...new Set([...ownedPorts(owner, m.claims), ...ports])], '127.0.0.1', owner, undefined, m.claims).then(
      port => ({ s, port }),
    )
  }
  let a = await start(m.a)
  let b = await start(m.b)
  assert.equal(a.port, ports[0])
  assert.equal(b.port, ports[1])
  for (let round = 0; round < 3; round++) {
    // a stops; b restarts while a's port is free; then a comes back
    await close(a.s)
    await close(b.s)
    b = await start(m.b)
    a = await start(m.a)
    assert.equal(b.port, ports[1], `b keeps its port (round ${round})`)
    assert.equal(a.port, ports[0], `a keeps its port (round ${round})`)
  }
})

test('a server whose own port something else listens on moves to a new one, and keeps that from then on', async () => {
  const m = machine()
  const [p1, p2, p3] = await freePorts(3)
  claimPort(p1!, m.a, m.claims)
  // not a workpad server: something else took p1
  const squatter = server()
  await new Promise<void>(r => squatter.listen(p1, '127.0.0.1', r))
  const taken: number[] = []
  const s = server()
  const port = await listenOwn(
    s,
    [...ownedPorts(m.a, m.claims), p2!, p3!],
    '127.0.0.1',
    m.a,
    async p => void taken.push(p),
    m.claims,
  )
  assert.equal(port, p2)
  assert.deepEqual(taken, [p1], 'it was told its own port is taken')
  assert.deepEqual(ownedPorts(m.a, m.claims), [p2], 'the old one let go')
  assert.equal(ownerOf(p1!, m.claims), null)
})

test('a port claimed for a moment and found taken is let go again', async () => {
  const m = machine()
  const [p1, p2] = await freePorts(2)
  const squatter = server()
  await new Promise<void>(r => squatter.listen(p1, '127.0.0.1', r))
  const s = server()
  assert.equal(await listenOwn(s, [p1!, p2!], '127.0.0.1', m.a, undefined, m.claims), p2)
  assert.equal(ownerOf(p1!, m.claims), null)
})
