// A toast over the field the reader types in steps back to a quarter (toast.ts fade): while the
// focus is in a field its box overlaps, as the page scrolls the field under it; one beside the
// field, or with the focus elsewhere, stays whole.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

// a plugin of the project's own, its browser module in .workpad/public/, handing toast() to the test
const CONFIG = `export default { plugins: [{ name: 'probe', setup: () => ({ client: 'probe.js' }) }] }\n`
const CLIENT = `export default (root, page, api) => { window.toast = (text, options) => api.toast(text, options) }\n`
const filler = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}.`).join('\n\n')

type W = { toast(text: string, options?: object): unknown }

test('a toast over the field the reader types in fades to a quarter; beside it, or unfocused, it stays whole', { timeout: 60000 }, async t => {
  const proj = await project({
    config: CONFIG,
    pages: { p: `# P\n\n${filler}\n\n<form name="f"><textarea name="t" style="width:100%"></textarea></form>\n\n${filler}\n` },
    files: { '.workpad/public/probe.js': CLIENT },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // narrow: the text column, and the field, reach under the toast at the bottom left
  await page.setViewportSize({ width: 600, height: 700 })
  await page.goto(proj.url('p'))
  await until('the plugin', () => page.evaluate(() => 'toast' in window || null))
  await page.evaluate(() => (window as unknown as W).toast('A toast that stays', { name: 'stay', ms: 0, kind: 'quiet' }))
  const toast = page.locator('.wp-toast[data-toast=stay]')
  await toast.waitFor({ state: 'visible' })
  const opacity = () => toast.evaluate(el => getComputedStyle(el).opacity)
  const field = page.locator('textarea[name=t]')

  // the field in the middle of the view, focused: the toast at the bottom left is beside it, whole
  await field.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await field.focus()
  await becomes(opacity, '1', 'beside the field: whole')
  await becomes(
    () =>
      page.evaluate(() => {
        const f = document.querySelector('textarea[name=t]')!.getBoundingClientRect()
        const t = document.querySelector('.wp-toast[data-toast=stay]')!.getBoundingClientRect()
        return f.left < t.right
      }),
    true,
    'the field reaches under the toast',
  )

  // the page scrolled so the field lies under the toast: it fades
  await page.evaluate(() => {
    const f = document.querySelector('textarea[name=t]')!.getBoundingClientRect()
    const t = document.querySelector('.wp-toast[data-toast=stay]')!.getBoundingClientRect()
    window.scrollBy(0, f.top - t.top)
  })
  await becomes(opacity, '0.25', 'over the field: a quarter')

  // the focus gone from the field: whole again, though it still lies over it
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await becomes(opacity, '1', 'the focus elsewhere: whole')
  // back in it: faded again
  await field.focus()
  await becomes(opacity, '0.25', 'focused again: a quarter')
  assert.deepEqual(errors, [])
})
