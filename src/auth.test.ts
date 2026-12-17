// The project's token, and which pages may use it: those of this server, and those at the origins
// the machine config names; which open writes it refuses.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import { createAuth, crossSite, sameSite } from './auth.ts'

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

test('the token is good from a page at an origin the config names, asked each time', () => {
  const wp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-auth-'))
  after(() => fs.rmSync(wp, { recursive: true, force: true }))
  let origins: string[] = []
  const auth = createAuth(wp, '', () => origins)
  const from = (origin: string) => request({ origin, cookie: `wp-token=${auth.token}`, 'sec-fetch-site': 'same-origin' })
  assert.equal(auth.authorized(from('http://localhost:4777')), true)
  assert.equal(auth.authorized(from('https://workpad.local')), false)
  origins = ['https://workpad.local']
  assert.equal(auth.authorized(from('https://workpad.local')), true)
  assert.equal(auth.authorized(from('https://example.com')), false)
})
