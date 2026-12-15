// The overview's label filter written in the search: Labels ▾ opens a menu of the labels in use, a
// label picked there shows as a `label:` token inside the search field and narrows the board, its ×
// takes it off; `label:<name>` typed and Enter makes the token, Backspace in an empty field takes
// it off. The bar is one row as wide as the board allows, whatever the number of labels.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

const PAGES = {
  a: '---\nlabels: [design]\n---\n# Page A\n',
  b: '---\nlabels: [chat]\n---\n# Page B\n',
  plain: '# No labels here\n',
}

test('search filter: Labels ▾ and typed label: make a token in the search; × and Backspace take it off; the bar keeps its width', { timeout: 60000 }, async t => {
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
  await becomes(async () => (await shown()).length, 3)

  // the search, Labels ▾ and the switch on one row
  const tops = () =>
    tab.$$eval('.wp-board-search-box, .wp-label-menu-button, .wp-board-switch', els =>
      els.map(el => Math.round(el.getBoundingClientRect().top)),
    )
  await becomes(async () => new Set(await tops()).size === 1 && (await tops()).length === 3, true, 'one row')

  // Labels ▾: a menu of the labels in use; one picked is a token in the search and filters the board
  await tab.click('.wp-label-menu-button')
  await becomes(() => tab.locator('.wp-label-menu').isVisible(), true)
  await tab.click('.wp-label-menu button[data-wp-filter=chat]')
  await becomes(() => tab.getAttribute('.wp-label-menu button[data-wp-filter=chat]', 'aria-pressed'), 'true')
  await becomes(tokens, ['label:chat×'])
  await becomes(shown, ['Page B'])
  await becomes(() => new URL(tab.url()).searchParams.get('label'), 'chat')
  // the menu stays open; Escape closes it
  await becomes(() => tab.locator('.wp-label-menu').isVisible(), true)
  await tab.keyboard.press('Escape')
  await becomes(() => tab.locator('.wp-label-menu').isVisible(), false)

  // × on the token: unfiltered
  await tab.click('.wp-board-token button[aria-label]')
  await becomes(tokens, [])
  await becomes(async () => (await shown()).length, 3)

  // typed: `label:design` and Enter is a token, the text gone from the field
  await tab.click('.wp-board-search')
  await tab.keyboard.type('label:design')
  await tab.keyboard.press('Enter')
  await becomes(tokens, ['label:design×'])
  await becomes(() => tab.inputValue('.wp-board-search'), '')
  await becomes(shown, ['Page A'])
  // Backspace in the empty field: the token gone
  await tab.keyboard.press('Backspace')
  await becomes(tokens, [])
  await becomes(async () => (await shown()).length, 3)

  // the bar as wide with 12 labels in use as with 2; the menu, open through the live updates, still
  // under its button
  const width = () => tab.locator('.wp-board-bar').evaluate(el => Math.round(el.getBoundingClientRect().width))
  const before = await width()
  await tab.click('.wp-label-menu-button')
  for (let i = 0; i < 10; i++) proj.page(`more-${i}`, `---\nlabels: [label-number-${i}]\n---\n# More ${i}\n`)
  await becomes(() => tab.locator('.wp-label-menu button').count(), 12)
  await becomes(width, before, 'the same width')
  const under = () =>
    tab.evaluate(() => {
      const button = document.querySelector('.wp-label-menu-button')!.getBoundingClientRect()
      const menu = document.querySelector('.wp-label-menu')!.getBoundingClientRect()
      const open = document.querySelector('.wp-label-menu')!.matches(':popover-open')
      return open && menu.top >= button.bottom && Math.round(menu.right) === Math.round(button.right)
        ? true
        : JSON.stringify({ open, button, menu, style: document.querySelector('.wp-label-menu')!.getAttribute('style') })
    })
  await becomes(under, true, 'the menu under its button')
  assert.deepEqual(errors, [])
})
