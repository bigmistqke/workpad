// A chat that fills what holds it (`::chat{name=… fill}`): its height is its container's, its messages
// scroll inside it with the box held at the bottom, and it has no frame or bar of its own (no title,
// no ↘). It opens at the newest message and keeps to it as messages come, unless the reader scrolled
// up to read back. Alone on a page without its chrome, it fills the window; named `page`, it is the
// page's own chat, so the one every page ends with isn't added too.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { browser, project, until, type Project } from './project.ts'

const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text }))

/** The filled chat's box, its scroller and how far from its bottom it is scrolled. */
const layout = (page: Page, chat: string) =>
  page.evaluate(c => {
    const block = document.querySelector<HTMLElement>(`.wp-chat-block[data-fill][data-chat="${c}"]`)!
    const win = block.querySelector<HTMLElement>('.wp-chat-window')!
    const scroller = win.querySelector<HTMLElement>('.wp-chat-home > .wp-chat')!
    const box = win.querySelector<HTMLElement>('.wp-chat-input')!
    const r = (el: Element) => el.getBoundingClientRect()
    return {
      top: Math.round(r(block).top),
      height: Math.round(r(block).height),
      boxBottom: Math.round(r(box).bottom),
      fromBottom: Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight),
      scrolls: scroller.scrollHeight > scroller.clientHeight,
      bar: !!win.querySelector('.wp-window-bar'),
      dock: !!win.querySelector('[data-wp-chat-dock]'),
    }
  }, chat)

test(
  'a `fill` chat alone on a page without its chrome fills the window, its box at the bottom, keeping to the newest',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { s: '---\nchrome: none\n---\n::chat{name=page fill}\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    for (let i = 1; i <= 30; i++) say(proj, 's', 'page', `Message number ${i}, long enough to take a line of its own.`)
    await page.setViewportSize({ width: 800, height: 500 })
    await page.goto(proj.url('s'))
    await until('the messages', () => page.getByText('Message number 30,').count())
    // one chat named page: the page's own, not the one every page ends with besides
    assert.equal(await page.locator('.wp-chat-window[data-chat=page]').count(), 1)
    await until('at the newest', async () => (await layout(page, 'page')).fromBottom < 4)
    const l = await layout(page, 'page')
    assert.equal(l.top, 0)
    assert.equal(l.height, 500, 'the window high')
    assert.ok(Math.abs(l.boxBottom - 500) <= 1, `the box at the bottom (${l.boxBottom})`)
    assert.ok(l.scrolls, 'its messages scroll')
    assert.equal(l.bar, false, 'no bar of its own')
    assert.equal(l.dock, false)
    // the window doesn't scroll: the chat does
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true)
    // a new message: still at the newest, the box where it was
    say(proj, 's', 'page', 'The newest one.')
    await until('the new message', () => page.getByText('The newest one.').count())
    await until('kept to it', async () => (await layout(page, 'page')).fromBottom < 4)
    assert.ok(await page.getByText('The newest one.').isVisible())
    assert.ok(Math.abs((await layout(page, 'page')).boxBottom - 500) <= 1)
    // scrolled up to read back: a message coming doesn't take the reader down
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('.wp-chat-home > .wp-chat')!.scrollTop = 0
    })
    await page.waitForTimeout(200)
    say(proj, 's', 'page', 'One more while reading back.')
    await until('it came', () => page.getByText('One more while reading back.').count())
    await page.waitForTimeout(300)
    assert.ok((await layout(page, 'page')).fromBottom > 100, 'stayed where the reader was')
    // the reader's own message sends from the box at the bottom
    await page.locator('.wp-chat-input textarea').fill('From the reader.')
    await page.locator('.wp-chat-input textarea').press('Enter')
    await until('in the log', () =>
      proj.events().find(e => e.type === 'chat:message' && e.data.text === 'From the reader.'),
    )
    assert.deepEqual(errors, [])
  },
)

test('a `fill` chat fills a container of a fixed height, on a page with its chrome', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      s: '# Side\n\nAbove.\n\n<div class="holder" style="height: 320px">\n\n::chat[Notes]{name=notes fill}\n\n</div>\n\nBelow.\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 1; i <= 20; i++) say(proj, 's', 'notes', `Note ${i}, long enough to take a line of its own.`)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('s'))
  await until('the notes', () => page.getByText('Note 20,').count())
  await until('at the newest', async () => (await layout(page, 'notes')).fromBottom < 4)
  const holder = await page.locator('.holder').boundingBox()
  const l = await layout(page, 'notes')
  assert.equal(l.height, 320)
  assert.ok(Math.abs(l.top - Math.round(holder!.y)) <= 1)
  assert.ok(Math.abs(l.boxBottom - Math.round(holder!.y + holder!.height)) <= 1, 'the box at its bottom')
  assert.equal(l.bar, false)
  assert.equal(l.dock, false)
  // the page's own chat is still there, with its bar and ↘
  assert.equal(await page.locator('.wp-chat-window[data-chat=page] [data-wp-chat-dock]').count(), 1)
  say(proj, 's', 'notes', 'Newest note.')
  await until('the newest note', () => page.getByText('Newest note.').count())
  await until('kept to it', async () => (await layout(page, 'notes')).fromBottom < 4)
  assert.deepEqual(errors, [])
})
