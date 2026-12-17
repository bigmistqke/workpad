// The project's token, and which pages may use it: those of a workpad server on this machine, and
// those at the origins the machine config names.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createAuth, sameSite } from './auth.ts'

const request = (headers: Record<string, string>) => ({ method: 'GET', url: '/q', headers }) as unknown as IncomingMessage

test('same site: no page, or one at localhost; the origins given besides; never another site', () => {
  assert.equal(sameSite(request({})), true, 'the command line sends no Origin')
  assert.equal(sameSite(request({ origin: 'http://localhost:4777' })), true)
  assert.equal(sameSite(request({ origin: 'http://127.0.0.1:4777' })), true)
  assert.equal(sameSite(request({ origin: 'https://workpad.local' })), false, 'not without the config naming it')
  const origins = ['https://workpad.local']
  assert.equal(sameSite(request({ origin: 'https://workpad.local' }), origins), true)
  assert.equal(sameSite(request({ origin: 'https://workpad.local:8443' }), origins), false)
  assert.equal(sameSite(request({ origin: 'https://example.com' }), origins), false)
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
    assert.match(set, /^wp-token=/)
    return set.split('; ')
  }
  assert.ok(!cookie({ host: 'localhost:4777' }).includes('Secure'), 'over http on localhost it would not be stored')
  assert.ok(cookie({ host: 'localhost:4777' }, true).includes('Secure'), 'over TLS')
  assert.ok(cookie({ host: 'workpad.local' }).includes('Secure'), 'behind https, at the origin the config names')
  assert.ok(cookie({ host: 'proxy.example', 'x-forwarded-proto': 'https' }).includes('Secure'), 'a proxy says it was https')
  assert.ok(!cookie({ host: 'workpad.other' }).includes('Secure'))
})
