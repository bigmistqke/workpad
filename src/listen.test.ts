// A listen over the projects a server names (a listen without a page over a whole entry): what the
// server would send is given by hand.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { everyPage, everyProject, holdChannel, listen } from './listen.ts'

test('a listen over an entry starts on each project as it appears, and stops one that goes', () => {
  const started: string[] = []
  const stopped: string[] = []
  const update = everyProject((p, signal) => {
    started.push(p.dir)
    signal.addEventListener('abort', () => stopped.push(p.dir))
  })
  update({ projects: [{ dir: 'a', base: '/x/a' }] })
  update({ projects: [{ dir: 'a', base: '/x/a' }, { dir: 'b', base: '/x/b' }] })
  assert.deepEqual(started, ['a', 'b'], 'each once')
  update({ projects: [{ dir: 'b', base: '/x/b' }] })
  assert.deepEqual(stopped, ['a'])
  update({ projects: [{ dir: 'a', base: '/x/a' }, { dir: 'b', base: '/x/b' }] })
  assert.deepEqual(started, ['a', 'b', 'a'], 'one that comes back is started again')
})

test('a listen on the unfollowed pages starts on each page as it joins, and stops one that drops out', () => {
  const started: string[] = []
  const stopped: string[] = []
  const update = everyPage((p, signal) => {
    started.push(`${p.dir}:${p.page}`)
    signal.addEventListener('abort', () => stopped.push(`${p.dir}:${p.page}`))
  })
  update({ projects: [{ dir: 'a', base: '/x/a', pages: ['plan'] }] })
  update({ projects: [{ dir: 'a', base: '/x/a', pages: ['plan', 'notes'] }, { dir: 'b', base: '/x/b', pages: ['plan'] }] })
  assert.deepEqual(started, ['a:plan', 'a:notes', 'b:plan'], 'each once')
  update({ projects: [{ dir: 'b', base: '/x/b', pages: ['plan'] }] })
  assert.deepEqual(stopped, ['a:plan', 'a:notes'])
  update({ projects: [] })
  assert.deepEqual(stopped, ['a:plan', 'a:notes', 'b:plan'])
})

test('listen and a channel hold their line to a server at an https address', { timeout: 20000 }, async t => {
  // a self-signed certificate for localhost, trusted for this test alone
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-https-'))
  const made = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem'),
  ])
  if (made.status !== 0) return t.skip('no openssl to make a certificate with')
  const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
  const held: string[] = []
  const tokens: (string | undefined)[] = []
  const server = https.createServer(
    { key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) },
    (req, res) => {
      held.push(new URL(req.url!, 'https://x').pathname)
      tokens.push(req.headers['x-workpad-token'] as string | undefined)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(':\n\n')
    },
  )
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `https://localhost:${(server.address() as net.AddressInfo).port}`
  t.after(() => {
    server.closeAllConnections()
    server.close()
    if (before === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = before
  })
  await listen({ at: async () => base, query: { page: 'p' } })
  holdChannel(async () => base, 's1', { onPing() {}, onConfirmed() {} }, 'the-token')
  for (let i = 0; i < 100 && !held.includes('/api/wp/channel'); i++) await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(held.toSorted(), ['/api/wp/channel', '/api/wp/listen'])
  // a channel's line carries the project's token, which the server asks of it
  assert.equal(tokens[held.indexOf('/api/wp/channel')], 'the-token')
})
