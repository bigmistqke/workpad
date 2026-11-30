// Where a running server is reached: what its record (server.json) says.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { recordedOrigin } from './running.ts'

test('a record is reached at its URL when it has one, else at its port on localhost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-running-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'server.json')
  assert.equal(recordedOrigin(file), null, 'no record')
  fs.writeFileSync(file, JSON.stringify({ port: 4777, pid: 1 }))
  assert.equal(recordedOrigin(file), 'http://localhost:4777')
  fs.writeFileSync(file, JSON.stringify({ port: 4777, pid: 1, url: 'https://whiteboard.local' }))
  assert.equal(recordedOrigin(file), 'https://whiteboard.local')
  fs.writeFileSync(file, '{')
  assert.equal(recordedOrigin(file), null, 'a record half written')
})
