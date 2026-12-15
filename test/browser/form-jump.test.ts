// Arriving to answer (a link to the form's own anchor: the header's menu, the overview's pills, the
// bar's pills) goes to the start of the question: a form taller than the window lands with its top at
// the top of the view, under the header, not with its middle in the middle. Nothing takes the focus.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, project, until } from './project.ts'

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
    await page.goto(proj.url('p') + '#form:tall')
    const form = page.locator('form[name=tall]')
    await until('taller than the window', () =>
      form.evaluate(f => f.getBoundingClientRect().height > innerHeight || null),
    )
    const nav = await page.$eval('.wp-nav', el => el.getBoundingClientRect().height)
    // read until it settles there: the scroll may still be on its way when the form first shows
    let last = NaN
    const top = await until(`its start at the top, under the header (${nav + 12})`, () =>
      form.evaluate(f => f.getBoundingClientRect().top).then(y => {
        last = y
        return Math.abs(y - (nav + 12)) <= 2 ? y : null
      }),
    ).catch(err => {
      throw new Error(`${err.message}; last at ${last}`)
    })
    // nothing in it has the focus, and the address is the anchor it was linked by
    await becomes(() => form.evaluate(f => f.contains(document.activeElement)), false)
    assert.equal(new URL(page.url()).hash, '#form:tall')
    await becomes(() => form.evaluate(f => Math.round(f.getBoundingClientRect().top)), Math.round(top))
    assert.deepEqual(errors, [])
  },
)

test(
  'a question pill on the overview takes the reader to the page’s first open question, by its own anchor, nothing focused',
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
    // the address is the form's own anchor from the click on, not swapped for it after the load
    assert.equal(new URL(page.url()).hash, '#form:first')
    const form = page.locator('form[name=first]')
    const nav = await page.$eval('.wp-nav', el => el.getBoundingClientRect().height)
    const top = await until('scrolled to it', () =>
      form.evaluate(f => {
        const r = f.getBoundingClientRect()
        return r.top < innerHeight && r.bottom > 0 ? r.top : null
      }),
    )
    assert.ok(Math.abs(top - (nav + 12)) <= 2, `its start under the header (${top} vs ${nav + 12})`)
    // it lands and lights up; nothing in it takes the focus
    await page.waitForTimeout(300)
    await becomes(() => form.evaluate(f => f.contains(document.activeElement)), false)
    assert.equal(new URL(page.url()).hash, '#form:first')
    assert.deepEqual(errors, [])
  },
)

test('arriving by a form’s anchor keeps the address, lands there, and adds no history entry', { timeout: 60000 }, async t => {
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
  await page.goto(proj.url('p') + '#form:ask')
  const length = await page.evaluate(() => history.length)
  await becomes(() => page.evaluate(() => location.hash), '#form:ask')
  await until('at the form', () =>
    page.locator('form[name=ask]').evaluate(f => {
      const r = f.getBoundingClientRect()
      return (r.top < innerHeight && r.bottom > 0) || null
    }),
  )
  await becomes(() => page.evaluate(() => history.length), length, 'no new history entry')
  // a reload with it lands there again
  await page.evaluate(() => scrollTo(0, 0))
  await page.reload()
  await until('at the form', () =>
    page.locator('form[name=ask]').evaluate(f => {
      const r = f.getBoundingClientRect()
      return (r.top < innerHeight && r.bottom > 0) || null
    }),
  )
  await becomes(() => page.evaluate(() => location.hash), '#form:ask')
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
  await becomes(
    () => page.locator('form[name=first]').evaluate(f => f.contains(document.activeElement)),
    false,
    'no focus in it',
  )
  await questions.click()
  await until('the second form', () => page.evaluate(() => location.hash === '#form:second' || null))
  await unread.click()
  await until('the message', () => page.evaluate(() => /^#message:./.test(location.hash) || null))
  await becomes(() => page.evaluate(() => history.length), length, 'no new history entry')
  assert.deepEqual(errors, [])
})

test(
  'the unread pill on the overview links a reply in a comment’s thread by its own anchor, and arriving opens the thread',
  { timeout: 90000 },
  async t => {
    const filler = Array.from({ length: 40 }, (_, i) => `Filler ${i}.`).join('\n\n')
    const proj = await project({
      config: `import { defineConfig } from '@bigmistqke/workpad'
import comments from '@bigmistqke/workpad/comments'
export default defineConfig({ plugins: [comments()] })
`,
      pages: { p: `# P\n\n${filler}\n\nThe passage talked about sits here.\n\n${filler}\n` },
    })
    proj.cli(
      'append',
      '--page',
      'p',
      '--type',
      'comments:new',
      '--data',
      JSON.stringify({ quote: 'passage talked about', before: 'The ', after: ' sits here.', block: 40, text: 'why?' }),
    )
    const comment = await until('the comment', () => proj.events().find(e => e.type === 'comments:new'))
    // its thread's birth, as the reader's page writes it with the comment (plugins/comments)
    proj.cli('append', '--page', 'p', '--type', 'chat:new', '--data', JSON.stringify({ chat: `comment-${comment.id}`, source: 'comments', about: comment.id }))
    const reply = proj.logged(
      proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: `comment-${comment.id}`, text: 'because' })),
    )
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url(''))
    // the page's pill (the thread's chat has its own, in the board's chats)
    const pill = page.locator('.wp-board .wp-count-pill[data-kind=unread][href^="/p#message:"]')
    // the reply's place is its own, in the thread's chat: #message:<reply id>
    await becomes(async () => new URL((await pill.getAttribute('href'))!, proj.url('')).hash, `#message:${reply.id}`)
    await pill.click()
    await page.waitForURL(u => u.pathname === '/p')
    assert.equal(new URL(page.url()).hash, `#message:${reply.id}`)
    // arriving opens the thread, in view, the reply in it
    const thread = page.locator('.wp-thread:not(.wp-comment-new)')
    await thread.waitFor({ state: 'visible' })
    await becomes(async () => /because/.test((await thread.textContent())!), true)
    const box = await thread.boundingBox()
    assert.ok(box && box.y >= 0 && box.y + box.height <= 700, 'the thread is in view')
    assert.deepEqual(errors, [])
  },
)
