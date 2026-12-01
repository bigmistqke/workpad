// Forms as cards in a grid: a short card stretched to its row's tallest keeps its content packed at
// the top, the room left below it, not spread between its parts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project } from './project.ts'

const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long card.`).join('\n\n')

test('a short form card in a tall row: its content at the top, the room below', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      p: `# Cards\n\n::::grid{cols=2}\n:::form[Short]{name=short}\nOne line.\n\n:button[Go]\n:::\n\n:::form[Tall]{name=tall}\n${LONG}\n\n:button[Go]\n:::\n::::\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1100, height: 900 })
  await page.goto(proj.url('p'))
  await page.waitForSelector('form[name=short] button')
  const m = await page.$eval('form[name=short]', form => {
    const card = form.getBoundingClientRect()
    const tall = document.querySelector('form[name=tall]')!.getBoundingClientRect()
    const button = form.querySelector('button')!.getBoundingClientRect()
    const title = form.querySelector('.wp-form-title')!.getBoundingClientRect()
    return { cardHeight: card.height, tallHeight: tall.height, titleToButton: button.top - title.bottom, below: card.bottom - button.bottom }
  })
  assert.ok(Math.abs(m.cardHeight - m.tallHeight) <= 1, 'the short card is as tall as its row')
  assert.ok(m.titleToButton < 150, `its button follows its text (${m.titleToButton}px below the title), not pushed down`)
  assert.ok(m.below > 200, `the room is below its content (${m.below}px)`)
  assert.deepEqual(errors, [])
})
