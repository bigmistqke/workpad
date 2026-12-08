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
    assert.equal(new URL(page.url()).hash, '#form:first')
    assert.deepEqual(errors, [])
  },
)

test('arriving to answer ends with the anchor of the form it went to, in no new history entry', { timeout: 60000 }, async t => {
  const filler = 'Text before the question.\n\n'.repeat(60)
  const proj = await project({
    pages: { p: `# P\n\n${filler}:::form{name=ask}\nWhich one?\n\n:radio[A]{name=pick}\n:::\n\n${'Text after.\n\n'.repeat(60)}` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('p') + '#wp-waiting')
  const length = await page.evaluate(() => history.length)
  await until('the form’s anchor', () => page.evaluate(() => location.hash === '#form:ask' || null))
  assert.equal(await page.evaluate(() => history.length), length, 'no new history entry')
  // a reload with it lands there again
  await page.evaluate(() => scrollTo(0, 0))
  await page.reload()
  await until('at the form', () =>
    page.locator('form[name=ask]').evaluate(f => {
      const r = f.getBoundingClientRect()
      return (r.top < innerHeight && r.bottom > 0) || null
    }),
  )
  assert.equal(await page.evaluate(() => location.hash), '#form:ask')
  assert.deepEqual(errors, [])
})

test('the bar’s pills put the anchor of where they went in the URL, in no new history entry', { timeout: 60000 }, async t => {
  const filler = 'A paragraph between.\n\n'.repeat(40)
  const proj = await project({
    pages: {
      p: `# P\n\n${filler}:::form{name=first}\nOne?\n\n:radio[A]{name=a}\n:::\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}:::form{name=second}\nTwo?\n\n:radio[A]{name=b}\n:::\n\n${filler}`,
    },
  })
  proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'Hello.' }))
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.addInitScript(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }))
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('p'))
  const questions = page.locator('#wp-bar [data-pill=questions]')
  const unread = page.locator('#wp-bar [data-pill=unread]')
  await questions.waitFor({ state: 'visible' })
  await unread.waitFor({ state: 'visible' })
  const length = await page.evaluate(() => history.length)
  await questions.click()
  await until('the first form', () => page.evaluate(() => location.hash === '#form:first' || null))
  await questions.click()
  await until('the second form', () => page.evaluate(() => location.hash === '#form:second' || null))
  await unread.click()
  await until('the message', () => page.evaluate(() => /^#message:./.test(location.hash) || null))
  assert.equal(await page.evaluate(() => history.length), length, 'no new history entry')
  assert.deepEqual(errors, [])
})
