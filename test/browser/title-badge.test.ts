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
  await page.waitForSelector('.wp-title-end')
  const places = await page.$$eval('.wp-title-end', ends =>
    ends.map(end => {
      const stateWord = (el: Element) => {
        const w = getComputedStyle(el, '::before')
        return w.content !== 'none' && w.float === 'right' ? parseFloat(w.width) + parseFloat(w.marginLeft) : 0
      }
      const title = end.parentElement!
      const t = title.getBoundingClientRect()
      const e = end.getBoundingClientRect()
      const line = parseFloat(getComputedStyle(title).lineHeight)
      const next = title.closest('header, .wp-tl-title, .wp-form-bar, h2')!.nextElementSibling ?? title.parentElement!.nextElementSibling
      return {
        text: end.textContent!.trim(),
        // on the first line: its middle within the title's first line
        firstLine: e.top + e.height / 2 > t.top && e.top + e.height / 2 < t.top + line,
        // at its right; in an open form's title, just left of the word saying where it stands
        // (base.css: a float in the title's ::before, rightmost)
        atRight: Math.abs(e.right - (t.right - stateWord(title))) <= 1,
        wraps: t.height > line * 1.5,
        // nothing after the title starts before it ends
        clear: !next || next.getBoundingClientRect().top >= t.bottom - 1,
      }
    }),
  )
  const long = places.filter(p => p.text !== 'ok')
  assert.deepEqual(
    long.map(p => p.text),
    ['done', 'parked', 'waiting'],
  )
  for (const p of places) {
    assert.ok(p.firstLine, `${p.text}: on the title's first line`)
    assert.ok(p.atRight, `${p.text}: at its right`)
    assert.ok(p.clear, `${p.text}: nothing under the title before it ends`)
  }
  for (const p of long) assert.ok(p.wraps, `${p.text}: the long title wraps`)
  // a form's badge leaves its title for the bar's marks, at the right of the title, centred on the
  // title's first line, with where the form stands under it
  const form = await page.$eval('form[name=q] > .wp-form-bar', bar => {
    const title = bar.querySelector('.wp-window-title')!.getBoundingClientRect()
    const badge = bar.querySelector('.wp-form-marks > .wp-badge')!.getBoundingClientRect()
    const line = parseFloat(getComputedStyle(bar.querySelector('.wp-window-title')!).lineHeight)
    return {
      text: bar.querySelector('.wp-form-marks > .wp-badge')!.textContent,
      inTitle: !!bar.querySelector('.wp-window-title .wp-badge'),
      middle: badge.top + badge.height / 2 - title.top,
      line,
      right: badge.left >= title.right,
      wraps: title.height > line * 1.5,
    }
  })
  assert.equal(form.text, 'asked')
  assert.ok(!form.inTitle, "the form's badge is not in its title")
  assert.ok(form.middle > 0 && form.middle < form.line, `on the title's first line (${form.middle}px down)`)
  assert.ok(form.right, 'right of the title')
  assert.ok(form.wraps, "the form's long title wraps")
  // the heading's id: its own words, without the badge, so a link to it holds while the badge changes
  assert.equal(await page.$eval('h2', h => h.id), 'a-rather-long-title-that-cannot-fit-on-one-line-in-a-narrow-card-at-all-nor-in-a-timeline-step-nor-in-a-heading-of-the-page')
  assert.deepEqual(errors, [])
})
