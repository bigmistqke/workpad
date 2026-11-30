// A badge that ends a title sits at the title's right, on its first line, and a long title wraps
// beside it: in a page's heading, a grid card's (an item's label), a form's label and a timeline
// step's. The heading's id is its own words, the badge not among them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project } from './project.ts'

const LONG = 'A rather long title that cannot fit on one line in a narrow card at all, nor in a timeline step, nor in a heading of the page'

test('a badge ending a title: on its first line at the right, the title wrapping beside it, the id without it', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      p: `# Titles\n\n## ${LONG} :badge[done]\n\nText.\n\n::::grid{cols=2}\n:::item[${LONG} :badge[parked]]\nThe card's text.\n:::\n\n:::item[Short :badge[ok]]\nMore.\n:::\n\n:::form[${LONG} :badge[asked]]{name=q chat=false}\nThe form's text. :button[Go]\n:::\n::::\n\n::::timeline\n:::item[${LONG} :badge[waiting]]\nThe step's text.\n:::\n::::\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 700, height: 900 })
  await page.goto(proj.url('p'))
  await page.waitForSelector('.wb-title-end')
  const places = await page.$$eval('.wb-title-end', ends =>
    ends.map(end => {
      const title = end.parentElement!
      const t = title.getBoundingClientRect()
      const e = end.getBoundingClientRect()
      const line = parseFloat(getComputedStyle(title).lineHeight)
      const next = title.closest('header, .wb-tl-title, .wb-form-title, h2')!.nextElementSibling ?? title.parentElement!.nextElementSibling
      return {
        text: end.textContent!.trim(),
        // on the first line: its middle within the title's first line
        firstLine: e.top + e.height / 2 > t.top && e.top + e.height / 2 < t.top + line,
        atRight: Math.abs(e.right - t.right) <= 1,
        wraps: t.height > line * 1.5,
        // nothing after the title starts before it ends
        clear: !next || next.getBoundingClientRect().top >= t.bottom - 1,
      }
    }),
  )
  const long = places.filter(p => p.text !== 'ok')
  assert.deepEqual(
    long.map(p => p.text),
    ['done', 'parked', 'asked', 'waiting'],
  )
  for (const p of places) {
    assert.ok(p.firstLine, `${p.text}: on the title's first line`)
    assert.ok(p.atRight, `${p.text}: at its right`)
    assert.ok(p.clear, `${p.text}: nothing under the title before it ends`)
  }
  for (const p of long) assert.ok(p.wraps, `${p.text}: the long title wraps`)
  // the heading's id: its own words, without the badge, so a link to it holds while the badge changes
  assert.equal(await page.$eval('h2', h => h.id), 'a-rather-long-title-that-cannot-fit-on-one-line-in-a-narrow-card-at-all-nor-in-a-timeline-step-nor-in-a-heading-of-the-page')
  assert.deepEqual(errors, [])
})
