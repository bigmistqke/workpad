// The text's width grows with a wide window: 680px up to a 1200px window, then wider, up to 900px;
// a wide block grows with it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

const PAGE = `# Width\n\nA paragraph of text.\n\n::::grid{cols=2}\n:::item[A]\nOne.\n:::\n:::item[B]\nTwo.\n:::\n::::\n`

test("the text is 680px on a narrow window, wider on a wide one, at most 900px; a wide block grows with it", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { w: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const widths = () =>
    page.evaluate(() => ({
      text: Math.round(document.querySelector('#wp-main > p')!.getBoundingClientRect().width),
      grid: Math.round(document.querySelector('.wp-grid, [class*=grid]')!.getBoundingClientRect().width),
    }))
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto(proj.url('w'))
  await page.locator('#wp-main > p').waitFor()
  const narrow = await widths()
  assert.equal(narrow.text, 680)
  await page.setViewportSize({ width: 1600, height: 900 })
  await becomes(async () => (await widths()).text, 860, 'wider on a 1600px window')
  const wide = await widths()
  assert.ok(wide.grid > narrow.grid, `the grid grew: ${narrow.grid} → ${wide.grid}`)
  await page.setViewportSize({ width: 2400, height: 900 })
  await becomes(async () => (await widths()).text, 900, 'at most 900px')
  assert.deepEqual(errors, [])
})
