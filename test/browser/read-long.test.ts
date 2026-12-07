// A message taller than the chat's glimpse (its list shows only part of it on the page) is read once
// it fills most of the list; one only peeking in at the window's edge is not.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, still, until } from './project.ts'

const filler = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}.`).join('\n\n')
const PAGE = `# P\n\n${filler}\n\n:::chat{name=talk}\n:::\n\n${filler}\n`
const LONG = Array.from({ length: 80 }, (_, i) => `Line ${i} of a long message from the agent.`).join('\n\n')

test('a message taller than its chat list is read once it fills the list', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await win.waitFor()
  proj.run(['append', '--page', 'p', '--type', 'chat:message', '--data', '{"chat":"talk"}', '--text-file', '-'], { input: LONG })
  const msg = win.locator('[data-wp-message]')
  await msg.waitFor()
  // the reads of messages: a flag naming no block's version (anchor@hash)
  const reads = () =>
    proj.events().filter(e => e.type === 'workpad:flag' && (e.data.ids as string[]).some(id => !id.includes('@'))).length

  // only its list's top edge in view, at the window's bottom: not read
  await page.evaluate(() => {
    const list = document.querySelector('.wp-chat-window[data-chat=talk] .wp-chat-messages')!
    scrollBy(0, list.getBoundingClientRect().top - innerHeight + 40)
  })
  await still(1200) // past the time a message in view takes to count as read
  assert.equal(reads(), 0, 'peeking in: unread')

  // the list on screen: the message fills it, though far less than 60% of itself or of the window
  await win.locator('.wp-chat-messages').scrollIntoViewIfNeeded()
  await until('read', () => (reads() > 0 ? true : null))
  assert.deepEqual(errors, [])
})
