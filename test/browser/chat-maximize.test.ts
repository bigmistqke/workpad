// A chat on the page scrolls only when the reader turns it on: until then it has no scrollbar and the
// wheel scrolls the page over it, its newest message kept in view. Its maximize button maximizes
// it, and again restores it (a press on the background of its messages does nothing); the choice stays through the page's
// updates. A chat is minimized (folded), as it is, or maximized, never two at once: folding a
// maximized chat restores it, and maximizing a folded one unfolds it, its messages shown.
import { test } from 'node:test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { becomes, browser, folded, project, scrollList, steady, still, until } from './project.ts'

const say = (proj: Awaited<ReturnType<typeof project>>, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

test(
  'a chat on the page scrolls only once maximized; only its button toggles it',
  { timeout: 90000 },
  async t => {
    const filler = 'Some text of the page.\n\n'.repeat(40)
    const proj = await project({
      pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}` },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    for (let i = 0; i < 30; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
    await page.setViewportSize({ width: 1000, height: 1000 })
    await page.goto(proj.url('p'))
    const win = page.locator('.wp-chat-window[data-chat=talk]')
    const scroller = win.locator('.wp-chat-home .wp-chat-messages')
    const button = win.locator('[data-wp-chat-maximize]')
    await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 30 || null)
    const overflow = () => scroller.evaluate(s => getComputedStyle(s).overflowY)
    const gap = () => scroller.evaluate(s => s.scrollHeight - s.scrollTop - s.clientHeight)
    await scroller.scrollIntoViewIfNeeded()
    await until('overflowing, at the newest', async () =>
      (await scroller.evaluate(s => s.scrollHeight > s.clientHeight + 100)) && (await gap()) < 2 ? true : null,
    )

    // the message list is what scrolls; the box is not in it
    await becomes(() => scroller.locator('textarea').count(), 0, 'the box is outside the list')
    await becomes(() => win.locator('.wp-chat-home > .wp-chat > .wp-chat-messages').count(), 1)
    await becomes(() => win.locator('textarea').evaluate(el => !el.closest('.wp-chat-messages')), true)

    // off: no scrollbar, kept at the newest, the wheel goes to the page
    await becomes(() => button.getAttribute('aria-pressed'), 'false')
    await becomes(() => button.getAttribute('aria-label'), 'Maximize the chat')
    await becomes(overflow, 'hidden')
    const box = (await scroller.boundingBox())!
    const wheel = async () => {
      await page.mouse.move(box.x + box.width / 2, box.y + 10)
      await page.mouse.wheel(0, -150)
      await still()
    }
    const y0 = await page.evaluate(() => scrollY)
    await wheel()
    await becomes(async () => await page.evaluate(() => scrollY) !== y0, true, 'the page scrolled')
    await becomes(async () => (await gap()) < 2, true, 'the chat stayed at the newest')

    // the button's colour: muted; not lit over a bubble nor over the empty space beside one
    const colour = () => button.evaluate(el => getComputedStyle(el).color)
    const muted = await colour()
    await scroller.scrollIntoViewIfNeeded()
    const lastBubble = (await win.locator('.wp-chat-message .wp-chat-bubble').last().boundingBox())!
    const listBox = (await scroller.boundingBox())!
    await page.mouse.move(lastBubble.x + 5, lastBubble.y + 5)
    await still()
    await becomes(colour, muted, 'a bubble does not light it')
    await page.mouse.move(listBox.x + listBox.width - 6, lastBubble.y + 5)
    await still()
    const text = await page.evaluate(() => getComputedStyle(document.body).color)
    await becomes(colour, muted, 'the background does not light it')
    await page.mouse.move(5, 5)

    // a bubble does not toggle it
    await win.locator('.wp-chat-message .wp-chat-bubble').last().click()
    await becomes(() => button.getAttribute('aria-pressed'), 'false')
    await becomes(overflow, 'hidden')

    // nor does its background: a press there does nothing
    await scroller.scrollIntoViewIfNeeded()
    const area = (await scroller.boundingBox())!
    const cappedHeight = area.height
    await page.mouse.click(area.x + area.width - 4, area.y + area.height / 2)
    await becomes(() => button.getAttribute('aria-pressed'), 'false', 'a press on the background: not maximized')
    await becomes(() => win.getAttribute('data-wp-chat-maximized'), null)
    await becomes(() => win.getAttribute('data-wp-docked'), null)
    await page.keyboard.down('Shift')
    await page.mouse.click(area.x + area.width - 4, area.y + area.height / 2)
    await page.keyboard.up('Shift')
    await becomes(() => win.getAttribute('data-wp-chat-maximized'), null, 'Shift + press: not maximized')
    await becomes(() => win.getAttribute('data-wp-docked'), null, 'Shift + press: not docked')
    // its button does
    await button.click()
    await becomes(() => button.getAttribute('aria-pressed'), 'true')
    await becomes(() => button.getAttribute('aria-label'), 'Restore the chat')
    await becomes(overflow, 'auto')
    await becomes(() => win.getAttribute('data-wp-chat-maximized'), '')
    await steady('the page scrolled to the chat', () => page.evaluate(() => scrollY))
    const y1 = await page.evaluate(() => scrollY)
    const top0 = await scroller.evaluate(s => s.scrollTop)
    // the whole chat is in view: under the header, down to just above the bar (which stays), its
    // box in view
    const place = await page.evaluate(() => {
      const w = document.querySelector('.wp-chat-window[data-chat=talk]')!.getBoundingClientRect()
      const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height')) || 0
      const box = document.querySelector('.wp-chat-window[data-chat=talk] textarea')!.getBoundingClientRect()
      return {
        top: w.top,
        bottom: w.bottom,
        nav,
        boxBottom: box.bottom,
        view: innerHeight,
        barTop: document.querySelector('#wp-bar')!.getBoundingClientRect().top,
      }
    })
    assert.ok(place.top >= place.nav - 1 && place.top < place.nav + 40, `under the header ${JSON.stringify(place)}`)
    assert.ok(place.bottom <= place.barTop && place.bottom >= place.barTop - 20, `it reaches just above the bar ${JSON.stringify(place)}`)
    assert.ok(place.boxBottom <= place.view, `its box in view ${JSON.stringify(place)}`)
    const grown = await scroller.evaluate(s => s.clientHeight)
    assert.ok(grown > cappedHeight, 'the list grew')
    // maximized: the accent, white while the button is hovered, the accent again away
    await win.locator('textarea').hover() // inside the chat, off its background
    await steady('the colours settled', colour)
    const accent = await page.evaluate(
      () => getComputedStyle(document.querySelector('.wp-chat-window[data-wp-chat-maximized] [data-wp-chat-maximize]')!).color,
    )
    assert.notEqual(accent, text, 'accent maximized')
    await button.hover()
    await until('white over the button', async () => ((await colour()) === text ? true : null))
    await becomes(colour, text, 'hovering the button maximized: white')
    await win.locator('textarea').hover()
    await until('the accent away', async () => ((await colour()) === accent ? true : null))
    await becomes(colour, accent, 'away: the accent')
    const now = (await scroller.boundingBox())!
    await page.mouse.move(now.x + now.width / 2, now.y + 20)
    await page.mouse.wheel(0, -150)
    await until('the chat scrolled', async () => ((await scroller.evaluate(s => s.scrollTop)) < top0 ? true : null))
    await becomes(async () => (await scroller.evaluate(s => s.scrollTop)) < top0, true, 'the chat scrolled')
    await becomes(() => page.evaluate(() => scrollY), y1, 'not the page')
    // while on the page stays: the wheel at the chat's end, and over the page's text
    await scroller.evaluate(s => (s.scrollTop = 0))
    await page.mouse.wheel(0, -300)
    await still()
    await becomes(() => page.evaluate(() => scrollY), y1, 'the chat at its top: the page not moved')
    await page.mouse.move(20, 300)
    await page.mouse.wheel(0, 300)
    await still()
    await becomes(() => page.evaluate(() => scrollY), y1, 'the wheel over the page text: not moved')
    // the scrollbar is flush with the window's inner right edge
    const edge = await win.evaluate((w: HTMLElement) => {
      const r = w.querySelector('.wp-chat-messages')!.getBoundingClientRect().right
      const border = w.offsetWidth - w.clientWidth - w.clientLeft
      return { list: r, inner: w.getBoundingClientRect().right - border }
    })
    assert.equal(
      Math.round(edge.list),
      Math.round(edge.inner),
      `the scrollbar at the window's edge ${JSON.stringify(edge)}`,
    )
    // scrolled up to read: the pill to the newest shows
    const latest = win.locator('.wp-chat-latest')
    await scroller.evaluate(s => (s.scrollTop = 300))
    await latest.waitFor({ state: 'visible' })

    // it survives the page's update and a message
    proj.page('p', `# P\n\n${filler}:::chat{name=talk}\n:::\n\nAdded.\n\n${filler}`)
    await until('the page updated', () => page.locator('text=Added.').count())
    say(proj, 'talk', 'one more')
    await until('the message', async () => (await win.locator('.wp-chat-message').count()) === 31 || null)
    await becomes(() => button.getAttribute('aria-pressed'), 'true')
    await becomes(overflow, 'auto')

    // scrolled up, the agent's message doesn't pull them down: the pill counts it, a line marks it
    await until('the pill counts it', async () =>
      (await latest.innerText()).replace(/\s+/g, ' ') === '↓ 1 new' ? true : null,
    )
    const since = win.locator('.wp-chat-since')
    await becomes(() => since.count(), 1)
    await becomes(
      () => since.evaluate(el => el.nextElementSibling?.textContent?.includes('one more')),
      true,
      'above it',
    )
    await latest.click()
    await until('at the newest', async () => ((await gap()) < 2 ? true : null))
    await until('read: the line and the pill gone', async () =>
      (await since.count()) === 0 && (await latest.isHidden()) ? true : null,
    )
    await scroller.evaluate(s => (s.scrollTop = 300))

    // the reader's own message scrolls them to the newest, a new one of the agent's does not
    await becomes(() => scroller.evaluate(s => s.scrollTop), 300, 'not moved by the message')
    await win.locator('textarea').fill('my own')
    await win.locator('textarea').press('Enter')
    await until('shown at the newest', async () => ((await gap()) < 2 ? true : null))
    // sent and confirmed, then read back up
    await until('sent', () => proj.events().find(e => e.data?.text === 'my own') ?? null)
    await steady('the list settled', () => scroller.evaluate(s => s.scrollHeight))
    await scrollList(scroller, 300)
    await still()

    // the button turns it off, the messages where they were; the keyboard does too
    await becomes(() => scroller.evaluate(s => s.scrollTop), 300, 'not moved by the message')
    await button.click()
    await becomes(() => button.getAttribute('aria-pressed'), 'false')
    await becomes(overflow, 'hidden')
    await becomes(() => win.getAttribute('data-wp-chat-maximized'), null)
    await becomes(() => scroller.evaluate(s => s.scrollTop), 300, 'where the reader left them')
    // the pill still shows, off too, and takes them to the newest
    await latest.waitFor({ state: 'visible' })
    await latest.click()
    await until('at the newest', async () => ((await gap()) < 2 ? true : null))
    await becomes(() => latest.isHidden(), true, 'the pill gone at the end')
    await becomes(() => scroller.evaluate(s => s.clientHeight), cappedHeight, 'its height back')
    const y2 = await page.evaluate(() => scrollY)
    await page.mouse.move(20, 300)
    await page.mouse.wheel(0, 200)
    await until('the page scrolls again', async () => ((await page.evaluate(() => scrollY)) !== y2 ? true : null))
    await becomes(async () => await page.evaluate(() => scrollY) !== y2, true, 'the page scrolls again')
    await button.focus()
    await page.keyboard.press('Enter')
    await becomes(() => button.getAttribute('aria-pressed'), 'true')
    await page.keyboard.press('Space')
    await becomes(() => button.getAttribute('aria-pressed'), 'false')
    assert.deepEqual(errors, [])
  },
)

test('maximized, a chat ends above the dock while a chat is docked, and grows back when it closes', { timeout: 60000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({ pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n:::chat{name=side}\n:::\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 20; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
  say(proj, 'side', 'in the dock')
  await page.setViewportSize({ width: 1000, height: 1000 })
  await page.goto(`${proj.url('p')}?dock=chat:side`)
  const dock = page.locator('[data-wp-docked]:popover-open')
  await dock.waitFor({ state: 'visible' })
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 20 || null)
  await win.locator('[data-wp-chat-maximize]').click()
  await until('on', async () => ((await win.getAttribute('data-wp-chat-maximized')) === '' ? true : null))
  await still()
  const rect = () => win.evaluate(w => w.getBoundingClientRect().toJSON() as DOMRect)
  // the dock open: the maximized chat ends at or above its top, not under it
  const dockTop = await dock.evaluate(d => d.getBoundingClientRect().top)
  const docked = await rect()
  assert.ok(docked.bottom <= dockTop, `it ends above the dock ${JSON.stringify({ bottom: docked.bottom, dockTop })}`)
  // the docked chat put back: the maximized chat grows back to the view's foot
  await page.locator('[data-wp-docked] .wp-dock-close').click()
  await page.locator('[data-wp-docked]').waitFor({ state: 'detached' })
  await still()
  const free = await rect()
  const view = await page.evaluate(() => innerHeight)
  assert.ok(free.height > docked.height, `it grows back ${JSON.stringify({ docked: docked.height, free: free.height })}`)
  const barTop = await page.locator('#wp-bar').evaluate(el => el.getBoundingClientRect().top)
  assert.ok(free.bottom <= barTop && free.bottom >= barTop - 20, `to just above the bar ${JSON.stringify({ bottom: free.bottom, barTop, view })}`)
  assert.deepEqual(errors, [])
})

test('maximized, a chat keeps the bar and ends above it', { timeout: 60000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({ pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 20; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('its messages', async () => ((await win.locator('.wp-chat-message').count()) === 20 ? true : null))
  await win.locator('[data-wp-chat-maximize]').click()
  await until('maximized', async () => ((await win.getAttribute('data-wp-chat-maximized')) === '' ? true : null))
  await still()
  const bar = page.locator('#wp-bar')
  await becomes(() => bar.isVisible(), true, 'the bar stays while the chat is maximized')
  const barTop = await bar.evaluate(el => el.getBoundingClientRect().top)
  const bottom = await win.evaluate(w => w.getBoundingClientRect().bottom)
  assert.ok(bottom <= barTop && bottom >= barTop - 20, `it ends just above the bar ${JSON.stringify({ bottom, barTop })}`)
  assert.deepEqual(errors, [])
})

test('maximized, a chat hides the toasts; restored, they are back', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n:::chat{name=talk}\n:::\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'talk', 'A line of talk.')
  await page.goto(proj.url('p'))
  const plan = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-plan-')), 'plan.md')
  fs.writeFileSync(plan, '# Probe\n\n:::timeline\n- [ ] One\n- [ ] Two\n:::\n')
  proj.cli('task', 'new', 'p', 'probe', '--file', plan)
  proj.cli('task', 'log', 'p', 'probe', 'a note')
  const toast = page.locator('.wp-toast').first()
  await toast.waitFor()
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await win.locator('[data-wp-chat-maximize]').click()
  await until('maximized', async () => ((await win.getAttribute('data-wp-chat-maximized')) === '' ? true : null))
  await becomes(() => toast.isVisible(), false, 'no toast over a maximized chat')
  await win.locator('[data-wp-chat-maximize]').click()
  await until('restored', async () => ((await win.getAttribute('data-wp-chat-maximized')) === null ? true : null))
  await becomes(() => toast.isVisible(), true, 'the toast is back once the chat is restored')
  assert.deepEqual(errors, [])
})

test('a chat folded and unfolded shows its messages where they were', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\nSome text.\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 30; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
  await page.setViewportSize({ width: 1000, height: 1000 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  const scroller = win.locator('.wp-chat-messages')
  const fold = win.locator('.wp-window-fold')
  await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 30 || null)
  const gap = () => scroller.evaluate(s => s.scrollHeight - s.scrollTop - s.clientHeight)
  await until('at the newest', async () => ((await gap()) < 2 ? true : null))
  // in the middle: folded and unfolded, the same place
  await scrollList(scroller, 250)
  await fold.click()
  await until('folded', async () => ((await folded(win)) || null))
  await fold.click()
  await until('unfolded', async () => (!(await folded(win)) || null))
  await becomes(() => scroller.evaluate(s => s.scrollTop), 250, 'where it was')
  // at the end: a message comes in while folded, and unfolded it is at the newest
  await scrollList(scroller, 'end')
  await fold.click()
  await until('folded', async () => ((await folded(win)) || null))
  say(proj, 'talk', 'while folded')
  await until('it is in', async () => (await win.locator('.wp-chat-message').count()) === 31 || null)
  await fold.click()
  await until('unfolded', async () => (!(await folded(win)) || null))
  await becomes(async () => (await gap()) < 2, true, 'at the newest')
  assert.deepEqual(errors, [])
})

test('maximized, the page around the chat puts it back: a click, a link and Esc', { timeout: 60000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({
    pages: {
      p: `# P\n\nThe [link](#elsewhere) here.\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}\n\n## Elsewhere\n\nEnd.\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 20; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  const button = win.locator('[data-wp-chat-maximize]')
  await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 20 || null)
  const text = await page.evaluate(() => getComputedStyle(document.body).color)
  const colour = () => button.evaluate(el => getComputedStyle(el).color)
  const isMaximized = async () => (await button.getAttribute('aria-pressed')) === 'true'
  const maximize = async () => {
    await button.click()
    await until('maximized', async () => ((await isMaximized()) ? true : null))
  }
  const paragraph = () => page.locator('#wp-main > p', { hasText: 'Some text of the page.' }).first()

  // a click on page text
  await maximize()
  const accent = await colour()
  assert.notEqual(accent, text)
  // the page's margin, beside the text: white over it; a click on it restores the chat
  const spot = { x: 20, y: 400 }
  await page.mouse.move(spot.x, spot.y)
  await until('white over the page', async () => ((await colour()) === text ? true : null))
  await becomes(colour, text, 'over the page: white')
  await page.mouse.click(spot.x, spot.y)
  await until('restored', async () => ((await isMaximized()) ? null : true))
  await becomes(() => page.evaluate(() => document.documentElement.hasAttribute('data-wp-chat-maximized')), false)
  const y = await page.evaluate(() => scrollY)
  await page.mouse.wheel(0, 200)
  await until('the page scrolls again', async () => ((await page.evaluate(() => scrollY)) !== y ? true : null))
  await becomes(async () => await page.evaluate(() => scrollY) !== y, true, 'the page scrolls again')

  // Esc
  await maximize()
  await page.keyboard.press('Escape')
  await until('restored by Esc', async () => ((await isMaximized()) ? null : true))

  // a link outside: it does its own thing, and the chat is restored
  await page.evaluate(() => {
    const a = document.createElement('a')
    a.href = '#elsewhere'
    a.textContent = 'go'
    a.style.cssText = 'position:fixed;left:10px;top:400px;z-index:5'
    document.body.append(a)
  })
  await maximize()
  await page.mouse.move(5, 5)
  await page.locator('body > a[href="#elsewhere"]').click()
  await until('restored by a link', async () => ((await isMaximized()) ? null : true))
  await becomes(() => page.evaluate(() => location.hash), '#elsewhere', 'the link went where it goes')
  assert.deepEqual(errors, [])
})

test('maximized, pressing the bar unread pill restores the chat and goes to the unread message', { timeout: 90000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({ pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}:::chat{name=other}\n:::\n\n${filler}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 20; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
  say(proj, 'other', 'an older message')
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('its messages', async () => ((await win.locator('.wp-chat-message').count()) === 20 ? true : null))
  await win.locator('[data-wp-chat-maximize]').click()
  await until('maximized', async () => ((await win.getAttribute('data-wp-chat-maximized')) === '' ? true : null))
  say(proj, 'other', 'a new message, unread')
  const pill = page.locator('#wp-bar [data-pill=unread]')
  await pill.waitFor({ state: 'visible' })
  await pill.click()
  await until('restored', async () => ((await win.getAttribute('data-wp-chat-maximized')) === null ? true : null))
  const other = page.locator('.wp-chat-window[data-chat=other]')
  await until('the other chat in view', async () => {
    const box = await other.boundingBox()
    return box && box.y < 900 && box.y + box.height > 0 ? true : null
  })
  await becomes(
    () => page.evaluate(() => document.documentElement.hasAttribute('data-wp-chat-maximized')),
    false,
    'the page free',
  )
  assert.deepEqual(errors, [])
})

test('maximized, `workpad scroll` to elsewhere on the page restores the chat', { timeout: 90000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({ pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}## Far below\n\nEnd.\n\n${filler}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 20; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('its messages', async () => ((await win.locator('.wp-chat-message').count()) === 20 ? true : null))
  // the CLI reaches a tab only once its live channel is connected, which comes after the page has loaded
  await until('the live channel', () => page.evaluate(() => 'wpLive' in document.documentElement.dataset || null))
  await win.locator('[data-wp-chat-maximize]').click()
  await until('maximized', async () => ((await win.getAttribute('data-wp-chat-maximized')) === '' ? true : null))
  await proj.cli('scroll', 'p', 'Far below')
  await until('restored', async () => ((await win.getAttribute('data-wp-chat-maximized')) === null ? true : null))
  await until('the heading in view', async () => {
    const box = await page.locator('h2', { hasText: 'Far below' }).boundingBox()
    return box && box.y >= 0 && box.y < 300 ? true : null
  })
  assert.deepEqual(errors, [])
})

test('maximized, a link to a place on the page restores the chat and goes there', { timeout: 90000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({
    pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}\n\n## What the probe found\n\nEnd.\n\n${filler}` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 20; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
  say(
    proj,
    'talk',
    'See [the probe](#what-the-probe-found), [again](/p#what-the-probe-found), [other](/other) and [outside](https://example.com/x).',
  )
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  const button = win.locator('[data-wp-chat-maximize]')
  await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 21 || null)
  const isMaximized = async () => (await button.getAttribute('aria-pressed')) === 'true'
  const maximize = async () => {
    await button.click()
    await until('maximized', async () => ((await isMaximized()) ? true : null))
  }
  const placed = () =>
    page.evaluate(() => {
      const h = document.querySelector('#wp-main h2')!.getBoundingClientRect()
      const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height')) || 0
      return h.top >= nav - 1 && h.top < innerHeight / 2
    })

  // a link to another page, or outside, does not restore it (the click is held back here,
  // after the chat has seen it, to look)
  await maximize()
  await page.evaluate(() => {
    const seen: [string | null, boolean][] = []
    ;(window as any).seen = seen
    document.addEventListener('click', e => {
      const a = (e.target as Element).closest('a')
      if (!a || !a.closest('.wp-chat-message') || !a.getAttribute('href')!.match(/other|example/)) return
      seen.push([a.textContent, !!document.querySelector('.wp-chat-window[data-wp-chat-maximized]')])
      e.preventDefault()
    })
  })
  await win.locator('.wp-chat-message a', { hasText: 'other' }).click()
  await win.locator('.wp-chat-message a', { hasText: 'outside' }).click()
  await becomes(() => page.evaluate(() => (window as any).seen), [
    ['other', true],
    ['outside', true],
  ])
  await becomes(isMaximized, true, 'still maximized')

  // a link to a heading on the page, in a message: restored, the heading in view under the header
  await win.locator('.wp-chat-message a', { hasText: 'the probe' }).click()
  await until('restored', async () => ((await isMaximized()) ? null : true))
  await becomes(() => page.evaluate(() => document.documentElement.hasAttribute('data-wp-chat-maximized')), false)
  await until('the heading in view', async () => ((await placed()) ? true : null))
  await becomes(() => page.evaluate(() => location.hash), '#what-the-probe-found')

  // again, by the page's whole URL, with the hash already the link's: no hashchange, still goes there
  await win.scrollIntoViewIfNeeded()
  await maximize()
  await win.locator('.wp-chat-message a', { hasText: 'again' }).click()
  await until('restored again', async () => ((await isMaximized()) ? null : true))
  await until('the heading in view again', async () => ((await placed()) ? true : null))
  assert.deepEqual(errors, [])
})

test(
  'the bar folds on a press, so hovering it lights the chevron; a button of it lights only itself',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    say(proj, 'talk', 'hello')
    await page.setViewportSize({ width: 1000, height: 800 })
    await page.goto(proj.url('p'))
    const bar = page.locator('.wp-chat-window[data-chat=talk] > .wp-window-bar')
    const chevron = bar.locator('.wp-window-fold')
    await chevron.waitFor()
    const colour = () => chevron.evaluate(el => getComputedStyle(el).color)
    const text = await page.evaluate(() => getComputedStyle(document.body).color)
    await page.mouse.move(5, 5)
    const muted = await colour()
    assert.notEqual(muted, text)
    await bar.locator('.wp-window-title').hover()
    await until('lit over the title', async () => ((await colour()) === text ? true : null))
    await becomes(colour, text, 'over the title: lit')
    await bar.locator('[data-wp-dock]').hover()
    await until('only the button hovered lit', async () => ((await colour()) === muted ? true : null))
    await becomes(colour, muted, 'over another button: only that one')
    await chevron.hover()
    await until('lit over the chevron', async () => ((await colour()) === text ? true : null))
    await becomes(colour, text, 'over the chevron itself')
    assert.deepEqual(errors, [])
  },
)

test('Alt + wheel over a capped chat scrolls its list; a plain wheel scrolls the page', { timeout: 90000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({ pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}` } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 30; i++) say(proj, 'talk', `Message ${i}: a line of talk from the agent.`)
  await page.setViewportSize({ width: 1000, height: 1000 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  const scroller = win.locator('.wp-chat-home .wp-chat-messages')
  await until('its messages', async () => ((await win.locator('.wp-chat-message').count()) === 30 ? true : null))
  await scroller.scrollIntoViewIfNeeded()
  await until('at the newest', async () =>
    (await scroller.evaluate(s => s.scrollHeight - s.scrollTop - s.clientHeight)) < 2 ? true : null,
  )
  const box = (await scroller.boundingBox())!
  const top = () => scroller.evaluate(s => s.scrollTop)
  const bar = win.locator('.wp-window-bar')
  const hint = () => bar.evaluate(el => getComputedStyle(el, '::after').opacity)

  // the hint shows while the pointer is over the chat
  await page.mouse.move(box.x + box.width - 6, box.y + box.height / 2)
  await page.mouse.move(box.x + box.width - 7, box.y + box.height / 2)
  await until('the hint', async () => (Number(await hint()) > 0 ? true : null))
  await becomes(async () => /scroll/.test((await bar.getAttribute('data-wp-scroll-hint-text')) ?? ''), true)
  // Alt held: it lights up
  const hintColour = () => bar.evaluate(el => getComputedStyle(el, '::after').color)
  const muted = await hintColour()
  await page.keyboard.down('Alt')
  await until('lit', async () => ((await hintColour()) !== muted ? true : null))
  await page.keyboard.up('Alt')
  await until('back', async () => ((await hintColour()) === muted ? true : null))
  // over a bubble, and over the box, too; away from the chat, not
  await page.mouse.move(5, 5)
  await until('the hint gone', async () => (Number(await hint()) === 0 ? true : null))
  await win.locator('.wp-chat-message .wp-chat-bubble').last().hover()
  await until('the hint over a bubble', async () => (Number(await hint()) > 0 ? true : null))
  await win.locator('textarea').hover()
  await becomes(async () => Number(await hint()) > 0, true, 'the hint over the box')

  // plain wheel: the page, not the list
  await page.mouse.move(box.x + box.width / 2, box.y + 10)
  const list0 = await top()
  const y0 = await page.evaluate(() => scrollY)
  await page.mouse.wheel(0, -150)
  await until('the page scrolled', async () => ((await page.evaluate(() => scrollY)) !== y0 ? true : null))
  await becomes(async () => await page.evaluate(() => scrollY) !== y0, true, 'the page scrolled')
  await becomes(top, list0, 'the list did not')

  // Alt + wheel: the list, not the page, and the button to the newest shows
  await scroller.scrollIntoViewIfNeeded()
  const box2 = (await scroller.boundingBox())!
  await page.mouse.move(box2.x + box2.width / 2, box2.y + 10)
  const y1 = await page.evaluate(() => scrollY)
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, -200)
  await until('the list scrolled up', async () => ((await top()) < list0 - 100 ? true : null))
  await page.keyboard.up('Alt')
  await becomes(async () => (await top()) < list0 - 100, true, 'the list scrolled up')
  await becomes(() => page.evaluate(() => scrollY), y1, 'the page did not')
  await becomes(() => scroller.evaluate(s => s.hasAttribute('data-wp-below')), true, 'the pill to the newest shows')
  await becomes(() => win.evaluate(w => w.hasAttribute('data-wp-chat-maximized')), false, 'not maximized')

  // maximized, it shows the same messages: the one at the list's top still in view (it grows
  // below, as far as there are messages to show; more than that, the list's end comes up)
  const firstShown = () =>
    scroller.evaluate(s => {
      const top = s.getBoundingClientRect().top
      return [...s.querySelectorAll('.wp-chat-message')].find(m => m.getBoundingClientRect().bottom > top + 1)?.id ?? ''
    })
  const shownAt = (id: string) =>
    scroller.evaluate((s, id) => {
      const m = document.getElementById(id)!.getBoundingClientRect()
      const box = s.getBoundingClientRect()
      return m.bottom > box.top && m.top < box.bottom
    }, id)
  const before = await firstShown()
  await win.locator('[data-wp-chat-maximize]').click()
  await until('the same place maximized', async () => (before && (await shownAt(before)) ? true : null))
  await becomes(async () => before && (await shownAt(before)), true, 'the same place maximized')
  await win.locator('[data-wp-chat-maximize]').click()
  await until('restored', async () => ((await win.getAttribute('data-wp-chat-maximized')) === null ? true : null))
  await steady('the page settled', () => page.evaluate(() => scrollY))

  // one gesture goes to one place: Alt let go mid-gesture (a trackpad's momentum goes on), the rest
  // still scrolls the list; a new gesture after a pause goes to the page
  await scroller.scrollIntoViewIfNeeded()
  const box3 = (await scroller.boundingBox())!
  await page.mouse.move(box3.x + box3.width / 2, box3.y + 10)
  const y2 = await page.evaluate(() => scrollY)
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, -60)
  await page.keyboard.up('Alt')
  const mid = await top()
  const t0 = Date.now()
  // momentum, without Alt: it may start faster than the hand ended, then slows
  for (const d of [-90, -50, -40, -30, -20]) await page.mouse.wheel(0, d)
  await page.waitForTimeout(50)
  const end = await top()
  assert.ok(end < mid - 60, `the momentum after Alt scrolled the list ${JSON.stringify({ mid, end, ms: Date.now() - t0 })}`)
  await becomes(() => page.evaluate(() => scrollY), y2, 'and not the page')
  // the hand again: it stopped the momentum, so its scroll comes after a pause; the page's
  await page.waitForTimeout(160)
  await page.mouse.wheel(0, -80)
  await until('the page scrolled by hand', async () => ((await page.evaluate(() => scrollY)) !== y2 ? true : null))
  await becomes(top, end, 'the list stays')
  await becomes(
    async () => await page.evaluate(() => scrollY) !== y2,
    true,
    'a scroll by hand without Alt scrolls the page',
  )

  // Alt + wheel over plain page text still scrolls the page
  await page.evaluate(() => scrollTo(0, 0))
  await page.mouse.move(300, 300)
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, 200)
  await until('the page scrolled with Alt over text', async () => ((await page.evaluate(() => scrollY)) > 0 ? true : null))
  await page.keyboard.up('Alt')
  await becomes(async () => (await page.evaluate(() => scrollY)) > 0, true, 'the page scrolled with Alt over text')
})

test('a press on a chat background does nothing; no scroll hint without more messages', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${'Some text.\n\n'.repeat(10)}:::chat{name=talk}\n:::\n` } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 3; i++) say(proj, 'talk', `Message ${i}.`)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('messages', async () => ((await win.locator('.wp-chat-message').count()) === 3 ? true : null))
  const box = (await win.locator('.wp-chat-home .wp-chat-messages').boundingBox())!
  const spot = { x: box.x + box.width - 6, y: box.y + box.height - 4 }
  // nothing to scroll: no hint
  await page.mouse.move(spot.x, spot.y)
  await page.mouse.move(spot.x - 1, spot.y)
  await still()
  await becomes(() => win.evaluate(w => w.hasAttribute('data-wp-scroll-hint')), false, 'no hint without more messages')
  const state = () => win.evaluate(w => [w.hasAttribute('data-wp-chat-maximized'), w.hasAttribute('data-wp-docked')])
  await page.mouse.click(spot.x, spot.y)
  await still()
  await becomes(state, [false, false], 'a press does nothing')
  await page.keyboard.down('Shift')
  await page.mouse.click(spot.x, spot.y)
  await page.keyboard.up('Shift')
  await still()
  await becomes(state, [false, false], 'Shift + press does nothing')
})

test('a chat is minimized, as it is, or maximized, never two at once', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${'Some text.\n\n'.repeat(10)}:::chat{name=talk}\n:::\n\n${'More text.\n\n'.repeat(10)}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 3; i++) say(proj, 'talk', `Message ${i}.`)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('messages', async () => ((await win.locator('.wp-chat-message').count()) === 3 ? true : null))
  const button = win.locator(':scope > .wp-window-bar [data-wp-chat-maximize]')
  const chevron = win.locator(':scope > .wp-window-bar > [data-wp-unfold]')
  const title = win.locator(':scope > .wp-window-bar .wp-window-title')
  const maximized = () => win.evaluate(w => w.hasAttribute('data-wp-chat-maximized'))
  const locked = () => page.evaluate(() => document.documentElement.hasAttribute('data-wp-chat-maximized'))
  const messagesShown = async () => {
    for (const m of await win.locator('.wp-chat-message').all()) if (!(await m.isVisible())) return false
    return true
  }
  if (await folded(win)) await chevron.click()
  await becomes(() => folded(win), false)

  // maximized, its chevron minimizes it: no longer maximized, the page free
  await button.click()
  await until('maximized', async () => (await maximized()) || null)
  await chevron.click()
  await until('restored by the chevron', async () => ((await maximized()) ? null : true))
  await becomes(() => folded(win), true, 'minimized')
  await becomes(locked, false, 'the page free')
  await becomes(() => button.getAttribute('aria-pressed'), 'false')

  // minimized, maximize: no longer minimized, its messages shown in the full window
  await button.click()
  await until('maximized', async () => (await maximized()) || null)
  await becomes(() => folded(win), false, 'unfolded')
  await becomes(locked, true)
  await until('its messages shown', async () => (await messagesShown()) || null)
  await becomes(() => win.locator('.wp-chat-home textarea').isVisible(), true, 'its box shows')

  // maximized, a press on its bar minimizes it too
  await title.click()
  await until('restored by the bar', async () => ((await maximized()) ? null : true))
  await becomes(() => folded(win), true, 'minimized by the bar')
  await becomes(locked, false)

  // restoring from maximized goes back to as it was: unfolded, not maximized
  await button.click()
  await until('maximized', async () => (await maximized()) || null)
  await button.click()
  await until('restored', async () => ((await maximized()) ? null : true))
  await page.waitForTimeout(200)
  await becomes(() => folded(win), false, 'unfolded once restored')
  await becomes(messagesShown, true, 'its messages shown')
  assert.deepEqual(errors, [])
})
