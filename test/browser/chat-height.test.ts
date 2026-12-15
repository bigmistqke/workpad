// A chat's `height`, with CSS's meanings. `auto` (`::chat{height=auto}`, and the page's own chat at
// the end) grows with its messages: no glimpse box, no scroll of its own, the page scrolls it. It
// has no Alt hint, and Alt + wheel over it scrolls the page. The page isn't
// moved to it as it loads; its messages are read as the page brings them into view; a link to one
// lands on it; its ↓ takes the page down to its end and puts the cursor in its box. A chat without
// a height grows too, wherever it is.
// `stretch` fills the view under the header and above the bar, its messages
// scrolling in it and its box in view; a length is that box.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Locator, Page } from 'playwright'
import { becomes, browser, project, until, type Project } from './project.ts'

const filler = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} of the page.`).join('\n\n')
const PAGE = `# P\n\n${filler}\n\n:::chat{name=talk height=auto}\n:::\n\n${filler}\n\n:::chat{name=glimpse}\n:::\n\n${filler}\n`

/** The agent's messages, each [chat, text], in one go (cliAll), on `page`. */
const sayAll = (proj: Project, messages: [chat: string, text: string][], page = 'p') =>
  proj.loggedAll(
    proj.cliAll(messages.map(([chat, text]) => ['append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })])),
  )

const list = (win: Locator) => win.locator(':scope > .wp-chat-home > .wp-chat > .wp-chat-messages')
const style = (win: Locator) =>
  list(win).evaluate(el => {
    const s = getComputedStyle(el)
    return { maxHeight: s.maxHeight, overflowY: s.overflowY, scrolls: el.scrollHeight > el.clientHeight + 1 }
  })
/** The ids of the messages the log has as read. */
const readIds = (proj: Project) =>
  new Set(proj.events().filter(e => e.type === 'workpad:flag' && e.data?.flag === 'seen').flatMap(e => (e.data?.ids ?? []) as string[]))
const inView = (page: Page, id: string) =>
  page.evaluate(id => {
    const r = document.getElementById(`message:${id}`)!.getBoundingClientRect()
    return r.bottom > 0 && r.top < innerHeight
  }, id)

test('a chat of height=auto grows with its messages and the page scrolls it', { timeout: 120000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const sent = sayAll(
    proj,
    Array.from({ length: 25 }, (_, i) =>
      [
        ['talk', `Talk ${i}: a line from the agent.`],
        ['page', `Page ${i}: a line from the agent.`],
        ['glimpse', `Glimpse ${i}: a line from the agent.`],
      ] as [string, string][],
    ).flat(),
  )
  const talk = sent.filter((_, i) => i % 3 === 0)
  const own = sent.filter((_, i) => i % 3 === 1)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const grown = page.locator('.wp-chat-window[data-chat=talk]')
  const pageChat = page.locator('.wp-chat-window[data-chat=page]')
  const glimpse = page.locator('.wp-chat-window[data-chat=glimpse]')
  for (const win of [grown, pageChat, glimpse])
    await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 25 || null)

  // the page stays at its top: neither grown chat took it to its newest message
  await page.waitForTimeout(500)
  await becomes(() => page.evaluate(() => scrollY), 0, 'the page was not moved')

  // grown, both the block and the page's own: no max height, no scroll of their own, no hint
  for (const win of [grown, pageChat]) {
    await becomes(() => win.getAttribute('data-wp-height'), 'auto')
    await becomes(() => style(win), { maxHeight: 'none', overflowY: 'visible', scrolls: false })
    await becomes(() => win.locator('[data-wp-dock]').count(), 1, 'it still docks')
    await becomes(() => win.locator(':scope > .wp-window-bar > [data-wp-unfold]').count(), 1, 'it still folds')
  }
  // a chat without a height, in the middle of the page: it grows as well
  await becomes(() => glimpse.getAttribute('data-wp-height'), 'auto')
  await becomes(() => style(glimpse), { maxHeight: 'none', overflowY: 'visible', scrolls: false })

  // reading: the page chat's first message is not read until the page brings it into view, and its
  // last not until then either
  await page.waitForTimeout(1200)
  assert.equal(readIds(proj).has(own[0]!.id), false, 'out of view: unread')
  await page.evaluate(id => {
    const r = document.getElementById(`message:${id}`)!.getBoundingClientRect()
    scrollBy(0, r.top - innerHeight / 2)
  }, own[0]!.id)
  await until('the first read', () => (readIds(proj).has(own[0]!.id) ? true : null))
  assert.equal(readIds(proj).has(own[24]!.id), false, 'the last, below the view: unread')
  await becomes(() => inView(page, own[24]!.id), false)

  // its ↓: the chat's end is below the view, so it shows, and takes the page down there
  const latest = pageChat.locator('.wp-chat-latest')
  await until('↓ shown', () => latest.isVisible().then(v => v || null))
  await latest.click()
  await until('at the end', () => inView(page, own[24]!.id).then(v => v || null))
  await until('the last read', () => (readIds(proj).has(own[24]!.id) ? true : null))
  await until('↓ gone', () => latest.isVisible().then(v => !v || null))
  await becomes(
    () => pageChat.evaluate(w => document.activeElement === w.querySelector('.wp-chat-input textarea')),
    true,
    'the cursor in its box',
  )

  // the hint and Alt + wheel: over a grown chat the wheel is the page's
  await grown.locator('.wp-chat-message').nth(5).scrollIntoViewIfNeeded()
  const over = (await grown.locator('.wp-chat-message').nth(5).boundingBox())!
  await page.mouse.move(over.x + 20, over.y + 5)
  await page.waitForTimeout(100)
  await becomes(() => grown.getAttribute('data-wp-scroll-hint'), null, 'no hint')
  const y0 = await page.evaluate(() => scrollY)
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, 200)
  await page.keyboard.up('Alt')
  await until('the page scrolled', async () => ((await page.evaluate(() => scrollY)) !== y0 ? true : null))

  // a link to a message in the middle of the grown chat lands on it, below the chat's sticky bar
  const mid = talk[12]!.id
  await page.goto(proj.url('p') + `#message:${mid}`)
  await until('its messages', async () => (await grown.locator('.wp-chat-message').count()) === 25 || null)
  await until('landed', async () =>
    (await page.evaluate(id => {
      const r = document.getElementById(`message:${id}`)!.getBoundingClientRect()
      const bar = document.querySelector('.wp-chat-window[data-chat=talk] > .wp-window-bar')!.getBoundingClientRect()
      return r.top >= bar.bottom - 1 && r.bottom < innerHeight
    }, mid)) || null,
  )

  // docked, it scrolls in the dock as any chat
  await pageChat.locator('[data-wp-dock]').click()
  await page.locator('[data-wp-docked]:popover-open').waitFor()
  const panel = page.locator('[data-wp-docked]:popover-open .wp-chat-messages')
  await until('all in the dock', async () => (await page.locator('[data-wp-docked]:popover-open .wp-chat-message').count()) === 25 || null)
  await becomes(() => panel.evaluate(el => el.scrollHeight > el.clientHeight + 1), true, 'it scrolls in the dock')
  assert.deepEqual(errors, [])
})

const BOXES = `# Boxes\n\n${filler}\n\n:::chat{name=full height=stretch}\n:::\n\n${filler}\n\n:::chat{name=box height=300}\n:::\n\n${filler}\n\n:::chat{name=rem height=20rem}\n:::\n\n${filler}\n`

test('height=stretch fills the view, its box in view; a length is that box', { timeout: 120000 }, async t => {
  const proj = await project({ pages: { p: BOXES } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(
    proj,
    Array.from({ length: 25 }, (_, i) =>
      ['full', 'box', 'rem'].map(chat => [chat, `${chat} ${i}: a line from the agent.`] as [string, string]),
    ).flat(),
  )
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const full = page.locator('.wp-chat-window[data-chat=full]')
  const box = page.locator('.wp-chat-window[data-chat=box]')
  const rem = page.locator('.wp-chat-window[data-chat=rem]')
  for (const win of [full, box, rem])
    await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 25 || null)

  // stretched: brought under the page's header, it reaches down to above the page's bar, its box
  // at its foot in the view, and its messages scroll in it under the plain wheel
  await becomes(() => full.getAttribute('data-wp-height'), 'stretch')
  await page.evaluate(() => {
    const win = document.querySelector('.wp-chat-window[data-chat=full]')!
    const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height')) || 0
    scrollTo({ top: scrollY + win.getBoundingClientRect().top - nav, behavior: 'instant' })
  })
  const geometry = await full.evaluate(win => {
    const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height')) || 0
    const bar = document.querySelector('#wp-bar')?.getBoundingClientRect()
    const r = win.getBoundingClientRect()
    const input = win.querySelector('textarea')!.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, nav, barTop: bar?.height ? bar.top : innerHeight, input: input.bottom, view: innerHeight }
  })
  const g = JSON.stringify(geometry)
  assert.ok(Math.abs(geometry.top - geometry.nav) <= 2, `its top under the header: ${g}`)
  assert.ok(geometry.bottom <= geometry.barTop + 1, `it ends above the bar: ${g}`)
  assert.ok(geometry.bottom > geometry.view - 120, `it fills the view: ${g}`)
  assert.ok(geometry.input <= geometry.barTop, `its box in view: ${g}`)
  // its messages more than it holds: waited for, as the last ones may still be laying out
  await until('its list overflows', async () => (await style(full)).scrolls || null, 10000)
  await becomes(async () => (await style(full)).overflowY, 'auto')
  const at = await list(full).evaluate(el => el.scrollTop)
  const over = (await list(full).boundingBox())!
  await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2)
  const y0 = await page.evaluate(() => scrollY)
  await page.mouse.wheel(0, -300)
  await until('its list scrolled', async () => ((await list(full).evaluate(el => el.scrollTop)) < at ? true : null))
  // the wheel went to the list, not the page (which it would move by 300): the page may still move
  // by a pixel, as the place is kept while what is above it settles (place.ts)
  const y1 = await page.evaluate(() => scrollY)
  assert.ok(Math.abs(y1 - y0) <= 2, `the page stayed: ${y0} → ${y1}`)

  // a length: that box, its messages a glimpse in it
  for (const [win, px] of [
    [box, 300],
    [rem, 320],
  ] as const) {
    await becomes(() => win.getAttribute('data-wp-height'), 'box')
    const height = await win.evaluate(el => el.getBoundingClientRect().height)
    assert.ok(Math.abs(height - px) <= 1, `${px}px tall: ${height}`)
    const s = await style(win)
    assert.equal(s.overflowY, 'hidden')
    assert.equal(s.scrolls, true)
  }
  // folded, a box is its bar alone
  await box.locator(':scope > .wp-window-bar').click()
  await until('folded', async () => ((await box.evaluate(el => el.getBoundingClientRect().height)) < 100 ? true : null))
  assert.deepEqual(errors, [])
})

test("the page's own chat grows, at its end and written anywhere else", { timeout: 120000 }, async t => {
  const proj = await project({
    pages: {
      // written by the page as its last block, a comment after it
      end: `# End\n\n${filler}\n\n:::chat[Talk here]{name=page}\n:::\n\n<!-- nothing to show -->\n`,
      // written in the middle
      middle: `# Middle\n\n:::chat{name=page}\n:::\n\n${filler}\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (const p of ['end', 'middle'])
    sayAll(
      proj,
      Array.from({ length: 25 }, (_, i) => ['page', `Line ${i}.`] as [string, string]),
      p,
    )
  await page.setViewportSize({ width: 1000, height: 900 })
  for (const [p, height] of [
    ['end', 'auto'],
    ['middle', 'auto'],
  ] as const) {
    await page.goto(proj.url(p))
    const win = page.locator('.wp-chat-window[data-chat=page]')
    await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 25 || null)
    await becomes(() => win.count(), 1, `${p}: one page chat`)
    await becomes(() => win.getAttribute('data-wp-height'), height, p)
    const s = await style(win)
    assert.equal(s.scrolls, false, `${p}: ${JSON.stringify(s)}`)
  }
  assert.deepEqual(errors, [])
})

test("a grown chat whose end is in view takes the page along to a new message; scrolled up, the page stays", { timeout: 120000 }, async t => {
  const proj = await project({
    pages: {
      // near the top, its end in view as the page opens, with messages enough to reach past the view
      p: `# Follow\n\nA line above.\n\n:::chat{name=talk height=auto}\n:::\n\n${filler}\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(proj, Array.from({ length: 3 }, (_, i) => ['talk', `Earlier ${i}.`] as [string, string]))
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 3 || null)
  // opening the page moves nothing
  await page.waitForTimeout(300)
  await becomes(() => page.evaluate(() => scrollY), 0, 'the page was not moved as it opened')

  // its end in view: each message that comes in is in view, the page going down with them by as
  // much as the chat grew, so its box stays where it was (it doesn't move down and back)
  const box = () => page.evaluate(() => Math.round(document.querySelector('.wp-chat-window[data-chat=talk] textarea')!.getBoundingClientRect().bottom))
  const at = await box()
  let last = ''
  for (let i = 0; i < 12; i++) {
    last = sayAll(proj, [['talk', `New ${i}: a message long enough to take a line or two in the chat, so that a few of them reach past the view.`]])[0].id
    await until(`message ${i}`, () => page.$(`[id="message:${last}"]`))
    await becomes(() => inView(page, last), true, `message ${i} in view`)
    await becomes(async () => Math.abs((await box()) - at) <= 1, true, `message ${i}: the box where it was, to the pixel`)
  }
  await becomes(() => page.evaluate(() => scrollY > 0), true, 'the page went down')

  // scrolled up to read back: a message that comes in leaves the page where it is
  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForTimeout(200)
  last = sayAll(proj, [['talk', 'One more, while the reader reads back.']])[0].id
  await until('the last message', () => page.$(`[id="message:${last}"]`))
  await page.waitForTimeout(300)
  await becomes(() => page.evaluate(() => scrollY), 0, 'the page stayed')
  assert.deepEqual(errors, [])
})

test('a message that comes in while the reader looks gets no "new" line; one out of view does, once it has waited', { timeout: 120000 }, async t => {
  const proj = await project({ pages: { p: `# New line\n\nA line above.\n\n:::chat{name=talk height=auto}\n:::\n\n${filler}\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(proj, [['talk', 'Earlier.']])
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('its message', async () => (await win.locator('.wp-chat-message').count()) === 1 || null)
  // what waited before the page opened is read as it is in view: no line stays
  await becomes(() => win.locator('.wp-chat-since').count(), 0, 'read, no line')
  // in view: watched from the moment it is drawn until it is read, the line never shows
  await page.evaluate(() => {
    const w = window as unknown as { sawLine: boolean }
    w.sawLine = false
    new MutationObserver(() => {
      if (document.querySelector('.wp-chat-window[data-chat=talk] .wp-chat-since')) w.sawLine = true
    }).observe(document.body, { childList: true, subtree: true })
  })
  const [inView_] = sayAll(proj, [['talk', 'Comes in while the reader looks.']])
  await until('it is drawn', () => page.$(`[id="message:${inView_.id}"]`))
  await until('it is read', () => (readIds(proj).has(inView_.id) ? true : null))
  await page.waitForTimeout(1800)
  await becomes(() => page.evaluate(() => (window as unknown as { sawLine: boolean }).sawLine), false, 'no line flashed')
  // out of view (scrolled down the page, past the chat): it waits unread, and gets its line
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  await page.waitForTimeout(300)
  const [away] = sayAll(proj, [['talk', 'Comes in while the reader is elsewhere.']])
  await until('it is drawn', () => page.$(`[id="message:${away.id}"]`))
  await becomes(
    () => page.evaluate(id => document.getElementById(`message:${id}`)?.previousElementSibling?.classList.contains('wp-chat-since') ?? false, away.id),
    true,
    'the line above it',
  )
  assert.deepEqual(errors, [])
})

test("a question's chat mid-page, the page going on below it in view, keeps its box where it is as a message comes in", { timeout: 120000 }, async t => {
  const proj = await project({
    pages: { p: `# Mid\n\n${filler}\n\n:::form[Which one?]{name=q}\n:radio[one]{name=x} :radio[two]{name=x}\n:::\n\n${filler}\n` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(proj, [['q', 'A first word on it.']])
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=q]')
  await until('its message', async () => (await win.locator('.wp-chat-message').count()) === 1 || null)
  // its box in the middle of the view, the page's text below it
  await win.locator('textarea').evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom - 350))
  await page.waitForTimeout(300)
  const box = () => page.evaluate(() => Math.round(document.querySelector('.wp-chat-window[data-chat=q] textarea')!.getBoundingClientRect().bottom))
  const at = await box()
  for (let i = 0; i < 4; i++) {
    const [m] = sayAll(proj, [['q', `Reply ${i}: long enough to take a line or two of the chat, so the chat grows by more than a little.`]])
    await until(`reply ${i}`, () => page.$(`[id="message:${m.id}"]`))
    await page.waitForTimeout(200)
    await becomes(async () => Math.abs((await box()) - at) <= 1, true, `reply ${i}: the box where it was, to the pixel`)
  }
  assert.deepEqual(errors, [])
})
