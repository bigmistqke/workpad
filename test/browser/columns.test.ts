// The columns block: a window per item, side by side at the block's width; the row runs out of the
// text to the page's width and scrolls sideways when wider; a column taller than its cap scrolls
// itself, its bar staying on top; a form in it is the column itself, and folds and answers as
// anywhere. `width=` and `height=` set the width and the cap. With WORKPAD_COLUMNS_SHOT set, a
// screenshot of the page there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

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
  assert.equal(await row.evaluate(r => r.scrollLeft), 40, 'scrolled sideways')
  await row.evaluate(r => (r.scrollLeft = 0))

  // the tall column is capped at 70vh and scrolls itself; its bar stays on top
  const tall = row.locator(':scope > :nth-child(2)')
  const capped = await tall.evaluate(c => ({ height: c.getBoundingClientRect().height, scroll: c.scrollHeight, client: c.clientHeight }))
  assert.ok(Math.abs(capped.height - 900 * 0.7) < 2, `capped at 70vh (${capped.height})`)
  assert.ok(capped.scroll > capped.client, 'taller than its cap: it scrolls')
  const stuck = await tall.evaluate(c => {
    c.scrollTop = 300
    const bar = c.querySelector(':scope > .wp-window-bar')!.getBoundingClientRect()
    return { scrolled: c.scrollTop, barTop: bar.top - c.getBoundingClientRect().top }
  })
  assert.equal(stuck.scrolled, 300)
  assert.ok(Math.abs(stuck.barTop) < 2, `its bar stays on top (${stuck.barTop})`)
  // the short one is only as tall as its content
  const short = await row.locator(':scope > :first-child').evaluate(c => c.getBoundingClientRect().height)
  assert.ok(short < 150, `the short column keeps its own height (${short})`)

  if (process.env.WORKPAD_COLUMNS_SHOT) {
    await tall.evaluate(c => (c.scrollTop = 120))
    await page.evaluate(() => scrollTo(0, 0))
    await page.waitForTimeout(200)
    await page.screenshot({ path: process.env.WORKPAD_COLUMNS_SHOT })
    await tall.evaluate(c => (c.scrollTop = 0))
  }

  // the form's chat: a band at its foot, its bar at the band's top, not pushed down over its box
  const band = await page.$eval('form[name=ship] .wp-chat-window', w => {
    const bar = w.querySelector(':scope > .wp-window-bar')!.getBoundingClientRect()
    const box = w.querySelector('textarea')!.getBoundingClientRect()
    return { offset: bar.top - w.getBoundingClientRect().top, gap: box.top - bar.bottom }
  })
  assert.ok(Math.abs(band.offset) < 2, `the chat's bar at its top (${band.offset})`)
  assert.ok(band.gap > 0, 'its box under its bar')

  // the form as a column: its chevron folds it to its bar, and back; answered, it folds up finished
  const form = page.locator('form[name=ship]')
  const chevron = form.locator(':scope > .wp-window-bar > [data-wp-unfold]')
  const chatHeight = await form.locator('.wp-form-chat').evaluate(c => c.getBoundingClientRect().height)
  await chevron.click()
  assert.equal(await form.getAttribute('data-wp-collapsed'), '')
  assert.equal(await form.locator(':scope > .wp-form-body > :not(.wp-form-chat)').first().isVisible(), false, 'its question folded')
  assert.equal(await form.locator('.wp-form-chat .wp-chat-window').isVisible(), true, 'its chat stays')
  const foldedHeight = await form.evaluate(f => f.getBoundingClientRect().height)
  assert.ok(foldedHeight < chatHeight + 60, `only its bar and its chat (${foldedHeight} vs ${chatHeight})`)
  await chevron.click()
  assert.equal(await form.getAttribute('data-wp-collapsed'), null)
  await page.check('form[name=ship] input[value="This week"]')
  await page.click('form[name=ship] button.wp-primary')
  await proj.handle('ship')
  await page.waitForSelector('form[name=ship][data-wp-folded] .wp-folded')
  const folded = await form.evaluate(f => ({ width: f.getBoundingClientRect().width, parent: f.parentElement!.classList.contains('wp-columns') }))
  assert.ok(folded.parent && Math.abs(folded.width - 300) < 1, 'finished, still a column at its width')

  // width= and height=
  const second = rows.nth(1)
  const narrow = await second.evaluate(r =>
    [...r.children].map(c => ({ width: c.getBoundingClientRect().width, height: c.getBoundingClientRect().height })),
  )
  assert.ok(Math.abs(narrow[0].width - 200) < 1 && Math.abs(narrow[1].width - 200) < 1, `width=200 (${narrow[0].width})`)
  assert.ok(Math.abs(narrow[0].height - 150) < 1, `height=150 (${narrow[0].height})`)
  assert.ok(narrow[1].height < 150, 'a short one under the cap')
  // two narrow columns fit: the row is only as wide as they are, and doesn't scroll
  assert.equal(await second.evaluate(r => r.scrollWidth > r.clientWidth), false)
  assert.deepEqual(errors, [])
})
