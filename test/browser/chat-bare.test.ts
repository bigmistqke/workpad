// A bare chat (`::chat{name=x bare}`, `::chat-thread{chat=x chrome=bare}`): its messages and box
// alone, for a chat drawn inside something of a plugin's own. No bar, no fold, no dock; it grows with
// its messages; what is unread gets its line and is read once in view; links to the chat and to a
// message reach it; a picture pasted into its box goes with the message.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until, type Project } from './project.ts'

const filler = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}.`).join('\n\n')
const PAGE = `# Bare\n\nAbove.\n\n:::chat{name=talk bare}\n:::\n\n${filler}\n`

const say = (proj: Project, text: string) =>
  proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text })))
const readIds = (proj: Project) =>
  new Set(proj.events().filter(e => e.type === 'workpad:flag' && e.data?.flag === 'seen').flatMap(e => (e.data?.ids ?? []) as string[]))

// a 1×1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test('a bare chat: no bar, no fold, no dock; it grows with its messages', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'One.')
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await win.locator('.wp-chat-message').first().waitFor()
  await becomes(() => win.getAttribute('data-wp-chrome'), 'bare')
  await becomes(() => win.evaluate(el => el.tagName), 'SECTION', 'no details: nothing folds it')
  await becomes(() => win.locator('.wp-window-bar').count(), 0, 'no bar')
  await becomes(() => win.getAttribute('data-wp-dockable'), null, 'not dockable')
  await becomes(() => win.locator('[data-wp-dock]').count(), 0, 'no ↘')
  await becomes(() => win.locator('textarea').count(), 1, 'its box')
  // grows: another message makes it taller, nothing scrolls inside it
  const height = () => win.evaluate(el => el.getBoundingClientRect().height)
  const before = await height()
  say(proj, 'Two,\n\nwith a second paragraph.')
  await becomes(() => win.locator('.wp-chat-message').count(), 2)
  await becomes(async () => (await height()) > before, true, 'taller')
  const list = win.locator('.wp-chat-messages')
  await becomes(() => list.evaluate(el => el.scrollHeight <= el.clientHeight + 1), true, 'nothing hidden in it')
  // the page's chat at the foot is still a window: the stock one, unchanged
  await becomes(() => page.locator('.wp-chat-window[data-chat=page]').evaluate(el => el.tagName), 'DETAILS')
  assert.deepEqual(errors, [])
})

test('a bare chat: unread gets its line and is read in view; #chat: and #message: reach it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# Bare\n\n${filler}\n\n:::chat{name=talk bare}\n:::\n\n${filler}\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  const waiting = say(proj, 'Waiting for you.')
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await win.locator('.wp-chat-message').first().waitFor({ state: 'attached' })
  // out of view: unread, with its line
  await becomes(
    () => page.evaluate(id => document.getElementById(`message:${id}`)?.previousElementSibling?.classList.contains('wp-chat-since') ?? false, waiting.id),
    true,
    'the line above it',
  )
  assert.equal(readIds(proj).has(waiting.id), false)
  // a link to the chat: it is the bare chat's own id here
  await becomes(() => win.getAttribute('id'), null, "the block's section has the id: the chat doesn't take it again")
  await page.goto(proj.url('p') + '#chat:talk')
  await becomes(
    () => page.evaluate(() => {
      const r = document.querySelector('.wp-chat-window[data-chat=talk]')!.getBoundingClientRect()
      return r.top < innerHeight && r.bottom > 0
    }),
    true,
    '#chat:talk in view',
  )
  // going to the message reads it, and its line goes
  await page.evaluate(() => scrollTo(0, 0))
  await page.goto(proj.url('p') + `#message:${waiting.id}`)
  await until('read', () => (readIds(proj).has(waiting.id) ? true : null), 10000)
  await becomes(() => win.locator('.wp-chat-since').count(), 0, 'no line once read')
  assert.deepEqual(errors, [])
})

test('a bare chat-thread drawn through api.blocks, its box saying Reply; a picture pasted goes with the message', { timeout: 60000 }, async t => {
  const CONFIG = `export default { plugins: [{ name: 'probe', setup: () => ({ client: 'probe.js' }) }] }\n`
  const CLIENT = `export default async (root, page, api) => {
  const holder = document.createElement('div')
  holder.id = 'note'
  root.querySelector('main').prepend(holder)
  holder.innerHTML = await api.blocks('::chat-thread{chat="note-1" chrome="bare" composer="reply"}')
}\n`
  const proj = await project({
    config: CONFIG,
    pages: { p: '# P\n\nText.\n' },
    files: { '.workpad/public/probe.js': CLIENT },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const win = page.locator('#note .wp-chat-window[data-chat="note-1"]')
  const box = win.locator('textarea')
  await box.waitFor()
  await becomes(() => win.getAttribute('data-wp-chrome'), 'bare')
  await becomes(() => box.getAttribute('placeholder'), 'Reply')
  await becomes(() => win.locator('.wp-chat-input > button').first().isVisible(), false, 'no Send until written in')
  // nothing around it has the chat's id: it takes it, for #chat:note-1
  await becomes(() => win.getAttribute('id'), 'chat:note-1')
  await box.focus()
  await page.evaluate(png => {
    const target = document.querySelector<HTMLTextAreaElement>('#note textarea')!
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'shot.png', { type: 'image/png' }))
    target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, PNG)
  await becomes(() => win.locator('.wp-chat-picture').getAttribute('data-state'), 'done')
  await box.fill('look')
  await box.press('Enter')
  const sent = await until('sent', () => proj.events().find(e => e.type === 'chat:message' && e.data.chat === 'note-1') ?? null)
  assert.match(sent.data.text, /^!\[\]\(.*\/api\/chat\/upload\?file=.*\)\nlook$/)
  await becomes(() => win.locator('.wp-chat-bubble img').count(), 1)
  assert.deepEqual(errors, [])
})
