// The unanswered toast goes to the start of the question: a form taller than the window lands with
// its top at the top of the view, under the header, not with its middle in the middle.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

test(
  'the unanswered toast brings a tall form’s start to the top of the view, under the header',
  { timeout: 60000 },
  async t => {
    const options = Array.from({ length: 40 }, (_, i) => `:radio[Option ${i}]{name=pick}`).join('\n\n')
    const filler = 'Text before the question.\n\n'.repeat(60)
    const proj = await project({
      pages: {
        p: `# P\n\n${filler}:::form{name=tall}\nWhich one?\n\n${options}\n:::\n\n${'Text after.\n\n'.repeat(60)}`,
      },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url('p'))
    const form = page.locator('form[name=tall]')
    await until('taller than the window', () =>
      form.evaluate(f => f.getBoundingClientRect().height > innerHeight || null),
    )
    const toast = page.locator('[data-toast=waiting]')
    await toast.waitFor({ state: 'visible' })
    assert.equal(await toast.locator('.wp-toast-text').textContent(), 'unanswered')
    assert.equal(await toast.locator('.wp-toast-meta').textContent(), '– of 1')
    await toast.click()
    const nav = await page.$eval('.wp-nav', el => el.getBoundingClientRect().height)
    const top = await until('scrolled to it', () =>
      form.evaluate(f => {
        const r = f.getBoundingClientRect()
        return r.top < innerHeight && r.bottom > 0 ? r.top : null
      }),
    )
    assert.ok(Math.abs(top - (nav + 12)) <= 2, `its start at the top, under the header (${top} vs ${nav + 12})`)
    // its first choice has the focus, without moving it
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value), 'Option 0')
    assert.equal(await form.evaluate(f => Math.round(f.getBoundingClientRect().top)), Math.round(top))
    assert.deepEqual(errors, [])
  },
)
