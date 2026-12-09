// A sketch inside tabs, in a window: maximized, the frame fills the window under the bar and none of
// the item's other content shows under it; restored, it has its set height again. A plain sketch
// (no tabs) does the same.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

const PAGE = `# Maximize

:::::tabs[Versions]
::::item[A]
:::iframe{height=200}
<p>Alpha</p>
:::

Text after the sketch.

- a bullet
::::

::::item[B]
:::iframe{height=200}
<p>Beta</p>
:::

Text after the sketch.
::::
:::::

:::iframe[Plain]{height=200 compose=window}
<p>Plain</p>
:::
`

test('maximized: a sketch in tabs fills the window under the bar, and is its set height again after', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { m: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('m'))
  const tabs = page.locator('.wp-tabs-window')
  await tabs.waitFor()
  const frame = tabs.locator('.wp-tabs-item:first-child .wp-iframe-frame')
  const h = () => frame.evaluate(f => Math.round(f.getBoundingClientRect().height))
  const before = await h()
  assert.equal(before, 200)
  await tabs.locator('[data-wp-maximize]').first().click()
  await page.locator('.wp-tabs-window[data-wp-maximized]').waitFor()
  const vh = page.viewportSize()!.height
  const nav = await page.evaluate(() => document.querySelector('nav, header')?.getBoundingClientRect().bottom ?? 0)
  const winTop = await tabs.evaluate(w => w.getBoundingClientRect().top)
  assert.ok(Math.abs(winTop - nav) <= 2, `the window ${winTop} sits under the header ${nav}`)
  const frameBox = await frame.evaluate(f => f.getBoundingClientRect().height)
  assert.ok(frameBox > 200 + 100, `the frame grew: ${frameBox}`)
  // the item's text keeps its size, under the frame, and all of it ends at the bottom of the window
  const text = await tabs.locator('.wp-tabs-item:first-child p').last().evaluate(p => ({
    bottom: p.getBoundingClientRect().bottom,
    size: getComputedStyle(p).fontSize,
  }))
  assert.ok(text.bottom <= vh + 1, `the text ${text.bottom} is within the window ${vh}`)
  const fb = await frame.evaluate(f => f.getBoundingClientRect().bottom)
  assert.ok(fb <= text.bottom, 'the frame is above the text')
  await tabs.locator('[data-wp-maximize]').first().click()
  await becomes(h, 200, 'restored')

  const plain = page.locator('#wp-main > .wp-window > .wp-window-body > .wp-iframe-frame')
  const win = page.locator('#wp-main > .wp-window:has(> .wp-window-body > .wp-iframe-frame)')
  await becomes(() => win.count(), 1, 'the plain sketch is in a window')
  {
    await win.locator('[data-wp-maximize]').first().click()
    const pb = await plain.evaluate(f => Math.round(f.getBoundingClientRect().bottom))
    assert.ok(Math.abs(pb - vh) <= 1, `plain frame bottom ${pb} reaches ${vh}`)
    await win.locator('[data-wp-maximize]').first().click()
    await becomes(() => plain.evaluate(f => Math.round(f.getBoundingClientRect().height)), 200)
  }
  assert.deepEqual(errors, [])
})
