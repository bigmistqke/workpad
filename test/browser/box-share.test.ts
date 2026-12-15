// A box with a `height` shares its room (base.css): tabs and a window with a height, a window
// maximized. Text keeps its size; a picture, a frame, a diagram take what it leaves; room passes
// down to a window in the box; a block's own height gives way there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { becomes, browser, project } from './project.ts'

const TALL = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1500"><rect width="600" height="1500" fill="#468"/></svg>'

const PAGE = `# Boxes

::::tabs[Store]{height=340}
:::item[Tall]
![tall](tall.svg)
:::
:::item[With words]
A line above the picture.

![tall](tall.svg)
:::
:::item[Nested]
:::window[Inner]{height=900}
![tall](tall.svg)
:::
:::
::::

:::::tabs[Maximized]
::::item[A]
::iframe[Frame]{src="page.html" height=640}

A paragraph after the frame.

A second one.
::::
:::::

::::window[Diagram]{height=400}
\`\`\`mermaid
graph LR; a --> b
\`\`\`
::::
`

test('a box with a height shares its room: pictures fit, text keeps its size, room passes down', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { m: PAGE } })
  fs.writeFileSync(`${proj.dir}/.workpad/pages/tall.svg`, TALL)
  fs.writeFileSync(`${proj.dir}/.workpad/pages/page.html`, '<!doctype html><p>A page.</p>')
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1200, height: 900 })
  await page.goto(proj.url('m'))
  const store = page.locator('.wp-tabs-window', { has: page.locator('[aria-label="Store"]') })
  await store.locator('img').first().waitFor()
  const fits = () =>
    store.evaluate(w => {
      const body = w.querySelector<HTMLElement>(':scope > .wp-window-body')!
      const item = w.querySelector<HTMLElement>('.wp-tabs-item[data-wp-current]') ?? w.querySelector<HTMLElement>('.wp-tabs-item')!
      const box = body.getBoundingClientRect()
      const pics = [...item.querySelectorAll('img')]
      const imgs = pics.map(i => i.getBoundingClientRect())
      // the picture itself is its box: at its proportions, so its rounded corners are the picture's
      const own = pics.every(
        (i, n) => Math.abs(imgs[n]!.width / imgs[n]!.height - i.naturalWidth / i.naturalHeight) < 0.02 && parseFloat(getComputedStyle(i).borderTopLeftRadius) > 0,
      )
      const p = item.querySelector('p:not(:has(img))')?.getBoundingClientRect()
      return {
        height: Math.round(box.height),
        scrolls: body.scrollHeight > body.clientHeight + 1 || item.scrollHeight > item.clientHeight + 1,
        inside: imgs.every(r => r.height > 100 && r.bottom <= box.bottom + 1 && r.top >= box.top - 1),
        text: p ? p.height > 10 && p.bottom <= imgs[0]!.top + 1 : true,
        own,
      }
    })
  const want = (height: number) => ({ height, scrolls: false, inside: true, text: true, own: true })
  const height = (await fits()).height
  assert.ok(Math.abs(height - 340) < 2, `the box is its height (${height})`)
  await becomes(fits, want(height), 'the tall picture fits the box')
  await store.locator('.wp-tabs-tab').nth(1).click()
  await becomes(fits, want(height), 'the words above it at their size, the picture in what is left')
  await store.locator('.wp-tabs-tab').nth(2).click()
  await becomes(fits, want(height), "a window in the box takes its part: its own height gives way")

  // maximized, a frame with text after it takes what the text leaves (it was 150px)
  const max = page.locator('.wp-tabs-window', { has: page.locator('[aria-label="Maximized"]') })
  await max.locator(':scope > .wp-window-bar [data-wp-maximize]').click()
  await max.and(page.locator('[data-wp-maximized]')).waitFor()
  const frame = () =>
    max.evaluate(w => {
      const f = w.querySelector('.wp-iframe-frame')!.getBoundingClientRect()
      const body = w.querySelector(':scope > .wp-window-body')!
      const last = [...w.querySelectorAll('.wp-tabs-item p')].at(-1)!.getBoundingClientRect()
      return { big: f.height > 500, textBelow: last.top >= f.bottom, scrolls: body.scrollHeight > body.clientHeight + 1 }
    })
  await becomes(frame, { big: true, textBelow: true, scrolls: false }, 'the frame fills what the text leaves')
  await page.keyboard.press('Escape')

  // a diagram fills its box: drawn as vectors, it grows to the box
  const diagram = page.locator('.wp-window', { has: page.locator('.wp-window-title', { hasText: 'Diagram' }) })
  const svg = () =>
    diagram.evaluate(w => {
      const s = w.querySelector('.wp-diagram svg')!.getBoundingClientRect()
      const body = w.querySelector(':scope > .wp-window-body')!.getBoundingClientRect()
      return { fills: s.height > body.height * 0.6 || s.width > body.width * 0.9, inside: s.bottom <= body.bottom + 1 }
    })
  await becomes(svg, { fills: true, inside: true }, 'the diagram fills its box')
  assert.deepEqual(errors, [])
})
