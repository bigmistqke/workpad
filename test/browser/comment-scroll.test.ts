// A comment thread's messages (its chat's) scroll in a box of their own; the reply box and the
// thread's buttons stay below it, and the panel itself does not scroll. It opens at the newest message, and a reply sent
// scrolls there. With COMMENT_SCROLL_SHOT set to a path, a (dark) screenshot is saved there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, steady, until } from './project.ts'

const CONFIG = `import { defineConfig } from '@bigmistqke/workpad'
import comments from '@bigmistqke/workpad/comments'
export default defineConfig({ plugins: [comments()] })
`
const PAGE = `# Scroll

Intro paragraph with some words to select here.
`

test('a thread scrolls its messages above a fixed reply box', { timeout: 90000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser({ colorScheme: 'dark' })
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli(
    'append',
    '--pad',
    'q',
    '--type',
    'comments:new',
    '--data',
    JSON.stringify({ quote: 'some words', before: 'Intro paragraph with ', after: ' to select', block: 0, text: 'first' }),
  )
  const comment = await until('the comment', () => proj.events().find(e => e.type === 'comments:new'))
  // its thread's birth, as the reader's page writes it with the comment (plugins/comments)
  proj.cliAll([
    ['append', '--pad', 'q', '--type', 'chat:new', '--data', JSON.stringify({ chat: `comment-${comment.id}`, source: 'comments', about: comment.id })],
    ...Array.from({ length: 14 }, (_, i) => [
      'append',
      '--pad',
      'q',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: `comment-${comment.id}`, text: `reply number ${i} with a few words to take some room` }),
    ]),
  ])
  await page.goto(proj.url('q'))
  await page.waitForSelector('.wp-comment-badge')
  await page.click('.wp-comment-badge')
  const MESSAGES = '.wp-thread-part:not([hidden]) .wp-chat-messages'
  await page.waitForSelector(`.wp-thread:not([hidden]) ${MESSAGES}`)
  await steady('the thread in place', () => page.evaluate(m => document.querySelector(m)!.scrollTop, MESSAGES))
  const geometry = () =>
    page.evaluate(MESSAGES => {
      const panel = document.querySelector<HTMLElement>('.wp-thread')!
      const msgs = panel.querySelector<HTMLElement>(MESSAGES)!
      const rect = (s: string) => panel.querySelector(s)!.getBoundingClientRect()
      const m = msgs.getBoundingClientRect()
      const p = panel.getBoundingClientRect()
      return {
        panelScrolls: panel.scrollHeight > panel.clientHeight + 1,
        scrollable: msgs.scrollHeight > msgs.clientHeight,
        atBottom: msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 2,
        textareaBelow: rect('.wp-thread-part:not([hidden]) textarea').top >= m.bottom - 1,
        buttonsBelow: rect('.wp-thread-part:not([hidden]) .wp-chat-input-buttons').top >= m.bottom - 1,
        inPanel: rect('.wp-thread-part:not([hidden]) .wp-chat-input-buttons').bottom <= p.bottom + 1,
        flush: Math.round(p.right - m.right) <= 2,
        inView: p.bottom <= innerHeight,
      }
    }, MESSAGES)
  if (process.env.COMMENT_SCROLL_SHOT) await page.screenshot({ path: process.env.COMMENT_SCROLL_SHOT })
  let g = await geometry()
  assert.equal(g.panelScrolls, false, 'the panel does not scroll')
  assert.ok(g.scrollable, 'the messages scroll')
  assert.ok(g.atBottom, 'opens at the newest')
  assert.ok(g.textareaBelow && g.buttonsBelow && g.inPanel, 'reply box and buttons outside the scroller, in the panel')
  assert.ok(g.flush, 'the messages reach the panel edge')
  // scrolled back to the top, then a reply sent: back at the bottom
  await page.$eval(MESSAGES, m => (m.scrollTop = 0))
  await page.fill('.wp-thread-part:not([hidden]) textarea', 'my answer')
  await page.press('.wp-thread-part:not([hidden]) textarea', 'Enter')
  await until('the reply is in the thread', () =>
    page.evaluate(m => document.querySelector(m)!.textContent!.includes('my answer') || null, MESSAGES),
  )
  g = await until('scrolled to the newest', async () => ((await geometry()).atBottom ? geometry() : null))
  assert.ok(g.atBottom, 'a reply sent scrolls to the newest')
  assert.equal(g.panelScrolls, false)
  assert.deepEqual(errors, [])
})
