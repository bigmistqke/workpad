// What a plugin says of a message in a chat it opened about an event of its own (PluginChats.context,
// a note and its chat): its `show` drawn inside the message's bubble, above its text, with its
// blocks; its `say` in the line a channel brings the agent. A chat message is only its chat and its
// text: a chat the page's markdown drew shows the text alone, whatever its data holds.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, project, until } from './project.ts'
import { channel, pingpong, pushed } from './channel.ts'

const CONFIG = `import claude from '@bigmistqke/workpad/claude'
const notes = {
  name: 'notes',
  events: { 'notes:new': { handOut: true, requires: ['text'], replyIn: e => 'note-' + e.id } },
  // the plugin's page side, as the test drives it
  setup: () => ({ client: 'probe.js' }),
  blocks: {
    // a note's place in time, drawn by the server: what the context shows
    'note-at': { html: ctx => '<button type="button" class="note-at">▶ ' + ctx.attrs.start + '–' + ctx.attrs.end + ' s</button>' },
  },
  chats: {
    // every message of a note's chat is about the note, its own event: its data says where
    context(note, message) {
      const d = note.data
      return {
        say: 'on ' + d.start + '–' + d.end + ' s (' + d.file + ')',
        // drawn in the note itself, the chat's opening
        show: message.id === note.id ? ':note-at{start=' + d.start + ' end=' + d.end + '}' : undefined,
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

test("a note's chat draws what its plugin shows of the note inside the note's bubble; another chat doesn't", { timeout: 60000 }, async t => {
  const proj = await project({
    config: CONFIG,
    pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' },
    files: { '.workpad/public/probe.js': 'export default (root, page, api) => { window.wpApi = api }\n' },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the note, its chat born about it (as api.chat(name, { source, about }) writes it), the agent's
  // reply in it; and a message of the page's own chat that holds the same fields
  log(proj.dir, [
    { id: 'n1', page: 'p', type: 'notes:new', data: { text: 'listen here', start: 0.57, end: 0.68, file: 'dry' } },
    { id: 'b1', page: 'p', type: 'chat:new', data: { chat: 'note-n1', source: 'notes', about: 'n1' } },
    { id: 'n2', page: 'p', type: 'chat:message', data: { chat: 'note-n1', text: 'the s is harsh' }, from: 'cli' },
    { id: 't1', page: 'p', type: 'chat:message', data: { chat: 'talk', text: 'not a note', start: 1, end: 2, file: 'wet' } },
  ])
  await page.goto(proj.url('p'))
  await until('the plugin', () => page.evaluate(() => 'wpApi' in window || null))
  // the note's chat drawn bare, as the plugin would put it in its own markup
  await page.evaluate(async () => {
    const holder = document.createElement('div')
    holder.id = 'note'
    document.querySelector('main')!.prepend(holder)
    holder.innerHTML = await (window as any).wpApi.blocks('::chat-thread{chat="note-n1" chrome="bare"}')
  })
  const note = page.locator('[id="message:n1"] .wp-chat-bubble')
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
  // a chat the page drew: a message's fields show nothing, whatever they are named
  await page.locator('[id="message:t1"] .wp-chat-bubble >> text=not a note').waitFor()
  await becomes(() => page.locator('[id="message:t1"] .wp-chat-context').count(), 0)
  assert.deepEqual(errors, [])
})

test("the line a channel brings the agent says what the note's plugin says a message is about", { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const file = proj.run(['new', 'w'], { env: { CLAUDE_CODE_SESSION_ID: 's1' } }).stdout.trim()
  fs.writeFileSync(file, '# W\n\nNotes.\n')
  const ch = await channel(proj, 's1')
  await pingpong(proj, ch, 's1')
  log(proj.dir, [
    { id: 'n1', page: 'w', type: 'notes:new', data: { text: 'listen here', start: 0.57, end: 0.68, file: 'dry' } },
    { id: 'b1', page: 'w', type: 'chat:new', data: { chat: 'note-n1', source: 'notes', about: 'n1' } },
  ])
  const got = await until('the note pushed', () => pushed(ch).find(m => m.meta.id === 'n1'))
  assert.match(got.content, /^w: notes:new, on 0\.57–0\.68 s \(dry\): "listen here", reply in chat note-n1/)
  // a reply in its chat, which is only its chat and its text, the same
  log(proj.dir, [{ id: 'n2', page: 'w', type: 'chat:message', data: { chat: 'note-n1', text: 'and here?' } }])
  const reply = await until('the reply pushed', () => pushed(ch).find(m => m.meta.id === 'n2'))
  assert.match(reply.content, /^w: chat note-n1, on 0\.57–0\.68 s \(dry\): "and here\?"/)
  // `workpad thread` says it too
  assert.match(proj.cli('thread', 'n2'), /about: on 0\.57–0\.68 s \(dry\)\n {4}and here\?/)
})
