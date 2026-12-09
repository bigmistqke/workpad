// The page's frame is marked with `data-wp-frame`, so a stylesheet finds its parts without class names.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const PAGE = '# Session\n\n:::form{name=pick}\nWhich one?\n\n:radio[a]{name=x}\n:radio[b]{name=x}\n:::\n\nFirst line.\n'

test('each part of the frame has its data-wp-frame, and one rule hides them all', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { s: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('s'))
  await until('the bar', () => page.locator('#wp-bar').count())
  const frame = (name: string) => page.locator(`[data-wp-frame="${name}"]`)
  const on = (name: string) => frame(name).evaluateAll(els => els.map(el => el.id || el.className || el.tagName))
  await becomes(() => on('header'), ['wp-nav'])
  await becomes(() => on('bar'), ['wp-bar'])
  await becomes(() => on('outline'), ['wp-outline'])
  await becomes(() => on('gone'), ['wp-frame-gone'])
  await becomes(() => frame('gone').isVisible(), false, 'nothing is gone from the page: not shown')
  await until('a ↘', () => frame('dock-button').count())
  await frame('dock-button').first().click()
  // docked, the chat is the page's content lifted, not the frame: its ↖ and ✕ are
  const docked = page.locator('[data-wp-docked]:popover-open')
  await docked.waitFor()
  await becomes(() => docked.getAttribute('data-wp-frame'), null)
  await becomes(
    () => docked.locator('.wp-dock-goto[data-wp-frame="dock-button"], .wp-dock-close[data-wp-frame="dock-button"]').count(),
    2,
  )
  await becomes(
    () => page.locator('[data-wp-dock]:not([data-wp-frame="dock-button"])').count(),
    0,
    'every ↘ is marked',
  )
  await becomes(() => frame('header').isVisible(), true)
  await becomes(() => frame('bar').isVisible(), true)

  await page.addStyleTag({ content: '[data-wp-frame] { display: none }' })
  await becomes(() => frame('header').isVisible(), false)
  await becomes(() => frame('bar').isVisible(), false)
  await becomes(() => docked.locator('.wp-dock-close').isVisible(), false)
  await becomes(() => frame('dock-button').first().isVisible(), false)
  await becomes(() => page.getByText('First line.').isVisible(), true, 'the content stays')
  assert.deepEqual(errors, [])
})
