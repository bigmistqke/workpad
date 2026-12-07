// A chat's birth (`chat:new`): written once per chat on a page, by the server as it renders the
// page, and by `chatNew` for a plugin's own chat.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from './config.ts'
import { createServer } from './server.ts'
import { chatNew, readEvents, rewrite } from './events.ts'
import { CHAT_NEW, chatSources } from './chat-new.ts'

const births = (file: string) =>
  readEvents(file)
    .filter(e => e.type === CHAT_NEW)
    .map(e => [e.page, e.data.chat, e.data.source, e.from])

test('chatNew: once per chat on a page, whatever asks again; a log written anew is read again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-chat-new-'))
  const file = path.join(dir, 'events.ndjson')
  assert.equal(chatNew(file, 'p', ['a', 'b', 'a'], 'document').length, 2)
  assert.deepEqual(chatNew(file, 'p', ['a', 'b'], 'task'), [], 'born already: its source stays')
  assert.equal(chatNew(file, 'q', ['a'], 'task').length, 1, 'another page: another chat')
  assert.deepEqual(births(file), [
    ['p', 'a', 'document', 'cli'],
    ['p', 'b', 'document', 'cli'],
    ['q', 'a', 'task', 'cli'],
  ])
  // the log rewritten without p's: written again
  rewrite(file, e => (e.page === 'p' ? null : e))
  assert.equal(chatNew(file, 'p', ['a'], 'document').length, 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

test("chatSources: each chat's source, by its first chat:new", () => {
  const ev = (chat: string, source: string) =>
    ({ id: chat + source, ts: '', page: 'p', type: CHAT_NEW, action: null, data: { chat, source } }) as const
  assert.deepEqual(
    [...chatSources([ev('a', 'document'), ev('b', 'task'), ev('a', 'task')])],
    [
      ['a', 'document'],
      ['b', 'task'],
    ],
  )
})

test("the server writes a chat:new for each chat a page's markdown draws, once, even for renders at once", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-chat-new-server-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  const page = path.join(dir, '.workpad', 'pages', 'q.md')
  fs.writeFileSync(page, '# Q\n\n::chat{name=notes}\n\n:::form{name=pick}\n:radio[A]{name=x}\n:::\n')
  const server = createServer(projectAt(dir)!)
  const http_ = http.createServer((req, res) => void server.handle(req, res))
  await new Promise<void>(r => http_.listen(0, '127.0.0.1', r))
  after(() => {
    server.close()
    http_.closeAllConnections()
    http_.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${(http_.address() as AddressInfo).port}`
  const log = path.join(dir, '.workpad', 'events.ndjson')
  const render = () => fetch(`${base}/api/workpad/render?page=q`).then(r => r.json())
  await Promise.all([render(), render(), fetch(`${base}/q`).then(r => r.text())])
  const born = () => births(log).map(([, chat, source]) => [chat, source])
  assert.deepEqual(
    born().toSorted(),
    [
      ['notes', 'document'],
      ['page', 'document'],
      ['pick', 'document'],
    ],
    "the chat block, the form's chat and the page's own, each once",
  )
  // a source rendered before it is written: nothing
  await fetch(`${base}/api/workpad/render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ page: 'q', source: '# Q\n\n::chat{name=draft}\n' }),
  })
  assert.equal(born().length, 3)
  // the block removed and put back: its first chat:new stays, none is added
  fs.writeFileSync(page, '# Q\n')
  await render()
  fs.writeFileSync(page, '# Q\n\n::chat{name=notes}\n\n::chat{name=more}\n')
  await render()
  assert.deepEqual(
    born().toSorted(),
    [
      ['more', 'document'],
      ['notes', 'document'],
      ['page', 'document'],
      ['pick', 'document'],
    ],
  )
})
