// A window's bar sticks to the top of the view, under the page's header, while any of the window is
// in view, and leaves with it: a form's, a task list's, a window block's. A window in an open details
// stacks under that details' summary. With STICKY_SHOTS set to a folder, screenshots of the page with
// a bar stuck, in light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Page } from 'playwright'
import { browser, project, steady, until } from './project.ts'

const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}.`).join('\n\n')
const steps = Array.from({ length: 30 }, (_, i) => `- [ ] Step number ${i + 1}\n\n  What step ${i + 1} is about.`).join('\n')
const PAGE = `# Sticky bars

${filler(6, 'Above')}

:::form[Which of these do we keep?]{name=tall}
${filler(40, 'Form line')}

:radio[one]{name=x} :radio[two]{name=x}
:::

${filler(6, 'Between')}

::tasklist{id=long}

${filler(6, 'Further')}

::::details[Outer]{open}
${filler(3, 'Outer text')}

:::window[Inside]
${filler(40, 'Window line')}
:::

${filler(30, 'More outer')}
::::

${filler(30, 'After')}
`

const top = (page: Page, selector: string) => page.locator(selector).first().evaluate(el => el.getBoundingClientRect().top)
const bottom = (page: Page, selector: string) => page.locator(selector).first().evaluate(el => el.getBoundingClientRect().bottom)
const scrollPast = async (page: Page, selector: string, by: number) => {
  await page.locator(selector).first().evaluate((el, by) => scrollTo(0, el.getBoundingClientRect().top + scrollY + by), by)
  await steady('the page scrolled', () => page.evaluate(() => scrollY))
}

test("a window's bar sticks under the header while the window is in view, and goes with it", { timeout: 90000 }, async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sticky-bar-'))
  const proj = await project({ pages: { s: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  fs.writeFileSync(path.join(tmp, 'plan.md'), `:::timeline\n${steps}\n:::\n`)
  proj.cli('task', 'new', 's', 'long', '--file', path.join(tmp, 'plan.md'))
  proj.cli('task', 'log', 's', 'long', 'going')
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('s'))
  await page.locator('.wp-task-window .wp-window-bar').first().waitFor()
  await until('placed', () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height') || null))
  const nav = await page.$eval('.wp-nav', el => el.getBoundingClientRect().height)
  const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < 1.5, `${what}: ${got} vs ${want}`)

  // the form's: its top above the view, its bar under the header; past the form, gone with it
  const form = 'form[name=tall]'
  const formBar = `${form} > .wp-fold > .wp-window-bar`
  await scrollPast(page, form, 400)
  assert.ok((await top(page, form)) < nav - 100, 'the form starts above the view')
  near(await top(page, formBar), nav, "the form's bar under the header")
  await scrollPast(page, 'text=Between 1.', 50)
  assert.ok((await bottom(page, formBar)) < nav + 1, "the form's bar went up with its form")

  // the task list's
  const task = '.wp-task-window'
  const taskBar = `${task} > .wp-window-bar`
  await scrollPast(page, task, 300)
  assert.ok((await top(page, task)) < nav - 100, 'the task list starts above the view')
  near(await top(page, taskBar), nav, "the task list's bar under the header")
  await scrollPast(page, 'text=Further 1.', 50)
  assert.ok((await bottom(page, taskBar)) < nav + 1, "the task list's bar went up with its window")

  // a window in an open details: under the details' summary
  const inner = 'details:not(.wp-fold) .wp-window > .wp-window-bar'
  await scrollPast(page, inner, 300)
  const summaryBar = page.locator('details:not(.wp-fold) > summary', { hasText: 'Outer' })
  near(await summaryBar.evaluate(el => el.getBoundingClientRect().top), nav, "the details' summary under the header")
  const summaryHeight = await summaryBar.evaluate(el => el.getBoundingClientRect().height)
  near(await top(page, inner), nav + summaryHeight, "the window's bar under the summary")
  if (process.env.STICKY_SHOTS) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await scrollPast(page, form, 400)
      await page.screenshot({ path: path.join(process.env.STICKY_SHOTS, `sticky-bar-form-${scheme}.png`) })
      await scrollPast(page, inner, 300)
      await page.screenshot({ path: path.join(process.env.STICKY_SHOTS, `sticky-bar-nested-${scheme}.png`) })
    }
  }
  await scrollPast(page, 'text=After 1.', 0)
  assert.ok((await bottom(page, inner)) < nav + summaryHeight + 1, "the window's bar went up with its window")
  assert.deepEqual(errors, [])
})
