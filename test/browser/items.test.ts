// A grid, tabs and a timeline take their items as `:::item[Title]` containers: a heading in an item
// is its content, a form or a details directly in the block is an item as it is (in a grid the card
// itself, no frame around it), and a tab's anchor comes from its item's label. Content outside an
// item shows, and the page says what is wrong.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

const PAGE = `# Items

::::grid{cols=3}
:::item[Parser :badge[done]]
## A heading in a card
Rewritten.
:::

:::form[Docs :badge[todo]]{name=docs chat=false}
Start on them? :button[Start it]
:::

:::details[Why]
Because.
:::
::::

::::tabs[Two]
:::item[Switch the reads :badge[next]]
### Inside the tab
One.
:::

:::form[Pick]{name=pick chat=false}
- :radio[Yes]{name=a}
- :radio[No]{name=a}
:::
::::

::::timeline
:::item[:when[2026-11-21 10:43] Made a repro]
Text.
:::
::::
`

test('items: cards, a form or a details as a card, tabs from labels, steps; headings are content', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE, wrong: '# Wrong\n\n:::grid\n### Old\nText.\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1300, height: 900 })
  await page.goto(proj.url('p'))
  await page.waitForSelector('.wp-grid')

  // the grid: three cells; the form and the details are cells themselves, not inside a card. A form's
  // badge stands in its bar's marks, at the right, after the title in the bar's text
  const cells = await page.$$eval('.wp-grid > *', els =>
    els.map(e => ({ tag: e.tagName.toLowerCase(), cls: e.className, title: e.querySelector('h3, .wp-form-bar, summary')?.textContent?.trim() })),
  )
  assert.deepEqual(
    cells.map(c => [c.tag, c.title]),
    [
      ['article', 'doneParser'],
      ['form', 'Docstodo'],
      ['details', 'Why'],
    ],
  )
  await becomes(() => page.locator('.wp-card form, .wp-card details').count(), 0, 'no frame in a frame')
  await becomes(
    () => page.locator('.wp-card h2', { hasText: 'A heading in a card' }).count(),
    1,
    "a heading is the card's content",
  )
  // the form is framed as a card, at the card's place: its border all round, no margin
  const framed = await page.$eval('.wp-grid > form', f => {
    const s = getComputedStyle(f)
    const card = getComputedStyle(document.querySelector('.wp-grid > .wp-card')!)
    return {
      // its border, or in the page an inset line, which what sticks in it may lie over
      border: (s.borderLeftWidth !== '0px' && s.borderTopStyle === 'solid') || s.boxShadow.includes('inset'),
      radius: s.borderTopLeftRadius === card.borderTopLeftRadius,
      background: s.backgroundColor === card.backgroundColor,
      margin: s.marginTop,
    }
  })
  assert.deepEqual(framed, { border: true, radius: true, background: true, margin: '0px' })
  // the three cards side by side, the same height
  const boxes = await page.$$eval('.wp-grid > *', els => els.map(e => e.getBoundingClientRect()).map(r => [Math.round(r.top), Math.round(r.height)]))
  assert.equal(new Set(boxes.map(b => b[0])).size, 1, 'one row')

  // tabs: labels from the items, a form's label its tab, its title not shown again in the panel
  const tabs = await page.locator('.wp-tabs-window [role=tab]').allTextContents()
  assert.deepEqual(
    tabs.map(s => s.replace(/\s+/g, ' ').trim()),
    ['nextSwitch the reads', 'Pick'],
  )
  await becomes(
    () => page.$$eval('.wp-tabs-item', panels => panels.map(p => p.id)),
    ['tab:switch-the-reads', 'tab:pick'],
    "the anchor is the label's slug, without the badge that ends it",
  )
  await becomes(() => page.locator('.wp-tabs-item h3', { hasText: 'Inside the tab' }).count(), 1)
  await becomes(() => page.locator('.wp-tabs-item form [data-wp-label]').isVisible(), false)
  // a link to a tab shows it
  await page.goto(proj.url('p') + '#tab:pick')
  await page.waitForFunction(() => getComputedStyle(document.getElementById('tab:pick')!).visibility === 'visible')

  // the timeline: the label is the title, its :when above it
  await becomes(page.locator('.wp-tl-when'), '2026-11-21 10:43')
  await becomes(async () => (await page.locator('.wp-tl-title').textContent())!.trim(), 'Made a repro')

  // nothing wrong on this page; on the other, the old way is told
  const notices = async (p: string) =>
    ((await (await fetch(proj.url('').replace(/\/$/, '') + `/api/wp/render?page=${p}`)).json()) as { notices: string[] }).notices
  assert.deepEqual(await notices('p'), [])
  const wrong = await notices('wrong')
  assert.equal(wrong.length, 1, wrong.join('\n'))
  assert.match(wrong[0], /`:::grid` takes its items as `:::item\[Title\]` containers/)
  await page.goto(proj.url('wrong'))
  await page.waitForSelector('.wp-card')
  await becomes(
    () => page.locator('.wp-card h3', { hasText: 'Old' }).count(),
    1,
    'what is outside an item still shows, as a card',
  )
  assert.deepEqual(errors, [])
})
