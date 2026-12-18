// What a plugin says of a message in a chat it opened (PluginChats.context): its `show` drawn inside
// the message's bubble, above its text, with its blocks; its `say` in the line a channel brings the
// agent. Only the chat's own plugin is asked: a chat the page's markdown drew shows the text alone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, project, until } from './project.ts'
import { channel, pingpong, pushed } from './channel.ts'

const CONFIG = `import claude from '@bigmistqke/workpad/claude'
const notes = {
  name: 'notes',
  blocks: {
    // a note's place in time, drawn by the server: what the context shows
    'note-at': { html: ctx => '<button type="button" class="note-at">▶ ' + ctx.attrs.start + '–' + ctx.attrs.end + ' s</button>' },
  },
  chats: {
    context(message, page) {
      // every message of a note says what the note is about: its first message's data
      const first = page.events.find(e => e.type === 'chat:message' && e.data.chat === message.data.chat)
      const d = first.data
      if (typeof d.start !== 'number') return null
      return {
        say: 'on ' + d.start + '–' + d.end + ' s (' + d.file + ')',
        // only on the note itself
        show: message.id === first.id ? ':note-at{start=' + d.start + ' end=' + d.end + '}' : undefined,
      }
    },
  },
}
export default { plugins: [claude(), notes] }
`

/** Write `events` to the project's log, as the page and the plugin would have. */
function log(dir: string, events: Record<string, unknown>[]) {
  const ts = new Date().toISOString()
  fs.appendFileSync(
    path.join(dir, '.workpad', 'events.ndjson'),
    events.map(e => JSON.stringify({ ts, action: null, ...e })).join('\n') + '\n',
  )
}

test("a plugin's chat draws what its plugin shows of a message inside the message's bubble; another chat doesn't", { timeout: 60000 }, async t => {
  const proj = await project({
    config: CONFIG,
    pages: { p: '# P\n\n:::chat{name=note-1}\n:::\n\n:::chat{name=talk}\n:::\n' },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the note's chat born of the plugin before the page first rendered it; the talk's is the page's
  log(proj.dir, [
    { id: 'b1', page: 'p', type: 'chat:new', data: { chat: 'note-1', source: 'notes' }, from: 'cli' },
    { id: 'n1', page: 'p', type: 'chat:message', data: { chat: 'note-1', text: 'listen here', start: 0.57, end: 0.68, file: 'dry' } },
    { id: 'n2', page: 'p', type: 'chat:message', data: { chat: 'note-1', text: 'the s is harsh' }, from: 'cli' },
    { id: 't1', page: 'p', type: 'chat:message', data: { chat: 'talk', text: 'not a note', start: 1, end: 2, file: 'wet' } },
  ])
  await page.goto(proj.url('p'))
  const note = page.locator('[id="message:n1"] .wp-chat-bubble')
  await note.locator('.wp-chat-context .note-at').waitFor()
  await becomes(() => note.locator('.wp-chat-context .note-at').textContent(), '▶ 0.57–0.68 s')
  // above its text, in the same bubble
  await becomes(
    () => note.evaluate(el => [...el.children].map(c => c.className || c.tagName.toLowerCase())),
    ['wp-chat-context', 'p'],
  )
  await becomes(async () => /listen here/.test((await note.textContent()) ?? ''), true)
  // the agent's reply: no `show` for it
  await page.locator('[id="message:n2"] .wp-chat-bubble[data-md]').waitFor()
  await becomes(() => page.locator('[id="message:n2"] .wp-chat-context').count(), 0)
  // a chat the page drew: its message's data shows nothing, however it is named
  await page.locator('[id="message:t1"] .wp-chat-bubble >> text=not a note').waitFor()
  await becomes(() => page.locator('[id="message:t1"] .wp-chat-context').count(), 0)
  assert.deepEqual(errors, [])
})

test("the line a channel brings the agent says what the plugin says a message is about", { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const file = proj.run(['new', 'w'], { env: { CLAUDE_CODE_SESSION_ID: 's1' } }).stdout.trim()
  fs.writeFileSync(file, '# W\n\n:::chat{name=note-1}\n:::\n')
  log(proj.dir, [{ id: 'b1', page: 'w', type: 'chat:new', data: { chat: 'note-1', source: 'notes' }, from: 'cli' }])
  const ch = await channel(proj, 's1')
  await pingpong(proj, ch, 's1')
  log(proj.dir, [
    { id: 'n1', page: 'w', type: 'chat:message', data: { chat: 'note-1', text: 'listen here', start: 0.57, end: 0.68, file: 'dry' } },
  ])
  const got = await until('the note pushed', () => pushed(ch).find(m => m.meta.id === 'n1'))
  assert.match(got.content, /^w: chat note-1, on 0\.57–0\.68 s \(dry\): "listen here"/)
  // and a reply in it, which holds no data of its own, the same
  log(proj.dir, [{ id: 'n2', page: 'w', type: 'chat:message', data: { chat: 'note-1', text: 'and here?' } }])
  const reply = await until('the reply pushed', () => pushed(ch).find(m => m.meta.id === 'n2'))
  assert.match(reply.content, /^w: chat note-1, on 0\.57–0\.68 s \(dry\): "and here\?"/)
  // `workpad thread` says it too
  assert.match(proj.cli('thread', 'n2'), /about: on 0\.57–0\.68 s \(dry\)\n {4}and here\?/)
})
