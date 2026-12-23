// The columns block: a window per item, side by side at the block's width; the row runs out of the
// text to the page's width and scrolls sideways when wider; without a `height` it is as tall as
// its cards; with one, that is the row's box, and a column taller scrolls itself, its bar staying on
// top; a form in it is the column itself, and folds and answers as anywhere. `width=` sets the width. With WORKPAD_COLUMNS_SHOT set, a
// screenshot of the page there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, folded, project, until } from './project.ts'

const TALL = Array.from({ length: 40 }, (_, i) => `- Follow-up note ${i + 1}`).join('\n')

const PAGE = `# Follow-ups

A column per follow-up, side by side, wider than the text.

::::columns
:::item[Short :badge[done]]
One line.
:::

:::item[Tall :badge[active]]
${TALL}
:::

:::form[Ship the docs?]{name=ship}
Do we ship them this week?

- :radio[This week]{name=when recommended}
- :radio[Next week]{name=when}

:button[Decide]
:::

:::item[Later]
Parked for now.
:::

::::

The page goes on.

::::columns{width=200 height=150}
:::item[Narrow]
${TALL}
:::

:::item[Other]
Two.
:::
::::
`

test('columns: side by side, scrolled sideways, each scrolling itself; a form is one; width and height', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1200, height: 900 })
  await page.goto(proj.url('p'))
  await until('open', () => page.locator('form[name=ship][data-wp-open]').count())
  const rows = page.locator('.wp-columns-block')
  const row = rows.nth(0)

  // side by side at the default width, tops level, the form one of them
  const cols = await row.evaluate(r =>
    [...r.children].map(c => {
      const b = c.getBoundingClientRect()
      return { tag: c.tagName.toLowerCase(), left: b.left, top: b.top, width: b.width, title: c.querySelector('.wp-window-title')?.textContent?.trim() }
    }),
  )
  assert.equal(cols.length, 4)
  assert.equal(cols[2].tag, 'form', 'the form is a column itself')
  for (const c of cols) assert.ok(Math.abs(c.width - 300) < 1, `300px wide (${c.width})`)
  for (const [i, c] of cols.entries()) {
    assert.ok(Math.abs(c.top - cols[0].top) < 1, 'their tops level')
    if (i) assert.ok(c.left > cols[i - 1].left + 300, 'each to the right of the one before')
  }
  assert.match(cols[0].title ?? '', /Short/, 'an item titled by its label, in its bar')

  // the row runs wider than the text, up to the page's width, and scrolls sideways
  const m = await row.evaluate(r => {
    const text = document.querySelector('#wp-main > p')!.getBoundingClientRect()
    const box = r.getBoundingClientRect()
    return { left: box.left, right: box.right, textWidth: text.width, scrollWidth: r.scrollWidth, clientWidth: r.clientWidth }
  })
  assert.ok(m.right - m.left > m.textWidth + 100, `wider than the text (${m.right - m.left} beside ${m.textWidth})`)
  assert.ok(m.left >= 0 && m.right <= 1200, 'within the window')
  assert.ok(m.scrollWidth > m.clientWidth, 'its columns wider than it: it scrolls')
  await row.evaluate(r => (r.scrollLeft = 40))
  await becomes(() => row.evaluate(r => r.scrollLeft), 40, 'scrolled sideways')
  await row.evaluate(r => (r.scrollLeft = 0))

  // without a height, the row is as tall as its cards: the tall column whole, nothing to scroll
  const tall = row.locator(':scope > :nth-child(2)')
  const whole = await tall.evaluate(c => ({ height: c.getBoundingClientRect().height, scroll: c.scrollHeight, client: c.clientHeight }))
  assert.ok(whole.height > 900, `as tall as its cards (${whole.height})`)
  assert.ok(whole.scroll <= whole.client + 1, 'nothing scrolls in it')
  // the short one is only as tall as its content
  const short = await row.locator(':scope > :first-child').evaluate(c => c.getBoundingClientRect().height)
  assert.ok(short < 150, `the short column keeps its own height (${short})`)

  if (process.env.WORKPAD_COLUMNS_SHOT) {
    await page.evaluate(() => scrollTo(0, 0))
    await page.waitForTimeout(200)
    await page.screenshot({ path: process.env.WORKPAD_COLUMNS_SHOT })
  }

  // the form's chat: a band at its foot, its bar at the band's top, not pushed down over its box
  const band = await page.$eval('form[name=ship] .wp-chat-window', w => {
    const bar = w.querySelector(':scope > .wp-window-bar')!.getBoundingClientRect()
    const box = w.querySelector('textarea')!.getBoundingClientRect()
    return { offset: bar.top - w.getBoundingClientRect().top, gap: box.top - bar.bottom }
  })
  assert.ok(Math.abs(band.offset) < 2, `the chat's bar at its top (${band.offset})`)
  // an empty chat has no body: its box right under the bar, one line between them
  assert.ok(band.gap >= 0 && band.gap < 4, `its box right under its bar (${band.gap})`)

  // the form as a column: its chevron folds it to its bar, and back; answered, it folds up finished
  const form = page.locator('form[name=ship]')
  const chevron = form.locator(':scope > .wp-fold > .wp-window-bar > [data-wp-unfold]')
  const chatHeight = await form.locator('.wp-form-chat').evaluate(c => c.getBoundingClientRect().height)
  await chevron.click()
  await becomes(() => folded(form), true)
  await becomes(() => form.locator(':scope > .wp-fold > .wp-form-body').isVisible(), false, 'its question folded')
  await becomes(() => form.locator('.wp-form-chat .wp-chat-window').isVisible(), true, 'its chat stays')
  const foldedHeight = await form.evaluate(f => f.getBoundingClientRect().height)
  assert.ok(foldedHeight < chatHeight + 60, `only its bar and its chat (${foldedHeight} vs ${chatHeight})`)
  await chevron.click()
  await becomes(() => folded(form), false)
  await page.check('form[name=ship] input[value="This week"]')
  await page.click('form[name=ship] button.wp-primary')
  await proj.handle('ship')
  await page.waitForSelector('form[name=ship][data-wp-folded] .wp-folded')
  const card = await form.evaluate(f => ({ width: f.getBoundingClientRect().width, parent: f.parentElement!.classList.contains('wp-columns') }))
  assert.ok(card.parent && Math.abs(card.width - 300) < 1, 'finished, still a column at its width')

  // width= and height=
  const second = rows.nth(1)
  const narrow = await second.evaluate(r =>
    [...r.children].map(c => ({ width: c.getBoundingClientRect().width, height: c.getBoundingClientRect().height })),
  )
  assert.ok(Math.abs(narrow[0].width - 200) < 1 && Math.abs(narrow[1].width - 200) < 1, `width=200 (${narrow[0].width})`)
  // height=150 is the row's: the tall column as tall as the row's room (less the scrollbar's under it)
  const room = await second.evaluate(r => r.clientHeight - parseFloat(getComputedStyle(r).paddingBottom))
  await becomes(() => second.evaluate(r => Math.round(r.getBoundingClientRect().height)), 150, 'the row 150px')
  assert.ok(Math.abs(narrow[0].height - room) < 1, `the tall column the row's room (${narrow[0].height}, ${room})`)
  assert.ok(narrow[1].height < room, 'a short one as tall as its cards')
  // the tall one scrolls itself; its bar stays on top
  const capped = second.locator(':scope > :first-child')
  const stuck = await capped.evaluate(c => {
    c.scrollTop = 300
    const bar = c.querySelector(':scope > .wp-window-bar')!.getBoundingClientRect()
    return { scrolled: c.scrollTop, barTop: bar.top - c.getBoundingClientRect().top }
  })
  assert.equal(stuck.scrolled, 300)
  assert.ok(Math.abs(stuck.barTop) < 2, `its bar stays on top (${stuck.barTop})`)
  // two narrow columns fit: the row is only as wide as they are, and doesn't scroll
  await becomes(() => second.evaluate(r => r.scrollWidth > r.clientWidth), false)
  assert.deepEqual(errors, [])
})
