// A frame without a `height` is as tall as what it shows: a sketch says its height (a script put at
// its end), a page of this origin is measured by the page, again as either changes; `max-height`
// caps it, what is taller scrolling inside; a written `height` is a fixed frame; in a box that
// shares its room, the box decides.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { becomes, browser, project } from './project.ts'

const BLOCK = (h: number) => `<div id="b" style="height:${h}px;background:#468"></div>`

const PAGE = `# Frames

:::iframe[Tall]
<style>body{margin:8px}</style>
${BLOCK(700)}
<button id="grow" onclick="document.getElementById('b').style.height='900px'">grow</button>
:::

:::iframe[Capped]{max-height=300}
<style>body{margin:8px}</style>
${BLOCK(700)}
:::

:::iframe[Fixed]{height=200 compose=""}
${BLOCK(700)}
:::

::iframe[Page]{src="page.html"}

::::tabs[Box]{height=300}
:::item[A]
:::iframe[In the box]
${BLOCK(700)}
:::
:::
::::
`

test('iframe: as tall as what it shows; max-height caps it; a height is fixed; a box decides', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { f: PAGE } })
  fs.writeFileSync(`${proj.dir}/.workpad/pages/page.html`, `<!doctype html><body style="margin:0">${BLOCK(550)}</body>`)
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1200, height: 900 })
  await page.goto(proj.url('f'))
  const frame = (title: string) => page.locator(`.wp-iframe-frame:has(iframe[title="${title}"])`)
  const height = (title: string) => frame(title).evaluate(f => Math.round(f.getBoundingClientRect().height))
  // 700 and the body's margins, and the button's line
  await becomes(async () => (await height('Tall')) > 716 && (await height('Tall')) < 760, true, 'the sketch as tall as it is')
  const before = await height('Tall')
  await page.frameLocator('iframe[title="Tall"]').locator('#grow').click()
  await becomes(() => height('Tall'), before + 200, 'again as it grows')
  await becomes(() => height('Capped'), 300, 'max-height caps it')
  const scrolls = () =>
    page
      .frameLocator('iframe[title="Capped"]')
      .locator('html')
      .evaluate(h => h.scrollHeight > h.clientHeight)
  await becomes(scrolls, true, 'what is taller scrolls inside it')
  await becomes(() => height('Fixed'), 200, 'a height written is a fixed frame')
  await becomes(() => height('Page'), 550, 'a page of this origin, measured by the page')
  const box = () =>
    page.locator('.wp-tabs-window').evaluate(w => Math.round(w.querySelector(':scope > .wp-window-body')!.getBoundingClientRect().height))
  await becomes(box, 300, 'the box its height')
  await becomes(async () => (await height('In the box')) < 300, true, 'in a box, the box decides')
  assert.deepEqual(errors, [])
})
