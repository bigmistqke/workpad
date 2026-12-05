// One part of a page alone, at `/<page>/~<part>`: a chat block (`chat:<name>`, filling the window),
// a form (`form:<name>`) or a heading's section (its anchor). Only that part is on the page, live,
// its forms and chats working; the header stays, its path going on into the part, the page's name
// a link to the whole page. With `?chrome=none` it is bare. A part the page doesn't have says so,
// with the parts it has.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { browser, project, until } from './project.ts'

const PAGE = `# Round table

Intro paragraph.

## The pieces

What the pieces are.

### One piece

Deeper down.

## Questions

:::form{name=pick}
**Which one?**

- :radio[Apples]{name=fruit}
- :radio[Pears]{name=fruit}
:::

Below the form.
`

/** What shows: the header's path, the content's blocks as text, and whether the chrome is there. */
const shown = (page: Page) =>
  page.evaluate(() => ({
    crumbs: document.querySelector('.wp-nav > span')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
    pageLink: document.querySelector<HTMLAnchorElement>('.wp-nav > span a:last-of-type')?.getAttribute('href') ?? null,
    text: document.getElementById('wp-main')!.textContent!.replace(/\s+/g, ' ').trim(),
    bar: !!document.getElementById('wp-bar'),
    title: document.title,
  }))

test('a section, a form and a chat alone, each with the header going on into it', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { 'design/rt': PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })

  // a section: its heading to the next of its level, the one under it included
  const res = await page.goto(proj.url('design/rt/~the-pieces'))
  assert.equal(res!.status(), 200)
  await until('live', () => page.evaluate(() => document.documentElement.hasAttribute('data-wp-live')))
  let s = await shown(page)
  assert.match(s.crumbs!, /\/ design \/ rt \/ The pieces$/)
  assert.equal(s.pageLink, '/design/rt')
  assert.match(s.text, /What the pieces are\. .*One piece.*Deeper down\./)
  assert.doesNotMatch(s.text, /Intro paragraph|Which one|Questions or remarks/)
  assert.match(s.title, /^The pieces · Round table/)
  // live: an edit to the section shows, one elsewhere doesn't add to it
  fs.writeFileSync(
    path.join(proj.dir, '.workpad/pages/design/rt.md'),
    PAGE.replace('What the pieces are.', 'What the pieces are, edited.').replace('Intro paragraph.', 'Intro, edited.'),
  )
  await until('the edit', () => page.getByText('What the pieces are, edited.').count())
  assert.doesNotMatch((await shown(page)).text, /Intro/)

  // a form: only it, answered from here, into the log
  await page.goto(proj.url('design/rt/~form:pick'))
  await until('the form', () => page.locator('form[name=pick]').count())
  s = await shown(page)
  assert.match(s.crumbs!, /\/ design \/ rt \/ form:pick$/)
  assert.doesNotMatch(s.text, /What the pieces|Below the form|Questions or remarks/)
  await page.check('input[value=Pears]')
  await page.click('form[name=pick] button')
  const answer = await until('the answer in the log', () => proj.events().find(e => e.type === 'pick'))
  assert.equal(answer.data.fruit, 'Pears')
  assert.equal(answer.page, 'design/rt')

  // a chat: the page's own, filling the window under the header, a message sent from it
  await page.goto(proj.url('design/rt/~chat:page'))
  await until('the chat', () => page.locator('.wp-chat-window[data-chat=page] textarea').count())
  s = await shown(page)
  assert.match(s.crumbs!, /\/ design \/ rt \/ chat:page$/)
  assert.doesNotMatch(s.text, /Round table|Which one/)
  const box = await page.evaluate(() => {
    const nav = document.querySelector('.wp-nav')!.getBoundingClientRect()
    const chat = document.querySelector('.wp-chat-block[data-fill]')!.getBoundingClientRect()
    const box = document.querySelector('.wp-chat-input')!.getBoundingClientRect()
    return { nav: Math.round(nav.bottom), top: Math.round(chat.top), bottom: Math.round(box.bottom) }
  })
  assert.ok(Math.abs(box.top - box.nav) <= 1, `under the header (${box.top} vs ${box.nav})`)
  assert.ok(Math.abs(box.bottom - 700) <= 1, `its box at the window's bottom (${box.bottom})`)
  await page.locator('.wp-chat-input textarea').fill('Hello from the part.')
  await page.locator('.wp-chat-input textarea').press('Enter')
  const said = await until('the message in the log', () =>
    proj.events().find(e => e.type === 'chat:message' && e.data.text === 'Hello from the part.'),
  )
  assert.equal(said.page, 'design/rt')
  assert.equal(said.data.chat, 'page')
  // the agent's answer shows there
  proj.cli(
    'append',
    '--page',
    'design/rt',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'page', text: 'Answered.' }),
  )
  await until('the answer', () => page.getByText('Answered.').count())
  assert.deepEqual(errors, [])
})

test(
  '`?chrome=none` on a part is bare; a part the page has not says so, with those it has',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { rt: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 800, height: 600 })
    await page.goto(`${proj.url('rt/~chat:page')}?chrome=none`)
    await until('the chat', () => page.locator('.wp-chat-window[data-chat=page] textarea').count())
    await until('live', () => page.evaluate(() => document.documentElement.hasAttribute('data-wp-live')))
    const s = await shown(page)
    assert.equal(s.crumbs, null, 'no header')
    assert.equal(s.bar, false, 'no bar')
    const l = await page.evaluate(() => {
      const chat = document.querySelector('.wp-chat-block[data-fill]')!.getBoundingClientRect()
      return {
        top: Math.round(chat.top),
        height: Math.round(chat.height),
        dock: document.querySelectorAll('[data-wp-chat-dock]').length,
      }
    })
    assert.deepEqual(l, { top: 0, height: 600, dock: 0 })

    const res = await page.goto(proj.url('rt/~form:nope'))
    assert.equal(res!.status(), 404)
    const text = await page.evaluate(() => document.getElementById('wp-main')!.textContent!.replace(/\s+/g, ' '))
    assert.match(text, /No part “form:nope” here/)
    const links = await page.$$eval('.wp-parts a', as => as.map(a => a.getAttribute('href')))
    assert.deepEqual(links, [
      '/rt/~round-table',
      '/rt/~the-pieces',
      '/rt/~one-piece',
      '/rt/~questions',
      '/rt/~form:pick',
      '/rt/~chat:page',
    ])
    // a page that isn't there is not found as ever
    assert.equal((await page.goto(proj.url('nope/~form:x')))!.status(), 404)
    assert.match(await page.evaluate(() => document.body.textContent!), /Not found/)
    // the project's files and workpad's own paths have no parts: a ~ there is part of a name
    assert.deepEqual(
      errors.filter(e => !/404/.test(e)),
      [],
    )
  },
)
