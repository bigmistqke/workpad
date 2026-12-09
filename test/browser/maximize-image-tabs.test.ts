// A picture in tabs, in a window: maximized, it fits under the window's bar as a picture alone does,
// so nothing scrolls. Its own size is larger than the view.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { becomes, browser, project } from './project.ts'

const TALL = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1300"><rect width="600" height="1300" fill="#468"/></svg>'

const PAGE = `# Pictures

::::tabs[Settings bubble]
:::item[Today]
![today](tall.svg)
:::
:::item[Barbara]
![barbara](tall.svg)
:::
::::

:::window[Alone]
![alone](tall.svg)
:::
`

for (const which of ['Settings bubble', 'Alone'])
  test(`maximized: a tall picture fits the window under its bar, nothing scrolls (${which})`, { timeout: 60000 }, async t => {
    const proj = await project({ pages: { m: PAGE } })
    fs.writeFileSync(`${proj.dir}/.workpad/pages/tall.svg`, TALL)
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('m'))
    const win = page.locator('.wp-window', { has: page.locator(':scope > .wp-window-bar .wp-window-title', { hasText: which }) }).first()
    await win.locator('img').first().waitFor()
    await win.locator('[data-wp-maximize]').first().click()
    await win.and(page.locator('[data-wp-maximized]')).waitFor()
    const fits = () =>
      win.evaluate(w => {
        const body = w.querySelector(':scope > .wp-window-body')!
        const img = [...w.querySelectorAll('img')].find(i => i.getBoundingClientRect().height > 0)!
        const r = img.getBoundingClientRect()
        return {
          scrolls: body.scrollHeight > body.clientHeight + 1,
          inside: r.bottom <= body.getBoundingClientRect().bottom + 1 && r.height > 200,
        }
      })
    await becomes(fits, { scrolls: false, inside: true }, 'the picture fits, large, without a scrollbar')
    assert.deepEqual(errors, [])
  })
