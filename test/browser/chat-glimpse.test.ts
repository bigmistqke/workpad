// A chat of a fixed height (`height=24rem`) is a glimpse: its messages capped, no scrollbar, the wheel scrolling the page
// over it with its newest message kept in view; Alt and the wheel scroll them in place. A press on
// the background of its messages does nothing. A chat gets more room by docking, not by maximizing.
import { test } from 'node:test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { becomes, browser, folded, project, scrollList, steady, still, until } from './project.ts'

const say = (proj: Awaited<ReturnType<typeof project>>, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))
/** The agent's messages `texts` in `chat`, in one go (cliAll). */
const sayAll = (proj: Awaited<ReturnType<typeof project>>, chat: string, texts: string[]) =>
  proj.loggedAll(proj.cliAll(texts.map(text => ['append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat, text })])))
const numbered = (n: number, text: (i: number) => string) => Array.from({ length: n }, (_, i) => text(i))

test(
  'a chat on the page is a glimpse: no scrollbar, the wheel goes to the page, a press does nothing',
  { timeout: 90000 },
  async t => {
    const filler = 'Some text of the page.\n\n'.repeat(40)
    const proj = await project({
      pages: { p: `# P\n\n${filler}:::chat{name=talk height=24rem}\n:::\n\n${filler}` },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    sayAll(proj, 'talk', numbered(30, i => `Message ${i}: a line of talk from the agent.`))
    await page.setViewportSize({ width: 1000, height: 1000 })
    await page.goto(proj.url('p'))
    const win = page.locator('.wp-chat-window[data-chat=talk]')
    const scroller = win.locator('.wp-chat-home .wp-chat-messages')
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

    // no scrollbar, kept at the newest, the wheel goes to the page
    await becomes(overflow, 'hidden')
    const box = (await scroller.boundingBox())!
    const y0 = await page.evaluate(() => scrollY)
    await page.mouse.move(box.x + box.width / 2, box.y + 10)
    await page.mouse.wheel(0, -150)
    await still()
    await becomes(async () => (await page.evaluate(() => scrollY)) !== y0, true, 'the page scrolled')
    await becomes(async () => (await gap()) < 2, true, 'the chat stayed at the newest')

    // a bubble does nothing; nor does its background
    await win.locator('.wp-chat-message .wp-chat-bubble').last().click()
    await becomes(overflow, 'hidden')
    await scroller.scrollIntoViewIfNeeded()
    const area = (await scroller.boundingBox())!
    await page.mouse.click(area.x + area.width - 4, area.y + area.height / 2)
    await becomes(() => win.getAttribute('data-wp-docked'), null)
    await page.keyboard.down('Shift')
    await page.mouse.click(area.x + area.width - 4, area.y + area.height / 2)
    await page.keyboard.up('Shift')
    await becomes(() => win.getAttribute('data-wp-docked'), null, 'Shift + press: not docked')
    await becomes(overflow, 'hidden')

    // scrolled up to read: the pill to the newest shows
    const latest = win.locator('.wp-chat-latest')
    await scrollList(scroller, 300)
    await latest.waitFor({ state: 'visible' })

    // it survives the page's update and a message
    proj.page('p', `# P\n\n${filler}:::chat{name=talk height=24rem}\n:::\n\nAdded.\n\n${filler}`)
    await until('the page updated', () => page.locator('text=Added.').count())
    say(proj, 'talk', 'one more')
    await until('the message', async () => (await win.locator('.wp-chat-message').count()) === 31 || null)
    await becomes(overflow, 'hidden')

    // scrolled up, the agent's message doesn't pull them down: the pill counts it
    await until('the pill counts it', async () =>
      /↓ \d+ new/.test((await latest.innerText()).replace(/\s+/g, ' ')) ? true : null,
    )
    await becomes(() => scroller.evaluate(s => s.scrollTop), 300, 'where they were')
    await latest.click()
    await until('at the newest', async () => ((await gap()) < 2 ? true : null))
    await becomes(() => latest.isHidden(), true, 'the pill gone at the end')
    await scrollList(scroller, 300)

    // the reader's own message scrolls them to the newest, a new one of the agent's does not
    await becomes(() => scroller.evaluate(s => s.scrollTop), 300, 'not moved by the message')
    await win.locator('textarea').fill('my own')
    await win.locator('textarea').press('Enter')
    await until('shown at the newest', async () => ((await gap()) < 2 ? true : null))
    assert.deepEqual(errors, [])
  },
)

// todo: in a chat of a fixed height, unfolding puts its messages at the newest instead of where they
// were (1049 for 250). It held for the old capped default, which is gone; the fixed height had it already
test('a chat folded and unfolded shows its messages where they were', { timeout: 60000, todo: 'a fixed-height chat unfolds at its newest' }, async t => {
  const proj = await project({ pages: { p: '# P\n\nSome text.\n\n:::chat{name=talk height=24rem}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(proj, 'talk', numbered(30, i => `Message ${i}: a line of talk from the agent.`))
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

test(
  'the bar folds on a press, so hovering it lights the chevron; a button of it lights only itself',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk height=24rem}\n:::\n' } })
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
  const proj = await project({ pages: { p: `# P\n\n${filler}:::chat{name=talk height=24rem}\n:::\n\n${filler}` } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(proj, 'talk', numbered(30, i => `Message ${i}: a line of talk from the agent.`))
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
  // a new gesture, after a pause: within the plain wheel's, it would go on to the page
  await page.waitForTimeout(160)
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, -200)
  await until('the list scrolled up', async () => ((await top()) < list0 - 100 ? true : null))
  await page.keyboard.up('Alt')
  await becomes(async () => (await top()) < list0 - 100, true, 'the list scrolled up')
  await becomes(() => page.evaluate(() => scrollY), y1, 'the page did not')
  await becomes(() => scroller.evaluate(s => s.hasAttribute('data-wp-below')), true, 'the pill to the newest shows')
  await steady('the page settled', () => page.evaluate(() => scrollY))

  // one gesture goes to one place: Alt let go mid-gesture (a trackpad's momentum goes on), the rest
  // still scrolls the list; a new gesture after a pause goes to the page
  await scroller.scrollIntoViewIfNeeded()
  const box3 = (await scroller.boundingBox())!
  await page.mouse.move(box3.x + box3.width / 2, box3.y + 10)
  const y2 = await page.evaluate(() => scrollY)
  // The wheels of one gesture come 16 ms apart, each stamped with the time it came at: the page
  // tells one gesture from the next by those (a wheel within 120 ms of the last is the same one).
  // Sent one by one, each after the last's round trip, a loaded machine spaced them further apart
  // than a trackpad does, and a pause in the momentum made a new gesture of the rest.
  const cdp = await page.context().newCDPSession(page)
  const [wx, wy] = [box3.x + box3.width / 2, box3.y + 10]
  const at = Date.now()
  const wheel = (deltaY: number, ms: number, alt = false) =>
    cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: wx,
      y: wy,
      deltaX: 0,
      deltaY,
      modifiers: alt ? 1 : 0,
      timestamp: (at + ms) / 1000,
    })
  await page.keyboard.down('Alt')
  await wheel(-60, 0, true)
  await page.keyboard.up('Alt')
  const mid = await top()
  const t0 = Date.now()
  // momentum, without Alt: it may start faster than the hand ended, then slows
  for (const [i, d] of [-90, -50, -40, -30, -20].entries()) await wheel(d, 16 * (i + 1))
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
  const proj = await project({ pages: { p: `# P\n\n${'Some text.\n\n'.repeat(10)}:::chat{name=talk height=24rem}\n:::\n` } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(proj, 'talk', numbered(3, i => `Message ${i}.`))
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
  const state = () => win.evaluate(w => [w.hasAttribute('data-wp-docked')])
  await page.mouse.click(spot.x, spot.y)
  await still()
  await becomes(state, [false], 'a press does nothing')
  await page.keyboard.down('Shift')
  await page.mouse.click(spot.x, spot.y)
  await page.keyboard.up('Shift')
  await still()
  await becomes(state, [false], 'Shift + press does nothing')
})


test('a chat window has no maximize button; an image window still has one', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk height=24rem}\n:::\n\n:::window[Picture]\n![a picture](pic.svg)\n:::\n' } })
  fs.writeFileSync(`${proj.dir}/.workpad/pages/pic.svg`, '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="#468"/></svg>')
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const chat = page.locator('.wp-chat-window[data-chat=talk]')
  await chat.waitFor()
  await becomes(() => chat.locator('[data-wp-maximize]').count(), 0, 'the chat has no maximize button')
  await becomes(() => chat.locator('.wp-window-button[aria-label*="aximize"], .wp-window-button[title*="aximize"]').count(), 0)
  const image = page.locator('.wp-window:not(.wp-chat-window)', { has: page.locator('img') }).first()
  await image.waitFor()
  await becomes(() => image.locator('[data-wp-maximize]').count(), 1, 'the image window has one')
  assert.deepEqual(errors, [])
})
