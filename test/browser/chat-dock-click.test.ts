// Shift over a chat's message background makes it the dock's handle: the ↘ lights instead of the focus
// button, as the key is pressed or let go; a Shift-click there docks the chat.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

test('Shift-click on a chat background docks it; the ↘ lights while Shift is held', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${'Some text.\n\n'.repeat(10)}:::chat{name=talk}\n:::\n` } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 3; i++)
    proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: `Message ${i}.` }))
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('messages', async () => ((await win.locator('.wp-chat-message').count()) === 3 ? true : null))
  const colour = (sel: string) => win.locator(sel).first().evaluate(el => getComputedStyle(el).color)
  const focusBtn = '[data-wp-chat-focus]'
  const dockBtn = '[data-wp-chat-dock]'
  const list = win.locator('.wp-chat-home .wp-chat-messages')
  const box = (await list.boundingBox())!
  const spot = { x: box.x + box.width - 6, y: box.y + box.height - 4 }
  const muted = await colour(focusBtn)
  await page.mouse.move(spot.x, spot.y)
  await page.mouse.move(spot.x - 1, spot.y)
  await until('focus button lit', async () => ((await colour(focusBtn)) !== muted ? true : null))
  const lit = await colour(focusBtn)
  assert.equal(await colour(dockBtn), muted, 'the dock icon is muted')

  await page.keyboard.down('Shift')
  await until('dock icon lit', async () => ((await colour(dockBtn)) === lit ? true : null))
  assert.equal(await colour(focusBtn), muted, 'the focus icon is muted')
  await page.keyboard.up('Shift')
  await until('focus icon lit again', async () => ((await colour(focusBtn)) === lit ? true : null))
  assert.equal(await colour(dockBtn), muted)

  await page.keyboard.down('Shift')
  await page.mouse.click(spot.x, spot.y)
  await page.keyboard.up('Shift')
  await until('docked', async () => (await win.evaluate(w => w.hasAttribute('data-wp-docked'))) || null)
  assert.equal(await win.evaluate(w => w.hasAttribute('data-wp-focus')), false)
})
