// Forms as cards in a grid: a short card stretched to its row's tallest keeps its content packed at
// the top, the room left below it, not spread between its parts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project } from './project.ts'

const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long card.`).join('\n\n')

test('a short form card in a tall row: as tall as its own content, not stretched to the row', { timeout: 60000 }, async t => {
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
    const title = form.querySelector('.wp-form-bar')!.getBoundingClientRect()
    return { cardHeight: card.height, tallHeight: tall.height, top: card.top - tall.top, titleToButton: button.top - title.bottom }
  })
  assert.ok(m.cardHeight < m.tallHeight - 200, `the short card keeps its own height (${m.cardHeight}px beside ${m.tallHeight}px)`)
  assert.ok(Math.abs(m.top) <= 1, 'both start at the top of their row')
  assert.ok(m.titleToButton < 150, `its button follows its text (${m.titleToButton}px below the title), not pushed down`)
  assert.deepEqual(errors, [])
})
