// A listen on the pads no one follows (`/api/wp/listen?unfollowed`), at a project's server in-process:
// which pages it is told, as listeners come and go and pages are made.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from './config.ts'
import { createServer } from './server.ts'
import { appendEvent, SUBSCRIBE } from './events.ts'
import type { Unfollowed } from './listeners.ts'
import { padsFolder } from '../test/fixture.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-unfollowed-'))
fs.mkdirSync(path.join(padsFolder(dir), 'notes'), { recursive: true })
for (const page of ['plan', 'notes/a']) fs.writeFileSync(path.join(dir, '.workpad', 'pads', `${page}.md`), '# P\n')
const server = createServer(projectAt(dir)!)
const http_ = http.createServer((req, res) => void server.handle(req, res))
await new Promise<void>(r => http_.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(http_.address() as AddressInfo).port}`
after(() => {
  server.close()
  http_.closeAllConnections()
  http_.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const until = async <T>(what: string, check: () => T | Promise<T>, timeout = 5000): Promise<NonNullable<T>> => {
  const end = Date.now() + timeout
  for (;;) {
    const v = await check()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 25))
  }
}

/** Hold a connection to /api/wp/listen with `query`; for an unfollowed one, the pages it was last told. */
function hold(query: string) {
  const controller = new AbortController()
  let pages: string[] | null = null
  void fetch(`${base}/api/wp/listen?${query}`, { signal: controller.signal })
    .then(async res => {
      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        buf += decoder.decode(value)
        let end
        while ((end = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, end)
          buf = buf.slice(end + 2)
          const data = /^event: pads\ndata: (.*)$/m.exec(block)?.[1]
          if (data) pages = (JSON.parse(data) as Unfollowed).projects.flatMap(p => p.pads).sort()
        }
      }
    })
    .catch(() => {})
  return { pages: () => pages, stop: () => controller.abort() }
}

const told = (u: ReturnType<typeof hold>, want: string[]) =>
  until(`told ${want.join(', ') || 'none'}`, () => JSON.stringify(u.pages()) === JSON.stringify(want))

const listeners = async (page: string) =>
  (await (await fetch(`${base}/api/wp/listeners?pad=${page}`)).json()) as { agent: string | null; unfollowed?: true }[]

test('a page no one follows is taken; it drops out while a listen follows it, and comes back when it goes', async () => {
  const u = hold('unfollowed=1&agent=lead')
  await told(u, ['notes/a', 'plan'])
  // held on each page it takes, so the page says someone listens
  assert.deepEqual(await listeners('plan'), [{ pad: 'plan', type: null, agent: 'lead', unfollowed: true }])
  const own = hold('pad=plan&agent=owner')
  await told(u, ['notes/a'])
  assert.deepEqual(
    (await listeners('plan')).map(l => l.agent),
    ['owner'],
    'let go of the page it no longer takes',
  )
  // a listen above a page follows it too
  const notes = hold('pad=notes&agent=owner')
  await told(u, [])
  own.stop()
  notes.stop()
  await told(u, ['notes/a', 'plan'])
  u.stop()
  await until('let go of every page', async () => !(await listeners('')).length)
})

test('a listen for one form only, and another listen on the unfollowed pages, follow nothing', async () => {
  const u = hold('unfollowed=1&agent=lead')
  await told(u, ['notes/a', 'plan'])
  const typed = hold('pad=plan&type=pick&agent=owner')
  const other = hold('unfollowed=1&agent=lead-2')
  await told(other, ['notes/a', 'plan'])
  await until('the typed listen held', async () => (await listeners('plan')).some(l => l.agent === 'owner'))
  await new Promise(r => setTimeout(r, 200))
  assert.deepEqual(u.pages(), ['notes/a', 'plan'], 'nothing dropped out')
  for (const l of [u, typed, other]) l.stop()
})

test("a subscriber whose channel isn't confirmed follows nothing; a page made later joins", async () => {
  const u = hold('unfollowed=1&agent=lead')
  await told(u, ['notes/a', 'plan'])
  // the session's channel is open, never confirmed, and the session is subscribed to the page
  appendEvent(path.join(dir, '.workpad', 'events.ndjson'), { page: 'plan', type: SUBSCRIBE }, 'cli', 's1')
  const channel = new AbortController()
  const token = fs.readFileSync(path.join(dir, '.workpad', 'token'), 'utf8').trim()
  void fetch(`${base}/api/wp/channel?id=c1&session=s1`, { signal: channel.signal, headers: { 'x-workpad-token': token } }).catch(
    () => {},
  )
  await until('the channel open', async () => (await (await fetch(`${base}/api/wp/channels`)).json()).length === 1)
  await new Promise(r => setTimeout(r, 200))
  assert.deepEqual(u.pages(), ['notes/a', 'plan'], 'still taken')
  channel.abort()
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'later.md'), '# Later\n')
  await told(u, ['later', 'notes/a', 'plan'])
  fs.rmSync(path.join(dir, '.workpad', 'pads', 'later.md'))
  await told(u, ['notes/a', 'plan'])
  u.stop()
})

test('a served file joins once the log names it (an answer on its form), as a page of the pages folder does', async () => {
  const u = hold('unfollowed=1&agent=lead')
  await told(u, ['notes/a', 'plan'])
  fs.mkdirSync(path.join(dir, 'job'))
  fs.writeFileSync(path.join(dir, 'job', 'job.md'), '# Job\n\n:::form{name=go}\n:button[Go]\n:::\n')
  await new Promise(r => setTimeout(r, 200))
  assert.deepEqual(u.pages(), ['notes/a', 'plan'], 'a file no one opened or answered is no page')
  appendEvent(path.join(dir, '.workpad', 'events.ndjson'), { page: '-/job/job.md', type: 'go', data: {} })
  await told(u, ['-/job/job.md', 'notes/a', 'plan'])
  u.stop()
})
