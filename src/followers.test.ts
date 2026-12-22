// Who follows a page (`/api/wp/followers`), at a project's server in-process: the agents that hear
// it, listening or not, each with its name.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from './config.ts'
import { createServer } from './server.ts'
import { appendEvent, NAME, SUBSCRIBE } from './events.ts'
import { UNSUBSCRIBE } from './status.ts'
import { padsFolder } from '../test/fixture.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-followers-'))
fs.mkdirSync(path.join(padsFolder(dir), 'notes'), { recursive: true })
for (const page of ['plan', 'notes/a']) fs.writeFileSync(path.join(dir, '.workpad', 'pads', `${page}.md`), '# P\n')
const proj = projectAt(dir)!
const server = createServer(proj)
const http_ = http.createServer((req, res) => void server.handle(req, res))
await new Promise<void>(r => http_.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(http_.address() as AddressInfo).port}`
after(() => {
  server.close()
  http_.closeAllConnections()
  http_.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const followers = async (page: string) => (await (await fetch(`${base}/api/wp/followers?pad=${page}`)).json()) as unknown[]

test('followers: the agents subscribed to a page or above it, by name, until unsubscribed', async () => {
  assert.deepEqual(await followers('plan'), [])
  appendEvent(proj.eventsFile, { page: 'plan', type: SUBSCRIBE, data: { own: true } }, 'cli', 'job')
  appendEvent(proj.eventsFile, { page: '', type: NAME, data: { name: 'Job' } }, 'cli', 'job')
  appendEvent(proj.eventsFile, { page: 'notes', type: SUBSCRIBE }, 'cli', 'coord')
  assert.deepEqual(await followers('plan'), [{ agent: 'job', name: 'Job' }])
  assert.deepEqual(await followers('notes/a'), [{ agent: 'coord' }])
  appendEvent(proj.eventsFile, { page: '', type: UNSUBSCRIBE, data: { agent: 'job' } }, 'cli', 'job')
  assert.deepEqual(await followers('plan'), [])
})
