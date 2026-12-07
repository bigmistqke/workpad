// A comment thread opened low on the screen is scrolled into view clear of what covers the window's
// bottom: the bar, and the docked chat above it. Its reply box and buttons are never under them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, steady, until } from './project.ts'

const CONFIG = `import { defineConfig } from '@bigmistqke/workpad'
import comments from '@bigmistqke/workpad/comments'
import chat from '@bigmistqke/workpad/chat'
export default defineConfig({ plugins: [comments(), chat()] })
`
const filler = 'A paragraph of the page, to take some room.\n\n'.repeat(30)
const PAGE = `# Clear\n\n${filler}The commented words are here at the end.\n\n${filler}`

test('a thread opened near the bottom scrolls clear of the bar and the dock', { timeout: 90000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  proj.cli(
    'append', '--page', 'q', '--type', 'comments:new', '--data',
    JSON.stringify({ quote: 'commented words', before: 'The ', after: ' are here', block: 31, text: 'about these words' }),
  )
  await until('the comment', () => proj.events().find(e => e.type === 'comments:new'))
  await page.goto(proj.url('q'))
  const badge = page.locator('.wp-comment-badge:not([data-detached])')
  await badge.waitFor()

  // the page's chat docked, above the bar
  await page.locator('.wp-chat-window[data-chat=page] [data-wp-dock]').click()
  await page.locator('[data-wp-docked]:popover-open').waitFor({ state: 'visible' })

  const check = async (what: string) => {
    // the badge low on the screen, just above the dock's top
    await page.evaluate(() => {
      const b = document.querySelector<HTMLElement>('.wp-comment-badge:not([data-detached])')!
      const dock = document.querySelector('[data-wp-docked]:popover-open')
      const covered = dock ? innerHeight - dock.getBoundingClientRect().top : 80
      scrollBy(0, b.getBoundingClientRect().top - (innerHeight - covered - 40))
    })
    await badge.click()
    await page.waitForSelector('.wp-thread:not([hidden])')
    await steady('the thread in place', () => page.evaluate(() => document.querySelector('.wp-thread')!.getBoundingClientRect().top))
    const g = await page.evaluate(() => {
      const thread = document.querySelector('.wp-thread')!.getBoundingClientRect()
      const bar = document.getElementById('wp-bar')!.getBoundingClientRect()
      const dock = document.querySelector('[data-wp-docked]:popover-open')
      const d = dock && dock.getClientRects().length ? dock.getBoundingClientRect().top : innerHeight
      return { bottom: thread.bottom, cover: Math.min(bar.top, d) }
    })
    assert.ok(g.bottom <= g.cover - 4, `${what}: the thread ends above what covers the bottom (${g.bottom} vs ${g.cover})`)
    await page.keyboard.press('Escape')
    await page.mouse.click(5, 5)
  }
  await check('docked')
  // undocked: clear of the bar alone
  await page.locator('[data-wp-docked]:popover-open .wp-dock-close').click()
  await until('undocked', async () => (await page.locator('[data-wp-docked]:popover-open').count()) === 0 || null)
  await check('the bar')
  assert.deepEqual(errors, [])
})

test('a comment badge scrolled up under the header goes beneath it', { timeout: 90000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  proj.cli(
    'append', '--page', 'q', '--type', 'comments:new', '--data',
    JSON.stringify({ quote: 'commented words', before: 'The ', after: ' are here', block: 31, text: 'about these words' }),
  )
  await until('the comment', () => proj.events().find(e => e.type === 'comments:new'))
  await page.goto(proj.url('q'))
  await page.locator('.wp-comment-badge:not([data-detached])').waitFor()
  // the badge's middle at the header's middle
  const top = await page.evaluate(() => {
    const badge = document.querySelector('.wp-comment-badge:not([data-detached])')!.getBoundingClientRect()
    const nav = document.querySelector('.wp-nav')!.getBoundingClientRect()
    scrollBy(0, badge.top + badge.height / 2 - (nav.top + nav.height / 2))
    const b = document.querySelector('.wp-comment-badge:not([data-detached])')!.getBoundingClientRect()
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    return { overNav: b.top < nav.bottom, onTop: hit?.closest('.wp-comment-badge') ? 'badge' : hit?.closest('.wp-nav') ? 'header' : hit?.tagName }
  })
  assert.ok(top.overNav, 'the badge is where the header is')
  assert.equal(top.onTop, 'header', 'the header covers it')
  assert.deepEqual(errors, [])
})
