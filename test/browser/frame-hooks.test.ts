// The page's frame is marked with `data-wp-frame`, so a stylesheet finds its parts without class names.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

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
  assert.deepEqual(await on('header'), ['wp-nav'])
  assert.deepEqual(await on('bar'), ['wp-bar'])
  assert.deepEqual(await on('outline'), ['wp-outline'])
  assert.deepEqual(await on('gone'), ['wp-frame-gone'])
  assert.equal(await frame('gone').isVisible(), false, 'nothing is gone from the page: not shown')
  await until('a ↘', () => frame('dock-button').count())
  await frame('dock-button').first().click()
  // docked, the chat is the page's content lifted, not the frame: its ↖ and ✕ are
  const docked = page.locator('[data-wp-docked]:popover-open')
  await docked.waitFor()
  assert.equal(await docked.getAttribute('data-wp-frame'), null)
  assert.equal(await docked.locator('.wp-dock-goto[data-wp-frame="dock-button"], .wp-dock-close[data-wp-frame="dock-button"]').count(), 2)
  assert.equal(
    await page.locator('[data-wp-dock]:not([data-wp-frame="dock-button"])').count(),
    0,
    'every ↘ is marked',
  )
  assert.ok(await frame('header').isVisible())
  assert.ok(await frame('bar').isVisible())

  await page.addStyleTag({ content: '[data-wp-frame] { display: none }' })
  assert.equal(await frame('header').isVisible(), false)
  assert.equal(await frame('bar').isVisible(), false)
  assert.equal(await docked.locator('.wp-dock-close').isVisible(), false)
  assert.equal(await frame('dock-button').first().isVisible(), false)
  assert.ok(await page.getByText('First line.').isVisible(), 'the content stays')
  assert.deepEqual(errors, [])
})
