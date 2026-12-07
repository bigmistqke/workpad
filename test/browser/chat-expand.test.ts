// An expanded chat (`::chat{expand}`, and the page's own chat at the end) grows with its messages:
// no glimpse box, no scroll of its own, the page scrolls it. It has no focus button and no Alt hint,
// and Alt + wheel over it scrolls the page. The page isn't moved to it as it loads; its messages
// are read as the page brings them into view; a link to one lands on it; its ↓ takes the page down
// to its end. A chat without `expand` still has its glimpse and its focus button.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Locator, Page } from 'playwright'
import { browser, project, until, type Project } from './project.ts'

const filler = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} of the page.`).join('\n\n')
const PAGE = `# P\n\n${filler}\n\n:::chat{name=talk expand}\n:::\n\n${filler}\n\n:::chat{name=glimpse}\n:::\n\n${filler}\n`

const say = (proj: Project, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

const list = (win: Locator) => win.locator(':scope > .wp-chat-home > .wp-chat > .wp-chat-messages')
const style = (win: Locator) =>
  list(win).evaluate(el => {
    const s = getComputedStyle(el)
    return { maxHeight: s.maxHeight, overflowY: s.overflowY, scrolls: el.scrollHeight > el.clientHeight + 1 }
  })
/** The ids of the messages the log has as read. */
const readIds = (proj: Project) =>
  new Set(proj.events().filter(e => e.type === 'workpad:read').flatMap(e => (e.data?.ids ?? []) as string[]))
const inView = (page: Page, id: string) =>
  page.evaluate(id => {
    const r = document.getElementById(`message:${id}`)!.getBoundingClientRect()
    return r.bottom > 0 && r.top < innerHeight
  }, id)

test('an expanded chat grows with its messages and the page scrolls it', { timeout: 120000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const talk: Record<string, any>[] = []
  const own: Record<string, any>[] = []
  for (let i = 0; i < 25; i++) {
    talk.push(say(proj, 'talk', `Talk ${i}: a line from the agent.`))
    own.push(say(proj, 'page', `Page ${i}: a line from the agent.`))
    say(proj, 'glimpse', `Glimpse ${i}: a line from the agent.`)
  }
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const expanded = page.locator('.wp-chat-window[data-chat=talk]')
  const pageChat = page.locator('.wp-chat-window[data-chat=page]')
  const glimpse = page.locator('.wp-chat-window[data-chat=glimpse]')
  for (const win of [expanded, pageChat, glimpse])
    await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 25 || null)

  // the page stays at its top: neither expanded chat took it to its newest message
  await page.waitForTimeout(500)
  assert.equal(await page.evaluate(() => scrollY), 0, 'the page was not moved')

  // expanded, both the block and the page's own: no max height, no scroll of their own, no focus
  // button and no hint
  for (const win of [expanded, pageChat]) {
    assert.equal(await win.getAttribute('data-wp-expand'), '')
    assert.deepEqual(await style(win), { maxHeight: 'none', overflowY: 'visible', scrolls: false })
    assert.equal(await win.locator('[data-wp-chat-focus]').count(), 0, 'no focus button')
    assert.equal(await win.locator('[data-wp-dock]').count(), 1, 'it still docks')
    assert.equal(await win.locator(':scope > .wp-window-bar > [data-wp-unfold]').count(), 1, 'it still folds')
  }
  // a chat without `expand`: its glimpse, scrolled by focus only, and its focus button
  assert.equal(await glimpse.getAttribute('data-wp-expand'), null)
  const g = await style(glimpse)
  assert.notEqual(g.maxHeight, 'none')
  assert.equal(g.overflowY, 'hidden')
  assert.equal(g.scrolls, true)
  assert.equal(await glimpse.locator('[data-wp-chat-focus]').count(), 1)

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
  assert.equal(await inView(page, own[24]!.id), false)

  // its ↓: the chat's end is below the view, so it shows, and takes the page down there
  const latest = pageChat.locator('.wp-chat-latest')
  await until('↓ shown', () => latest.isVisible().then(v => v || null))
  await latest.click()
  await until('at the end', () => inView(page, own[24]!.id).then(v => v || null))
  await until('the last read', () => (readIds(proj).has(own[24]!.id) ? true : null))
  await until('↓ gone', () => latest.isVisible().then(v => !v || null))

  // the hint and Alt + wheel: over an expanded chat the wheel is the page's
  await expanded.locator('.wp-chat-message').nth(5).scrollIntoViewIfNeeded()
  const over = (await expanded.locator('.wp-chat-message').nth(5).boundingBox())!
  await page.mouse.move(over.x + 20, over.y + 5)
  await page.waitForTimeout(100)
  assert.equal(await expanded.getAttribute('data-wp-scroll-hint'), null, 'no hint')
  const y0 = await page.evaluate(() => scrollY)
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, 200)
  await page.keyboard.up('Alt')
  await until('the page scrolled', async () => ((await page.evaluate(() => scrollY)) !== y0 ? true : null))

  // a link to a message in the middle of the expanded chat lands on it, below the chat's sticky bar
  const mid = talk[12]!.id
  await page.goto(proj.url('p') + `#message:${mid}`)
  await until('its messages', async () => (await expanded.locator('.wp-chat-message').count()) === 25 || null)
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
  assert.equal(await panel.evaluate(el => el.scrollHeight > el.clientHeight + 1), true, 'it scrolls in the dock')
  assert.deepEqual(errors, [])
})
