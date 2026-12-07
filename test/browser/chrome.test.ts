// A page has its chrome: the header, the bar at the bottom right, its chats' ↘ to dock them, and its
// content in the reading width.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { browser, project, until } from './project.ts'

const PAGE = '# Session\n\n:::form{name=pick}\nWhich one?\n\n:radio[a]{name=x}\n:radio[b]{name=x}\n:::\n\nFirst line.\n'

/** What of the chrome is on the page, and how the content is laid out. */
const chromeOf = (page: Page) =>
  page.evaluate(() => ({
    nav: !!document.querySelector('.wp-nav'),
    dockButtons: document.querySelectorAll('[data-wp-chat-dock]').length,
    maxWidth: getComputedStyle(document.getElementById('wp-main')!).maxWidth,
  }))

test('a page has its chrome: the header, the bar, its chats with ↘, the reading width', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { s: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('s'))
  await until('the bar', () => page.locator('#wp-bar').count())
  // the chats draw their ↘ after the bar is there: on a busy machine, a moment after
  const whole = await until('its chats have ↘', async () => {
    const c = await chromeOf(page)
    return c.dockButtons > 0 ? c : null
  })
  assert.equal(whole.nav, true)
  assert.notEqual(whole.maxWidth, 'none')
  assert.deepEqual(errors, [])
})
