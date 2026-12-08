// Arriving to answer (a link ending in #wp-waiting: the header's menu, the overview) goes to the start
// of the question: a form taller than the window lands with its top at the top of the view, under
// the header, not with its middle in the middle.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

test(
  'arriving to answer brings a tall form’s start to the top of the view, under the header',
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
    await page.goto(proj.url('p') + '#wp-waiting')
    const form = page.locator('form[name=tall]')
    await until('taller than the window', () =>
      form.evaluate(f => f.getBoundingClientRect().height > innerHeight || null),
    )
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

test(
  'a question pill on the overview takes the reader to the page’s first open question, its first field focused',
  { timeout: 60000 },
  async t => {
    const filler = 'Text before the question.\n\n'.repeat(60)
    const proj = await project({
      pages: {
        p: `# P\n\n${filler}:::form{name=first}\nWhich one?\n\n:radio[A]{name=pick}\n\n:radio[B]{name=pick}\n:::\n\n${'Text after.\n\n'.repeat(60)}`,
      },
    })
    // an unread message of the agent's besides: it counts as waiting before the page has its forms
    fs.appendFileSync(
      path.join(proj.dir, '.workpad', 'events.ndjson'),
      JSON.stringify({
        id: 'm0',
        ts: new Date(Date.now() - 1000).toISOString(),
        page: 'p',
        type: 'chat:message',
        data: { chat: 'notes', text: 'A word from the agent.' },
        from: 'cli',
      }) + '\n',
    )
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url(''))
    await page.click('.wp-board .wp-count-pill[data-kind=question]')
    await page.waitForURL(u => u.pathname === '/p')
    const form = page.locator('form[name=first]')
    const nav = await page.$eval('.wp-nav', el => el.getBoundingClientRect().height)
    const top = await until('scrolled to it', () =>
      form.evaluate(f => {
        const r = f.getBoundingClientRect()
        return r.top < innerHeight && r.bottom > 0 ? r.top : null
      }),
    )
    assert.ok(Math.abs(top - (nav + 12)) <= 2, `its start under the header (${top} vs ${nav + 12})`)
    await until('its first field focused', () =>
      page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value === 'A' || null),
    )
    assert.equal(new URL(page.url()).hash, '')
    assert.deepEqual(errors, [])
  },
)
