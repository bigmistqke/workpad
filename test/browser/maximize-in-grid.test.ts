// A window inside a block that runs wider than the text (a two-column grid, which is centred with a
// transform): maximized, it fills the view under the page's header as any window does, not the block.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { becomes, browser, project } from './project.ts'

const TALL = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#468"/></svg>'

const PAGE = `# Grid

::::grid{cols=2}
:::item[Today]
::image[The matrix page]{src="shot.svg" compose=window}
:::
:::item[To decide]
::image[The review pane]{src="shot.svg" compose=window}
:::
::::
`

test('maximized: a window in a wide grid fills the view, not the grid', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { g: PAGE } })
  fs.writeFileSync(`${proj.dir}/.workpad/pages/shot.svg`, TALL)
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('g'))
  const win = page.locator('.wp-window', { has: page.locator('.wp-window-title', { hasText: 'The matrix page' }) }).first()
  await win.locator('img').waitFor()
  await win.locator('[data-wp-maximize]').first().click()
  await win.and(page.locator('[data-wp-maximized]')).waitFor()
  const fills = () =>
    win.evaluate(w => {
      const r = w.getBoundingClientRect()
      const nav = document.querySelector('.wp-nav')?.getBoundingClientRect().bottom ?? 0
      return {
        left: Math.round(r.left) === 0,
        width: Math.round(r.width) === document.documentElement.clientWidth,
        top: Math.abs(r.top - nav) <= 1,
        bottom: Math.abs(r.bottom - innerHeight) <= 1,
      }
    })
  await becomes(fills, { left: true, width: true, top: true, bottom: true }, 'the window fills the view under the header')
  assert.deepEqual(errors, [])
})
