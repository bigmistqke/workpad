// The project's token, and which pages may use it: those of this server, and those at the origins
// the machine config names; which host names a server answers to; which open writes it refuses.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { cookieName, createAuth, crossSite, ownHost, sameSite } from './auth.ts'

const request = (headers: Record<string, string>, localAddress = '127.0.0.1') =>
  ({ method: 'GET', url: '/q', headers: { host: 'localhost:4777', ...headers }, socket: { localAddress } }) as unknown as IncomingMessage

test("same site: no page, or one of this server's own origin; the origins given besides; never another", () => {
  assert.equal(sameSite(request({})), true, 'the command line sends no Origin')
  assert.equal(sameSite(request({ origin: 'http://localhost:4777' })), true)
  assert.equal(sameSite(request({ origin: 'http://127.0.0.1:4777', host: '127.0.0.1:4777' })), true)
  assert.equal(sameSite(request({ origin: 'http://localhost:4778' })), false, 'another server on this machine')
  assert.equal(sameSite(request({ origin: 'http://127.0.0.1:4777' })), false, 'another origin than the one asked')
  assert.equal(sameSite(request({ origin: 'null' })), false, 'a sandboxed frame')
  assert.equal(sameSite(request({ origin: 'https://workpad.local' })), false, 'not without the config naming it')
  const origins = ['https://workpad.local']
  assert.equal(sameSite(request({ origin: 'https://workpad.local' }), origins), true)
  assert.equal(sameSite(request({ origin: 'https://workpad.local:8443' }), origins), false)
  assert.equal(sameSite(request({ origin: 'https://example.com' }), origins), false)
})

test('cross site: an Origin not its own, or a browser saying the request comes from elsewhere', () => {
  assert.equal(crossSite(request({})), false, 'the command line')
  assert.equal(crossSite(request({ origin: 'http://localhost:4777', 'sec-fetch-site': 'same-origin' })), false)
  assert.equal(crossSite(request({ 'sec-fetch-site': 'none' })), false, 'typed into the address bar')
  assert.equal(crossSite(request({ origin: 'https://example.com' })), true)
  assert.equal(crossSite(request({ 'sec-fetch-site': 'cross-site' })), true)
  assert.equal(crossSite(request({ 'sec-fetch-site': 'same-site' })), true, 'another port of localhost')
})

test('own host: localhost, the address it came in at, and the names of the origins given', () => {
  assert.equal(ownHost(request({})), true)
  assert.equal(ownHost(request({ host: '127.0.0.1:4777' })), true)
  assert.equal(ownHost(request({ host: '[::1]:4777' })), true)
  assert.equal(ownHost(request({ host: 'localhost' })), true)
  assert.equal(ownHost(request({ host: 'evil.example.com:4777' })), false, 'a name pointed at 127.0.0.1')
  assert.equal(ownHost(request({ host: '192.168.1.5:4777' }, '192.168.1.5')), true, 'on the network, at its address')
  assert.equal(ownHost(request({ host: '192.168.1.6:4777' }, '192.168.1.5')), false)
  assert.equal(ownHost(request({ host: 'workpad.local' })), false)
  assert.equal(ownHost(request({ host: 'workpad.local' }), ['https://workpad.local']), true)
})

test('the token is good from a page at an origin the config names, asked each time', () => {
  const wp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-auth-'))
  after(() => fs.rmSync(wp, { recursive: true, force: true }))
  let origins: string[] = []
  const auth = createAuth(wp, '', () => origins)
  const from = (origin: string) => request({ origin, cookie: `${cookieName(auth.token)}=${auth.token}`, 'sec-fetch-site': 'same-origin' })
  assert.equal(auth.authorized(from('http://localhost:4777')), true)
  assert.equal(auth.authorized(from('https://workpad.local')), false)
  origins = ['https://workpad.local']
  assert.equal(auth.authorized(from('https://workpad.local')), true)
  assert.equal(auth.authorized(from('https://example.com')), false)
})

test('the cookie is Secure when the page came over https, directly or at an https origin the config names; not over http', () => {
  const wp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-auth-'))
  after(() => fs.rmSync(wp, { recursive: true, force: true }))
  const auth = createAuth(wp, '', () => ['https://workpad.local'])
  /** The cookie /_/auth sets for a request with these headers, over TLS or not. */
  const cookie = (headers: Record<string, string>, encrypted = false) => {
    const req = { ...request(headers), url: `/_/auth?token=${auth.token}`, socket: { encrypted } } as unknown as IncomingMessage
    let set = ''
    const res = {
      writeHead: (_: number, h: Record<string, string>) => void (set = h['set-cookie'] ?? ''),
      end: () => {},
    } as unknown as ServerResponse
    assert.equal(auth.handle(req, res, '/_/auth', { token: auth.token, to: '/' }), true)
    assert.match(set, new RegExp(`^${cookieName(auth.token)}=`))
    return set.split('; ')
  }
  assert.ok(!cookie({ host: 'localhost:4777' }).includes('Secure'), 'over http on localhost it would not be stored')
  assert.ok(cookie({ host: 'localhost:4777' }, true).includes('Secure'), 'over TLS')
  assert.ok(cookie({ host: 'workpad.local' }).includes('Secure'), 'behind https, at the origin the config names')
  assert.ok(cookie({ host: 'proxy.example', 'x-forwarded-proto': 'https' }).includes('Secure'), 'a proxy says it was https')
  assert.ok(!cookie({ host: 'workpad.other' }).includes('Secure'))
})

test('each project has a cookie of its own name, so servers of one host do not overwrite each other\'s token; the old name still works', () => {
  const dir = () => {
    const wp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-auth-'))
    after(() => fs.rmSync(wp, { recursive: true, force: true }))
    return wp
  }
  const a = createAuth(dir())
  const b = createAuth(dir())
  assert.notEqual(cookieName(a.token), cookieName(b.token))
  assert.match(cookieName(a.token), /^wp-token-[0-9a-f]{8}$/)
  const sent = (cookie: string) => request({ cookie, 'sec-fetch-site': 'same-origin' })
  // both are signed in at once: the jar holds the two names
  const jar = `${cookieName(a.token)}=${a.token}; ${cookieName(b.token)}=${b.token}`
  assert.equal(a.authorized(sent(jar)), true)
  assert.equal(b.authorized(sent(jar)), true)
  // a token is good only for its own project
  assert.equal(a.authorized(sent(`${cookieName(b.token)}=${b.token}`)), false)
  // the name the cookie had before is still taken, so nobody signs in again for this change
  assert.equal(a.authorized(sent(`wp-token=${a.token}`)), true)
})
