// `workpad chat prune` (index.ts): several chats named, or every chat whose block is gone from the page.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { appendEvent, read } from '../../src/events.ts'
import type { CommandContext } from '../../src/define.ts'
import chatPlugin from './index.ts'

const prune = chatPlugin().commands!.prune!

/** A log with chats `keep`, `a` and `b` on page `q` (and `a` on `r`), the answers of forms `a` and `keep`, and a render that draws only `keep`. */
async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-prune-'))
  const file = path.join(dir, 'events.ndjson')
  const say = (page: string, chat: string) =>
    appendEvent(file, { pad: page, type: 'chat:message', data: { chat, text: 'hi' } })
  for (const chat of ['keep', 'a', 'b']) say('q', chat)
  say('q', 'a')
  say('r', 'a')
  appendEvent(file, { pad: 'q', type: 'a/pick', data: { x: 1 } })
  appendEvent(file, { pad: 'q', type: 'keep/pick', data: { x: 1 } })
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ html: '', data: { islands: { 1: { block: 'chat-thread', props: { chat: 'keep' } } } } }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  after(() => {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const run = async (positionals: string[], options: Record<string, unknown> = {}) => {
    const lines: string[] = []
    const log = console.log
    console.log = (...a: unknown[]) => void lines.push(a.join(' '))
    try {
      await prune.run({
        positionals,
        options,
        eventsFile: file,
        pad: (p: string) => p,
        server: async () => base,
      } as unknown as CommandContext)
    } finally {
      console.log = log
    }
    return lines
  }
  const left = () => read(file).events.map(e => `${e.pad}:${e.type}`)
  return { run, left }
}

test('prune: several chats named, each pruned with a line of its own', async () => {
  const { run, left } = await setup()
  assert.deepEqual(await run(['q', 'a', 'b']), [
    'pruned 2 messages of chat a on q, and 1 answer to the forms in them',
    'pruned 1 message of chat b on q',
  ])
  assert.deepEqual(left(), ['q:chat:message', 'r:chat:message', 'q:keep/pick'])
})

test('prune --gone: every chat the page no longer draws, the shown one kept', async () => {
  const { run, left } = await setup()
  assert.deepEqual(await run(['q'], { gone: true }), [
    'pruned 2 messages of chat a on q, and 1 answer to the forms in them',
    'pruned 1 message of chat b on q',
  ])
  assert.deepEqual(left(), ['q:chat:message', 'r:chat:message', 'q:keep/pick'])
  assert.deepEqual(await run(['q'], { gone: true }), ['no chats gone on q'])
})

test('prune: names together with --gone, or neither, is an error', async () => {
  const { run, left } = await setup()
  const before = left()
  await assert.rejects(run(['q', 'a'], { gone: true }), /usage: workpad chat prune/)
  await assert.rejects(run(['q']), /usage: workpad chat prune/)
  assert.deepEqual(left(), before)
})
