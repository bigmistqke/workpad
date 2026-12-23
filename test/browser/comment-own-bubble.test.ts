/** Test that a new comment's thread opens with its text in the reader's bubble, in the same tab, while its chat is still on its way. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const CONFIG = `import { defineConfig } from '@bigmistqke/workpad'
import comments from '@bigmistqke/workpad/comments'
export default defineConfig({ plugins: [comments()] })
`

const PAGE = `# Test

Intro paragraph with some words to select here.
`

test("a new comment's own bubble shows its text, though its chat reached the server after the comment", { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })

  // the thread's chat (chat:new, sent right after the comment) is held back until the page has
  // drawn the comment, confirmed, and fetched whatever it asks the server to draw of it then: as
  // when the server writes the comment and tells the tab before the chat's send arrives
  let release!: () => void
  const held = new Promise<void>(r => (release = r))
  let heldChat = false
  const drawing = new Set<Promise<unknown>>()
  await page.route('**/api/wp/events', async route => {
    const body = route.request().postDataJSON() as { type?: string } | null
    if (body?.type === 'chat:new') {
      heldChat = true
      await held
    }
    return route.continue()
  })
  page.on('request', req => {
    // one still out when the browser closes is cut off: no error of the test's
    if (req.url().includes('/api/wp/messages')) drawing.add(req.response().catch(() => null))
  })

  await page.goto(proj.url('q'))
  await page.waitForSelector('main p')
  await page.waitForSelector('.wp-comment-start', { state: 'attached' })
  await page.evaluate(() => {
    const t = [...document.querySelectorAll('main p')].find(x => x.textContent!.includes('some words'))!.firstChild as Text
    const i = t.data.indexOf('some words')
    const r = document.createRange()
    r.setStart(t, i)
    r.setEnd(t, i + 10)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(r)
  })
  await page.waitForSelector('.wp-comment-start', { state: 'visible' })
  await page.click('.wp-comment-start')
  await page.fill('.wp-comment-new textarea', 'can u elaborate? idgi')
  await page.press('.wp-comment-new textarea', 'Enter')

  await until('the comment is in the log', () => proj.events().find(e => e.type === 'comments:new'))
  await until('its chat held back', () => heldChat || null)
  // the page has the comment from the server: its message no longer on its way
  await page.waitForSelector('.wp-thread:not([hidden]) .wp-chat-message[data-from=you]:not([data-sending])', { state: 'attached' })
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await Promise.all(drawing)
  release()
  await until('its chat in the log', () => proj.events().find(e => e.type === 'chat:new'))

  await becomes(
    () => page.$$eval('.wp-thread:not([hidden]) .wp-chat-message[data-from=you] .wp-chat-bubble', m => m.map(x => x.textContent!.trim())),
    ['can u elaborate? idgi'],
    "the reader's bubble, with the comment's text",
  )
  assert.deepEqual(errors, [])
})
