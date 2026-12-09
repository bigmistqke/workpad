// Going to an open question (the bar's pill) puts the keyboard on its first field, to answer it:
// never on a button, which Space (to scroll on) or Enter would press, sending an answer the reader
// never chose.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, still, until } from './project.ts'

test('the questions pill never puts the keyboard on a button: Space after it sends nothing', { timeout: 60000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({
    pages: { p: `# P\n\n${filler}:::form[Drop it?]{name=drop}\n:button[Yes, drop it]\n:::\n\n${filler}` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const form = page.locator('form[name=drop]')
  await until('open', () => form.getAttribute('data-wp-open').then(v => v != null || null))
  await page.locator('#wp-bar [data-pill=questions]').click()
  await until('in view', async () => {
    const box = await form.boundingBox()
    return box && box.y >= 0 && box.y < 800 ? true : null
  })
  await becomes(
    () => page.evaluate(() => !!document.activeElement?.closest('form[name=drop]') && document.activeElement instanceof HTMLButtonElement),
    false,
    'the button has no focus',
  )
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  await still()
  assert.deepEqual(
    proj.events().filter(e => e.type === 'drop'),
    [],
    'no answer sent',
  )
  assert.deepEqual(errors, [])
})
