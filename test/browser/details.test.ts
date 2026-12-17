// Open details: their summaries stick below the header, and nested ones stack below their parents'.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, steady } from './project.ts'

const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}.`).join('\n\n')
const PAGE = `# Details\n\n::::details[Outer]{open}\n${filler(10, 'Outer text')}\n\n:::details[Inner]{open}\n${filler(80, 'Inner text')}\n:::\n\n${filler(40, 'More outer')}\n::::\n\n${filler(40, 'After')}\n`

test('an open details keeps its summary at the top, and a nested one stacks below it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { d: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('d'))
  const nav = await page.$eval('.wp-nav', el => el.getBoundingClientRect().height)
  const outer = 'details > summary >> text=Outer',
    inner = 'details details > summary >> text=Inner'
  const outerHeight = await page.locator(outer).evaluate(el => el.closest('summary')!.getBoundingClientRect().height)

  // in the middle of the inner details: both summaries stick, stacked under the header
  await page.locator('text=Inner text 40.').scrollIntoViewIfNeeded()
  await page.evaluate(() => scrollBy(0, 200))
  await steady('the page scrolled', () => page.evaluate(() => scrollY))
  await becomes(
    async () => Math.abs((await page.locator(outer).evaluate(el => el.closest('summary')!.getBoundingClientRect().top)) - nav) <
      1.5, true,
    'the outer one under the header',
  )
  await becomes(
    async () => Math.abs(
      (await page.locator(inner).evaluate(el => el.closest('summary')!.getBoundingClientRect().top)) -
        (nav + outerHeight),
    ) < 1.5, true,
    'the inner one under the outer',
  )

  // past the inner details, in the outer one: only the outer one sticks
  await page.locator('text=More outer 30.').scrollIntoViewIfNeeded()
  await steady('the page scrolled', () => page.evaluate(() => scrollY))
  await becomes(
    async () => Math.abs((await page.locator(outer).evaluate(el => el.closest('summary')!.getBoundingClientRect().top)) - nav) <
      1.5, true,
  )
  await becomes(
    async () => (await page.locator(inner).evaluate(el => el.closest('summary')!.getBoundingClientRect().bottom)) <
      nav + outerHeight + 1, true,
    'the inner one went up with its details',
  )

  // closing the outer details by its stuck title: the page goes back to the title
  await page.locator('text=Inner text 40.').scrollIntoViewIfNeeded()
  await page.locator(outer).click()
  await steady('the page scrolled back', () => page.evaluate(() => scrollY))
  const summaryTop = await page.locator(outer).evaluate(el => el.closest('summary')!.getBoundingClientRect().top)
  await becomes(() => page.locator(outer).evaluate(el => !el.closest('details')!.open), true, 'closed')
  assert.ok(Math.abs(summaryTop - nav) < 1.5, `the title is where it was stuck (${summaryTop} vs ${nav})`)
  assert.deepEqual(errors, [])
})

// A window's body scrolls by itself (docked, maximized, or tall): an open summary in it sticks at
// the body's top, not a header's height below it (--wp-sticky-base)
// `::::notes` … `::::`: its content in a window whose body scrolls by itself, as a plugin draws one
const CONFIG = `const window = body => '<section class="wp-window" id="notes">' +
  '<header class="wp-window-bar"><span class="wp-window-name"><span class="wp-window-title">Notes</span></span><span class="wp-window-buttons"></span></header>' +
  '<div class="wp-window-body" style="max-height:300px">' + body + '</div></section>'
export default { plugins: [{ name: 'notes', blocks: { notes: { html: async ctx => window(await ctx.toHtml(ctx.children)) } } }] }
`

const WINDOWED = `# Windowed

::::notes
:::details[How it went]{open}
${filler(60, 'Went')}
:::
::::

${filler(40, 'After')}
`

test('in a window that scrolls by itself, an open summary sticks at its body’s top', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { w: WINDOWED } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('w'))
  const body = page.locator('#notes .wp-window-body')
  await body.evaluate(el => el.scrollBy(0, 600))
  await steady('the body scrolled', () => body.evaluate(el => el.scrollTop))
  const { bodyTop, summaryTop } = await body.evaluate(el => ({
    bodyTop: el.getBoundingClientRect().top,
    summaryTop: el.querySelector('details > summary')!.getBoundingClientRect().top,
  }))
  assert.ok(Math.abs(summaryTop - bodyTop) < 1.5, `at the body's top (${summaryTop} vs ${bodyTop})`)
  assert.deepEqual(errors, [])
})
