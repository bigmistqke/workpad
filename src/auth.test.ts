// The project's token, and which pages may use it: those of a whiteboard server on this machine, and
// those at the origins the machine config names.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import { createAuth, sameSite } from './auth.ts'

const request = (headers: Record<string, string>) => ({ method: 'GET', url: '/q', headers }) as unknown as IncomingMessage

test('same site: no page, or one at localhost; the origins given besides; never another site', () => {
  assert.equal(sameSite(request({})), true, 'the command line sends no Origin')
  assert.equal(sameSite(request({ origin: 'http://localhost:4777' })), true)
  assert.equal(sameSite(request({ origin: 'http://127.0.0.1:4777' })), true)
  assert.equal(sameSite(request({ origin: 'https://whiteboard.local' })), false, 'not without the config naming it')
  const origins = ['https://whiteboard.local']
  assert.equal(sameSite(request({ origin: 'https://whiteboard.local' }), origins), true)
  assert.equal(sameSite(request({ origin: 'https://whiteboard.local:8443' }), origins), false)
  assert.equal(sameSite(request({ origin: 'https://example.com' }), origins), false)
})

test('the token is good from a page at an origin the config names, asked each time', () => {
  const wb = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-auth-'))
  after(() => fs.rmSync(wb, { recursive: true, force: true }))
  let origins: string[] = []
  const auth = createAuth(wb, '', () => origins)
  const from = (origin: string) => request({ origin, cookie: `wb-token=${auth.token}`, 'sec-fetch-site': 'same-origin' })
  assert.equal(auth.authorized(from('http://localhost:4777')), true)
  assert.equal(auth.authorized(from('https://whiteboard.local')), false)
  origins = ['https://whiteboard.local']
  assert.equal(auth.authorized(from('https://whiteboard.local')), true)
  assert.equal(auth.authorized(from('https://example.com')), false)
})
