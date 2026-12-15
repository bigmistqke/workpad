// Where a running server is reached: what its record (server.json) says.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { recordedOrigin, serverFileChanges } from './running.ts'
import { project } from './config.ts'

test('a record is reached at its URL when it has one, else at its port on localhost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-running-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'server.json')
  assert.equal(recordedOrigin(file), null, 'no record')
  fs.writeFileSync(file, JSON.stringify({ port: 4777, pid: 1 }))
  assert.equal(recordedOrigin(file), 'http://localhost:4777')
  fs.writeFileSync(file, JSON.stringify({ port: 4777, pid: 1, url: 'https://workpad.local' }))
  assert.equal(recordedOrigin(file), 'https://workpad.local')
  fs.writeFileSync(file, '{')
  assert.equal(recordedOrigin(file), null, 'a record half written')
})

test('a wait for a starting server ends when it records itself, and not for its other files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-running-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, '.workpad'))
  const proj = project(dir)!
  const changes = serverFileChanges(proj)
  after(() => changes.close())
  // its log is written all the time: that doesn't end a wait
  let start = performance.now()
  setTimeout(() => fs.appendFileSync(path.join(proj.wp, 'server.log'), 'a line\n'), 50)
  await changes.next(800)
  assert.ok(performance.now() - start >= 750, 'the log is not the record')
  start = performance.now()
  setTimeout(() => fs.writeFileSync(proj.serverFile, JSON.stringify({ port: 4777, pid: 1 })), 50)
  await changes.next(5000)
  assert.ok(performance.now() - start < 2000, 'woken by the record, long before the 5 s')
})
