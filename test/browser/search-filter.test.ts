// The overview's bar: the search a board's column wide, then Labels ▾ and the layout's select, on
// one row with one gap between them, whatever the number of labels. The labels picked are said on Labels ▾'s button, not as a token in
// the search: `label:<name>` typed is words of the query, as any. Labels ▾'s menu, open through the
// live updates, stays under its button.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

const PAGES = {
  a: '---\nlabels: [design]\n---\n# Page A\n',
  b: '---\nlabels: [chat]\n---\n# Page B\n',
  plain: '# No labels here\n',
}

test('search filter: the bar on one row; labels said on Labels ▾, not in the search; the menu under its button through live updates', { timeout: 60000 }, async t => {
  const proj = await project({ pages: PAGES })
  const { browser: b, page: tab, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await tab.setViewportSize({ width: 1600, height: 800 })
  await tab.goto(proj.url(''))
  const shown = () =>
    tab.$$eval('.wp-board[data-board=state] .wp-board-card', cards =>
      cards.filter(c => (c as HTMLElement).offsetParent !== null).map(c => c.querySelector('.wp-board-title')!.textContent),
    )
  const tokens = () => tab.locator('.wp-board-search-box .wp-board-token').allTextContents()
  const button = '.wp-filter-button[data-wp-filter=labels]'
  const menu = '.wp-filter-menu[data-wp-filter=labels]'
  await becomes(async () => (await shown()).length, 3)

  // the search a column wide, Labels ▾ and the layout's select after it, on one row with one gap
  const boxes = () =>
    tab.$$eval(`.wp-board-search-box, ${button}, .wp-board-view-box`, els =>
      els.map(el => {
        const r = el.getBoundingClientRect()
        return { top: Math.round(r.top), left: r.left, right: r.right }
      }),
    )
  await becomes(async () => new Set((await boxes()).map(b => b.top)).size === 1 && (await boxes()).length === 3, true, 'one row')
  const [search, labels, view] = await boxes()
  assert.equal(Math.round(search!.right - search!.left), 280, 'the search a board column wide')
  assert.equal(Math.round(labels!.left - search!.right), Math.round(view!.left - labels!.right), 'the same gap')

  // a label picked: the button says it, the search has no token
  await tab.click(button)
  await becomes(() => tab.locator(menu).isVisible(), true)
  await tab.locator(`${menu} .wp-filter-row`, { hasText: 'chat' }).hover()
  await tab.locator(`${menu} .wp-filter-row`, { hasText: 'chat' }).locator('.wp-filter-only').click()
  await becomes(shown, ['Page B'])
  await becomes(() => tab.locator(button).textContent(), 'Labels: chat ▾')
  await becomes(tokens, [])
  // the menu stays open; Escape closes it
  await becomes(() => tab.locator(menu).isVisible(), true)
  await tab.keyboard.press('Escape')
  await becomes(() => tab.locator(menu).isVisible(), false)
  await tab.click(button)
  await tab.click(`${menu} button[data-wp-pick=all]`)
  await tab.keyboard.press('Escape')
  await becomes(async () => (await shown()).length, 3)

  // typed: `label:design` and Enter is words of the query, no token
  await tab.click('.wp-board-search')
  await tab.keyboard.type('label:design')
  await tab.keyboard.press('Enter')
  await becomes(tokens, [])
  await becomes(() => tab.inputValue('.wp-board-search'), 'label:design')
  await tab.keyboard.press('Escape')
  await becomes(async () => (await shown()).length, 3)

  // the bar as wide with 12 labels in use as with 2; the menu, open through the live updates, still
  // under its button
  const width = () => tab.locator('.wp-board-bar').evaluate(el => Math.round(el.getBoundingClientRect().width))
  const before = await width()
  await tab.click(button)
  for (let i = 0; i < 10; i++) proj.page(`more-${i}`, `---\nlabels: [label-number-${i}]\n---\n# More ${i}\n`)
  // 12 labels and the No label row
  await becomes(() => tab.locator(`${menu} .wp-filter-row`).count(), 13)
  await becomes(width, before, 'the same width')
  const under = () =>
    tab.evaluate(
      ([button, menu]) => {
        const b = document.querySelector(button!)!.getBoundingClientRect()
        const m = document.querySelector(menu!)!.getBoundingClientRect()
        const open = document.querySelector(menu!)!.matches(':popover-open')
        // under it, or above it where there is no room below
        return open && (m.top >= b.bottom || m.bottom <= b.top) ? true : JSON.stringify({ open, b, m })
      },
      [button, menu],
    )
  await becomes(under, true, 'the menu under its button')
  assert.deepEqual(errors, [])
})
