// On a wide window the docked window keeps its look (plugins/dock), above the bar at the bottom
// right, and grows up to under the page's header; the page centres itself in the room left of it, so
// the window covers nothing. Undocked, the page is back. On a narrower window the dock floats as it always did.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, steady } from './project.ts'

const filler = Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1} of the page, with some words in it.`).join('\n\n')
const PAGE = `# Pane\n\n${filler}\n\n:::chat{name=talk}\n:::\n`

const geometry = () => {
  const box = (el: Element | null) => {
    const r = el?.getBoundingClientRect()
    return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } : null
  }
  const text = [...document.querySelectorAll('#wp-main > p')].map(p => {
    const range = document.createRange()
    range.selectNodeContents(p)
    return range.getBoundingClientRect()
  })
  return {
    pane: box(document.querySelector('[data-wp-docked]:popover-open')),
    text: { left: Math.min(...text.map(r => r.left)), right: Math.max(...text.map(r => r.right)) },
    nav: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height')) || 0,
    view: { width: document.documentElement.clientWidth, height: innerHeight },
    bar: box(document.querySelector('#wp-bar')),
    toastsLift: document.documentElement.style.getPropertyValue('--wp-dock-top'),
    radius: parseFloat(getComputedStyle(document.querySelector('[data-wp-docked]:popover-open') ?? document.body).borderTopLeftRadius) || 0,
  }
}

for (const wide of [true, false])
  test(
    wide ? 'wide: a docked chat keeps its look and grows up to under the header, the page centred left of it' : 'narrow: the dock floats as before',
    { timeout: 60000 },
    async t => {
      const proj = await project({ pages: { p: PAGE } })
      const { browser: b, page, errors } = await browser()
      t.after(async () => {
        await b.close()
        await proj.close()
      })
      proj.logged(proj.cli('append', '--pad', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'hello' })))
      await page.setViewportSize(wide ? { width: 1600, height: 900 } : { width: 1000, height: 700 })
      await page.goto(proj.url('p'))
      await page.locator('.wp-chat-window[data-chat=talk]').waitFor()
      const before = await steady('the page in place', () => page.evaluate(geometry))
      await page.locator('.wp-chat-window[data-chat=talk] [data-wp-dock]').click()
      await page.locator('[data-wp-docked]:popover-open').waitFor()
      // the pane and the page moving over: measured once both are still, not after a fixed wait
      const g = await steady('the pane in place', () => page.evaluate(geometry))
      const pane = g.pane!
      if (wide) {
        assert.ok(Math.abs(pane.top - (g.nav + 16)) <= 1, `up to under the header ${JSON.stringify([pane.top, g.nav])}`)
        assert.ok(pane.bottom <= g.bar!.top, `above the bar ${JSON.stringify([pane.bottom, g.bar])}`)
        assert.ok(Math.abs(g.bar!.right - pane.right) <= 1, 'the bar under it, at its right')
        const edge = g.view.width - pane.right
        assert.ok(edge >= 16 && edge <= 32, `16px from the right edge, the page's scrollbar besides ${JSON.stringify([pane, g.view])}`)
        assert.ok(g.radius > 0, 'its rounded corners')
        // grown with the window: 448px and half of every pixel past 1240 (of the 1600)
        assert.ok(Math.abs(pane.width - (448 + (1600 - 1240) / 2)) <= 1, `the dock grown with the window ${pane.width}`)
        assert.ok(g.text.right <= pane.left, `the text does not reach the pane ${JSON.stringify([g.text.right, pane.left])}`)
        // the page's text moved left by half the window and its gap: centred in the room left of it
        const shift = before.text.left - g.text.left
        assert.ok(Math.abs(shift - (pane.width + 16) / 2) <= 2, `moved left by half the window and its gap: ${shift}`)
        assert.equal(g.toastsLift, '', 'no height for the toasts to clear')
        // undocked: the page is back
        await page.locator('[data-wp-docked] .wp-dock-close').click()
        await becomes(async () => Math.round((await page.evaluate(geometry)).text.left), Math.round(before.text.left), 'the page back')
      } else {
        assert.ok(pane.height < g.view.height - g.nav - 50, `a floating window: ${pane.height}`)
        assert.ok(pane.bottom < g.view.height - 40, 'above the bar')
        assert.equal(Math.round(g.text.left), Math.round(before.text.left), 'the page where it was')
        assert.notEqual(g.toastsLift, '', 'the toasts clear it')
      }
      assert.deepEqual(errors, [])
    },
  )

test("a question's chat docked has the dock's frame: rounded at every corner, ruled all round", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# Pane\n\n:::form[Which one?]{name=q}\n:radio[one]{name=x} :radio[two]{name=x}\n:::\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.logged(proj.cli('append', '--pad', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'q', text: 'hello' })))
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(`${proj.url('p')}?dock=chat:q`)
  const win = page.locator('[data-wp-docked]:popover-open')
  await win.waitFor()
  const frame = () =>
    win.evaluate(w => {
      const cs = getComputedStyle(w)
      const corners = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius]
      const sides = [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth]
      return { rounded: corners.every(c => parseFloat(c) > 0), ruled: sides.every(s => parseFloat(s) > 0) }
    })
  await becomes(frame, { rounded: true, ruled: true }, "the dock's frame")
  assert.deepEqual(errors, [])
})
