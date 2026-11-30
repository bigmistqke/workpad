// Tabs: one item at a time in a window, its tabs, ‹ › and ← → between them; ARIA's tabs; the pane
// keeps its height; the item showing stays when the page updates, and switching is not a change to
// the page; a row too long for the header scrolls, never the page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project } from './project.ts'

const PAGE = (extra = '') => `# Tabs

::::tabs[A or B]
:::item[A]
Short.
:::

:::item[B]
Much longer.

With a second paragraph.

And a third.
:::
::::

::::tabs[Five]
:::item[One]
1
:::
:::item[Two]
2
:::
:::item[Three]
3
:::
:::item
4
:::
:::item[Five]
5
:::
::::
${extra}`

test(
  'tabs: titles or numbers; ARIA; buttons, tabs and arrows; the same height; kept across an update, not new',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { s: PAGE() } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('s'))
    const [ab, five] = [page.locator('.wb-tabs-window').nth(0), page.locator('.wb-tabs-window').nth(1)]
    await ab.waitFor()
    const showing = (win: typeof ab) =>
      win.evaluate(w =>
        [...w.querySelectorAll<HTMLElement>('.wb-tabs-item')]
          .filter(i => getComputedStyle(i).visibility === 'visible')
          .map(i => i.textContent!.trim().split('\n')[0].replace(/\s+/g, ' ')),
      )
    const labels = (win: typeof ab) => win.locator('[role=tab]').allTextContents().then(x => x.map(s => s.trim()))
    const selected = (win: typeof ab) =>
      win.evaluate(w => [...w.querySelectorAll('[role=tab]')].map(t => t.getAttribute('aria-selected')).indexOf('true'))

    // always tabs: a title, or an untitled item's number
    assert.deepEqual(await labels(ab), ['A', 'B'])
    assert.deepEqual(await labels(five), ['One', 'Two', 'Three', '4', 'Five'])
    // ARIA's tabs: a tablist named by the label, each tab controlling its panel, which it labels
    assert.equal(await ab.locator('[role=tablist]').getAttribute('aria-label'), 'A or B')
    const wiring = await five.evaluate(w =>
      [...w.querySelectorAll('[role=tab]')].map(t => {
        const panel = document.getElementById(t.getAttribute('aria-controls')!)
        return [panel?.getAttribute('role'), panel?.getAttribute('aria-labelledby') === t.id]
      }),
    )
    assert.deepEqual(wiring, Array(5).fill(['tabpanel', true]))
    assert.deepEqual(await showing(ab), ['Short.'])
    assert.equal(await selected(ab), 0)

    // the pane is as tall as its tallest item, whichever shows
    const tall = (await ab.locator('.wb-tabs').boundingBox())!.height
    await ab.locator('[role=tab]', { hasText: 'B' }).click()
    assert.deepEqual(await showing(ab), ['Much longer.'])
    assert.equal(await selected(ab), 1)
    assert.equal((await ab.locator('.wb-tabs').boundingBox())!.height, tall)

    // the buttons, the edges, and the arrows once it has the focus
    await five.locator('[data-tabs=next]').click()
    await five.locator('[data-tabs=next]').click()
    assert.equal(await selected(five), 2)
    await five.locator('.wb-tabs').click()
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    assert.deepEqual(await showing(five), ['5'], 'stops at the last')
    assert.equal(await five.getAttribute('data-wb-last'), '')
    // on a tab, the arrows move the focus with it, and only the tab showing is in the tab order
    await five.locator('[role=tab]', { hasText: 'Five' }).focus()
    await page.keyboard.press('ArrowLeft')
    assert.deepEqual(await showing(five), ['4'])
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), '4')
    assert.deepEqual(
      await five.evaluate(w => [...w.querySelectorAll<HTMLElement>('[role=tab]')].map(t => t.tabIndex)),
      [-1, -1, -1, 0, -1],
    )

    // the agent edits the page: each keeps its item, and neither is new
    await five.locator('[role=tab]', { hasText: 'Five' }).click()
    proj.page('s', PAGE('\nA new paragraph.\n'))
    await page.waitForSelector('text=A new paragraph.')
    assert.deepEqual(await showing(ab), ['Much longer.'])
    assert.deepEqual(await showing(five), ['5'])
    assert.equal(await page.locator('.wb-tabs-window.wb-new, .wb-new .wb-tabs-window').count(), 0)

    // an item added before it: the same item still shows (by its title), not the same place
    proj.page('s', PAGE('\nA new paragraph.\n').replace(':::item[One]\n1', ':::item[Zero]\n0\n:::\n:::item[One]\n1'))
    await page.waitForSelector('text=Zero', { state: 'attached' })
    assert.equal(await selected(five), 5)
    assert.deepEqual(await showing(five), ['5'])
    assert.deepEqual(errors, [])
  },
)

test('tabs: a row too long for the header scrolls sideways, to the tab showing; the page stays', { timeout: 60000 }, async t => {
  const many = Array.from({ length: 14 }, (_, i) => `:::item[Version number ${i + 1}]\nText ${i + 1}.\n:::`).join('\n\n')
  const filler = Array.from({ length: 40 }, (_, i) => `Para ${i}.`).join('\n\n')
  const proj = await project({ pages: { p: `# Many\n\n::::tabs[Versions]\n${many}\n::::\n\n${filler}\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 700 })
  await page.goto(proj.url('p'))
  const row = page.locator('[role=tablist]')
  await row.waitFor()
  const fits = await row.evaluate(r => r.scrollWidth <= r.clientWidth)
  assert.equal(fits, false, 'too many to fit: the row overflows')
  // inside the window's bar, not past it
  const bar = await page.locator('.wb-window-bar').boundingBox()
  const box = await row.boundingBox()
  assert.ok(box!.x + box!.width <= bar!.x + bar!.width + 1, 'the row stays in the bar')
  // to the last: the row scrolls it into view, the page doesn't move
  await page.evaluate(() => scrollTo(0, 0))
  for (let i = 0; i < 13; i++) await page.locator('[data-tabs=next]').click()
  const inRow = await page.evaluate(() => {
    const r = document.querySelector('[role=tablist]')!.getBoundingClientRect()
    const t = document.querySelector('[role=tab][aria-selected=true]')!.getBoundingClientRect()
    return t.left >= r.left - 1 && t.right <= r.right + 1
  })
  assert.ok(inRow, 'the tab showing is in view in its row')
  assert.equal(await page.evaluate(() => scrollY), 0, 'the page did not scroll')
  assert.deepEqual(errors, [])
})

test('a grid in a tab keeps to the pane, as in any container, not to the page', { timeout: 60000 }, async t => {
  const page_ = `# Grid in tabs\n\n::::::tabs[Views]\n:::::item[Side by side]\n::::grid{cols=3}\n:::item[One]\nA.\n:::\n\n:::item[Two]\nB.\n:::\n\n:::item[Three]\nC.\n:::\n::::\n:::::\n\n:::item[Other]\nText.\n:::\n::::::\n`
  const proj = await project({ pages: { p: page_ } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1300, height: 900 })
  await page.goto(proj.url('p'))
  await page.waitForSelector('.wb-tabs-item .wb-grid')
  const { pane, cards } = await page.evaluate(() => {
    const r = (e: Element) => e.getBoundingClientRect()
    const item = document.querySelector('.wb-tabs-item')!
    return {
      pane: { left: r(item).left, right: r(item).right },
      cards: [...document.querySelectorAll('.wb-tabs-item .wb-card')].map(c => ({ left: r(c).left, right: r(c).right })),
    }
  })
  assert.equal(cards.length, 3)
  for (const c of cards) assert.ok(c.left >= pane.left - 1 && c.right <= pane.right + 1, `a card ${JSON.stringify(c)} outside the pane ${JSON.stringify(pane)}`)
  assert.equal(new Set(cards.map(c => Math.round(c.left))).size, 3, 'three columns, side by side')
  assert.deepEqual(errors, [])
})
