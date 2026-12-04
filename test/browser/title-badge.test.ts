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

// A badge in a page's first heading marks its title: where the title is said as text (the tab, the
// status an agent reads) it is not in it, and where the title is shown (the overview's row, the
// header's menu of what waits elsewhere) it follows the title's words, drawn as on the page.
test("a page title's badges: out of its text, after it on the overview's row and in the header's menu", { timeout: 60000 }, async t => {
  const proj = await project({
    config: `import badge from '@bigmistqke/workpad/badge'\nexport default { plugins: [badge({ presets: { parked: { background: 'violet' } } })] }\n`,
    pages: {
      lost: '# workspace · rt/3111860b :badge[lost]{color=red} :badge[parked]\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n',
      notes: '# Notes :badge[done]\n',
      other: '# Other\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('lost'))
  await page.waitForSelector('h1 .wp-badge')
  // (the tab says first what waits on the page)
  assert.match(await page.title(), /^(\(!?\d+\) )?workspace · rt\/3111860b$/)
  // in the order written (on the page the last one ending the title floats at its right, first in it)
  const written = ['lost', 'parked']
  const onPage = await page.$$eval('h1 .wp-badge', bs => bs.map(b => b.outerHTML))
  onPage.sort((a, b) => written.findIndex(w => a.includes(`>${w}<`)) - written.findIndex(w => b.includes(`>${w}<`)))
  assert.equal(onPage.length, 2)
  // what an agent reads: the title as text
  const status = await page.evaluate(async () => (await (await fetch('/api/status')).json()) as any[])
  assert.equal(status.find(p => p.page === 'lost').title, 'workspace · rt/3111860b')

  await page.goto(proj.url(''))
  const row = page.locator('.wp-board-card', { has: page.locator('a[href$="/lost"]') }).first()
  await row.waitFor()
  assert.equal(await row.locator('.wp-board-title').textContent(), 'workspace · rt/3111860b')
  // the same badges as on the page, in the order written
  assert.deepEqual(await row.locator('.wp-board-badges > .wp-badge').evaluateAll(bs => bs.map(b => b.outerHTML)), onPage)
  const layout = (href: string) =>
    page.locator('.wp-board-card', { has: page.locator(`a[href$="${href}"]`) }).first().evaluate(li => {
      const box = (s: string) => li.querySelector(s)!.getBoundingClientRect()
      const title = box('.wp-board-title')
      const badges = box('.wp-board-badges')
      const meta = box('.wp-board-meta')
      const line = parseFloat(getComputedStyle(li.querySelector('.wp-board-heading')!).lineHeight)
      return {
        // right after the title's words, on its last line: its middle within that line's
        after: badges.left >= title.right - 1,
        middle: badges.top + badges.height / 2 - (title.bottom - line),
        line,
        // under the title when they don't fit beside it, at the line's start
        wrapped: badges.top >= title.bottom - 1 && Math.abs(badges.left - title.left) <= 1,
        // the grey line under them, the pills (where any) right of them
        under: meta.top >= badges.bottom - 1,
        beside: !li.querySelector('.wp-board-pills') || box('.wp-board-pills').left >= badges.right,
      }
    })
  // a short title: on its line
  const short = await layout('/notes')
  assert.ok(short.after, 'after the title')
  assert.ok(short.middle > 0 && short.middle < short.line, `on the title's line (${short.middle}px down)`)
  assert.ok(short.under, "the grey line under the title's")
  // one that fills its line beside the pills: on the next, the pills still right of them
  const full = await layout('/lost')
  assert.ok((full.after && full.middle > 0 && full.middle < full.line) || full.wrapped, JSON.stringify(full))
  assert.ok(full.under, "the grey line under the badges")
  assert.ok(full.beside, 'the pills right of the badges')
  // coloured as the page colours it
  const colours = async (where: string) =>
    page.$$eval(where, bs => bs.map(b => [getComputedStyle(b).color, getComputedStyle(b).backgroundColor].join(' ')))
  const onRow = await colours('.wp-board[data-board=state] .wp-board-card:has(a[href$="/lost"]) .wp-board-badges > .wp-badge')

  // the header's menu on another page: the title, its badges after it
  await page.goto(proj.url('other'))
  await page.click('.wp-elsewhere-toggle')
  const item = page.locator('.wp-elsewhere-item', { has: page.locator('a[href*="/lost"]') })
  assert.equal(await item.locator('a').first().textContent(), 'workspace · rt/3111860b')
  assert.deepEqual(await item.locator('.wp-elsewhere-badges > .wp-badge').evaluateAll(bs => bs.map(b => b.outerHTML)), onPage)

  await page.goto(proj.url('lost'))
  await page.waitForSelector('h1 .wp-badge')
  assert.deepEqual((await colours('h1 .wp-badge')).toSorted(), onRow.toSorted())
  assert.deepEqual(errors, [])
})
