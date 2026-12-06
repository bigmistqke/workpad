// A page without its chrome (`chrome: none` in its frontmatter, or `?chrome=none`): no header, no bar
// at the bottom right, no dock nor a chat's ↘, and its content edge to edge, without the page's
// padding or reading width. It stays live: an edit to the page and an agent's message show.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { browser, project, until } from './project.ts'

const PAGE = '# Session\n\n:::form{name=pick}\nWhich one?\n\n:radio[a]{name=x}\n:radio[b]{name=x}\n:::\n\nFirst line.\n'

/** What of the chrome is on the page, and how the content is laid out. */
const chromeOf = (page: Page) =>
  page.evaluate(() => {
    const main = document.getElementById('wp-main')!
    const style = getComputedStyle(main)
    return {
      nav: !!document.querySelector('.wp-nav'),
      bar: !!document.getElementById('wp-bar'),
      dock: !!document.getElementById('wp-dock'),
      dockButtons: document.querySelectorAll('[data-wp-chat-dock]').length,
      outline: !!document.querySelector('.wp-outline'),
      padding: style.paddingTop + ' ' + style.paddingLeft + ' ' + style.paddingBottom,
      maxWidth: style.maxWidth,
      left: Math.round(main.getBoundingClientRect().left),
      width: Math.round(main.getBoundingClientRect().width),
    }
  })

test(
  '`chrome: none` in the frontmatter: no header, bar or dock, no padding, and still live',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { s: `---\nchrome: none\n---\n${PAGE}` } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url('s'))
    // the page's chat and the form's: drawn, without a ↘
    await until('the chats', () =>
      page
        .locator('.wp-chat-window')
        .count()
        .then(n => n >= 2),
    )
    // live: the page's state is known, so the bar would have its pill by now
    await until('live', () => page.evaluate(() => document.documentElement.hasAttribute('data-wp-live')))
    await page.waitForTimeout(300)
    const c = await chromeOf(page)
    assert.deepEqual(
      { nav: c.nav, bar: c.bar, dock: c.dock, dockButtons: c.dockButtons, outline: c.outline },
      { nav: false, bar: false, dock: false, dockButtons: 0, outline: false },
    )
    assert.equal(c.padding, '0px 0px 0px')
    assert.equal(c.maxWidth, 'none')
    assert.equal(c.left, 0)
    assert.equal(c.width, 1000)
    // an edit shows
    fs.writeFileSync(path.join(proj.dir, '.workpad/pages/s.md'), `---\nchrome: none\n---\n${PAGE}\nSecond line.\n`)
    await until('the edit', () => page.getByText('Second line.').count())
    // an agent's message shows, unread until seen
    proj.cli(
      'append',
      '--page',
      's',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'page', text: 'Hello there.' }),
    )
    await until('the message', () => page.getByText('Hello there.').count())
    // still no chrome after the update
    const after = await chromeOf(page)
    assert.equal(after.nav || after.bar || after.dock, false)
    assert.deepEqual(errors, [])
  },
)

test('`?chrome=none` takes the chrome off any page; without it the page has its own', { timeout: 60000 }, async t => {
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

  await page.goto(`${proj.url('s')}?chrome=none`)
  await until('the chats', () =>
    page
      .locator('.wp-chat-window')
      .count()
      .then(n => n >= 2),
  )
  await until('live', () => page.evaluate(() => document.documentElement.hasAttribute('data-wp-live')))
  await page.waitForTimeout(300)
  const c = await chromeOf(page)
  assert.deepEqual(
    { nav: c.nav, bar: c.bar, dock: c.dock, dockButtons: c.dockButtons },
    { nav: false, bar: false, dock: false, dockButtons: 0 },
  )
  assert.equal(c.padding, '0px 0px 0px')
  assert.equal(c.width, 1000)
  fs.writeFileSync(path.join(proj.dir, '.workpad/pages/s.md'), `${PAGE}\nSecond line.\n`)
  await until('the edit', () => page.getByText('Second line.').count())
  assert.equal((await chromeOf(page)).nav, false)
  // the theme still follows ?theme=
  await page.goto(`${proj.url('s')}?chrome=none&theme=dark`)
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  assert.deepEqual(errors, [])
})
