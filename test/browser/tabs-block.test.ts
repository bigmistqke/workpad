// Tabs: one item at a time in a window, its tabs, ‹ › and ← → between them; ARIA's tabs; the pane
// as tall as the item showing, or, with `same-height`, as tall as the tallest; the item showing stays
// when the page updates, and switching is not a change to the page; a row too long for the header
// scrolls, never the page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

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
  'tabs: titles or numbers; ARIA; buttons, tabs and arrows; the height of the item showing; kept across an update, not new',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { s: PAGE() } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('s'))
    const [ab, five] = [page.locator('.wp-tabs-window').nth(0), page.locator('.wp-tabs-window').nth(1)]
    await ab.waitFor()
    const showing = (win: typeof ab) =>
      win.evaluate(w =>
        [...w.querySelectorAll<HTMLElement>('.wp-tabs-item')]
          .filter(i => !i.hasAttribute('hidden') && getComputedStyle(i).visibility === 'visible')
          .map(i => i.textContent!.trim().split('\n')[0].replace(/\s+/g, ' ')),
      )
    const labels = (win: typeof ab) => win.locator('[role=tab]').allTextContents().then(x => x.map(s => s.trim()))
    const selected = (win: typeof ab) =>
      win.evaluate(w => [...w.querySelectorAll('[role=tab]')].map(t => t.getAttribute('aria-selected')).indexOf('true'))

    // always tabs: a title, or an untitled item's number
    await becomes(() => labels(ab), ['A', 'B'])
    await becomes(() => labels(five), ['One', 'Two', 'Three', '4', 'Five'])
    // ARIA's tabs: a tablist named by the label, each tab controlling its panel, which it labels
    await becomes(() => ab.locator('[role=tablist]').getAttribute('aria-label'), 'A or B')
    const wiring = await five.evaluate(w =>
      [...w.querySelectorAll('[role=tab]')].map(t => {
        const panel = document.getElementById(t.getAttribute('aria-controls')!)
        return [panel?.getAttribute('role'), panel?.getAttribute('aria-labelledby') === t.id]
      }),
    )
    assert.deepEqual(wiring, Array(5).fill(['tabpanel', true]))
    await becomes(() => showing(ab), ['Short.'])
    await becomes(() => selected(ab), 0)

    // the pane is as tall as the item showing
    const pane = () => ab.locator('.wp-tabs').evaluate(e => e.getBoundingClientRect().height)
    const item = (i: number) => ab.locator('.wp-tabs-item').nth(i).evaluate(e => e.getBoundingClientRect().height)
    const short = await pane()
    await becomes(() => item(0), short)
    await ab.locator('[role=tab]', { hasText: 'B' }).click()
    await becomes(() => showing(ab), ['Much longer.'])
    await becomes(() => selected(ab), 1)
    const long = await pane()
    await becomes(() => item(1), long)
    assert.ok(long > short, `taller with the longer item: ${short} → ${long}`)

    // the buttons, the edges, and the arrows once it has the focus
    await five.locator('[data-tabs=next]').click()
    await five.locator('[data-tabs=next]').click()
    await becomes(() => selected(five), 2)
    await five.locator('.wp-tabs').click()
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    await becomes(() => showing(five), ['5'], 'stops at the last')
    await becomes(() => five.getAttribute('data-wp-last'), '')
    // on a tab, the arrows move the focus with it, and only the tab showing is in the tab order
    await five.locator('[role=tab]', { hasText: 'Five' }).focus()
    await page.keyboard.press('ArrowLeft')
    await becomes(() => showing(five), ['4'])
    await becomes(() => page.evaluate(() => document.activeElement?.textContent?.trim()), '4')
    await becomes(
      () => five.evaluate(w => [...w.querySelectorAll<HTMLElement>('[role=tab]')].map(t => t.tabIndex)),
      [-1, -1, -1, 0, -1],
    )

    // the agent edits the page: each keeps its item, and neither is new
    await five.locator('[role=tab]', { hasText: 'Five' }).click()
    proj.page('s', PAGE('\nA new paragraph.\n'))
    await page.waitForSelector('text=A new paragraph.')
    await becomes(() => showing(ab), ['Much longer.'])
    await becomes(() => showing(five), ['5'])
    await becomes(() => page.locator('.wp-tabs-window.wp-new, .wp-new .wp-tabs-window').count(), 0)

    // an item added before it: the same item still shows (by its title), not the same place
    proj.page('s', PAGE('\nA new paragraph.\n').replace(':::item[One]\n1', ':::item[Zero]\n0\n:::\n:::item[One]\n1'))
    await page.waitForSelector('text=Zero', { state: 'attached' })
    await becomes(() => selected(five), 5)
    await becomes(() => showing(five), ['5'])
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
  const bar = await page.locator('.wp-tabs-window > .wp-window-bar').boundingBox()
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
  await becomes(() => page.evaluate(() => scrollY), 0, 'the page did not scroll')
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
  await page.waitForSelector('.wp-tabs-item .wp-grid')
  const { pane, cards } = await page.evaluate(() => {
    const r = (e: Element) => e.getBoundingClientRect()
    const item = document.querySelector('.wp-tabs-item')!
    return {
      pane: { left: r(item).left, right: r(item).right },
      cards: [...document.querySelectorAll('.wp-tabs-item .wp-card')].map(c => ({ left: r(c).left, right: r(c).right })),
    }
  })
  assert.equal(cards.length, 3)
  for (const c of cards) assert.ok(c.left >= pane.left - 1 && c.right <= pane.right + 1, `a card ${JSON.stringify(c)} outside the pane ${JSON.stringify(pane)}`)
  assert.equal(new Set(cards.map(c => Math.round(c.left))).size, 3, 'three columns, side by side')
  assert.deepEqual(errors, [])
})

const LONG = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the long item.`).join('\n\n')
const FILLER = (n: number) => Array.from({ length: n }, (_, i) => `After ${i}.`).join('\n\n')
const SHORT_LONG = ({ attr = '', after = 40, more = '' } = {}) =>
  `# Keep\n\n${FILLER(10)}\n\n::::tabs[Short or long]${attr}\n:::item[Short]\nOne line.\n:::\n\n:::item[Long]\n${LONG}${more}\n:::\n::::\n\n${FILLER(after)}\n`

test('tabs: the pane follows the item showing, across a switch and an update', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: SHORT_LONG() } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 600 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-tabs-window')
  // the browser's script has taken the tabs over
  await page.locator('.wp-tabs-window[data-wp-tab]').waitFor()
  const tab = (name: string) => win.locator('[role=tab]', { hasText: name })
  const pane = () => win.locator('.wp-tabs').evaluate(e => e.getBoundingClientRect().height)

  // short to long and back: the pane grows and shrinks with the item
  const short = await pane()
  await tab('Long').click()
  await becomes(async () => (await pane()) > short * 5, true, 'the pane grew to the long item')
  await tab('Short').click()
  await becomes(pane, short, 'and shrank back')

  // the item showing grows with the page's update: the pane grows with it
  await tab('Long').click()
  const before = await pane()
  proj.page('p', SHORT_LONG({ more: '\n\nOne line more.\n\nAnd another.' }))
  await page.waitForSelector('text=And another.')
  await becomes(async () => (await pane()) > before, true, 'the pane grew with the item')
  assert.deepEqual(errors, [])
})

test('tabs{same-height}: the items laid over each other, as tall as the tallest; a switch moves nothing', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: SHORT_LONG({ attr: '{same-height}' }) } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 600 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-tabs-window')
  await win.waitFor()
  const pane = () => win.locator('.wp-tabs').evaluate(e => e.getBoundingClientRect().height)
  const tall = await pane()
  const longest = await win.locator('.wp-tabs-item').nth(1).evaluate(e => e.getBoundingClientRect().height)
  assert.equal(tall, longest, 'as tall as the long item, the short one showing')
  await page.evaluate(() => scrollTo({ top: 300, behavior: 'instant' }))
  await win.locator('[role=tab]', { hasText: 'Long' }).click()
  await becomes(pane, tall)
  await becomes(() => page.evaluate(() => scrollY), 300, 'the page did not scroll')
  // workpad check knows the attribute
  const checked = proj.run(['check', 'p'])
  assert.doesNotMatch(checked.stdout + checked.stderr, /same-height/)
  assert.deepEqual(errors, [])
})
