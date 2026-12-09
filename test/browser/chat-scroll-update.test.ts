// A page update keeps what was scrolled where it was: the patch moves a chat's block when something
// is added above it, and an element moved forgets its scroll (the message list jumped to its top).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, scrollList, steady, still, until } from './project.ts'

const filler = (n: number, w: string) => Array.from({ length: n }, (_, i) => `${w} ${i}.`).join('\n\n')
const source = (above = '') => `# Inner\n\n${above}${filler(12, 'Above')}\n\n:::chat{name=talk}\n:::\n\n${filler(40, 'Below')}\n`

test('a page update leaves the chat list, in the page or maximized, where it was scrolled', { timeout: 120000 }, async t => {
  const proj = await project({ pages: { p: source() } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 60; i++)
    proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: `Message ${i}.\n\nSecond ${i}.` }))
  await page.setViewportSize({ width: 1000, height: 800 })
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  const list = win.locator('.wp-chat-messages').first()
  const state = () =>
    page.evaluate(() => {
      const list = document.querySelector('.wp-chat-window[data-chat=talk] .wp-chat-messages') as HTMLElement
      const win = list.closest('.wp-chat-window') as HTMLElement
      const bubbles = [...list.querySelectorAll('.wp-chat-bubble')]
      const mid = list.getBoundingClientRect().top + list.clientHeight / 2
      const bubble = bubbles.find(b => b.getBoundingClientRect().bottom > mid)!
      return {
        top: list.scrollTop,
        gap: list.scrollHeight - list.scrollTop - list.clientHeight,
        bubble: bubble.textContent,
        bubbleY: bubble.getBoundingClientRect().top,
        winTop: win.getBoundingClientRect().top,
        nav: document.querySelector('.wp-nav')?.getBoundingClientRect().bottom ?? 0,
        y: scrollY,
      }
    })
  const prepare = async (maximized: boolean, where: 'middle' | 'bottom') => {
    proj.page('p', source())
    await page.goto(proj.url('p'))
    await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 60 || null)
    await steady('the chat drawn', state)
    if (maximized) {
      await win.locator('[data-wp-chat-maximize]').click()
      await steady('maximized', state)
    } else await page.evaluate(() => scrollBy(0, document.querySelector('.wp-chat-window[data-chat=talk]')!.getBoundingClientRect().top - 100))
    await scrollList(list, where === 'middle' ? await list.evaluate(l => (l.scrollHeight - l.clientHeight) / 2) : 'end')
    await steady('scrolled', state)
  }
  for (const maximized of [false, true]) {
    await prepare(maximized, 'middle')
    const before = await state()
    assert.ok(before.top > 100, 'scrolled to the middle')
    proj.page('p', source('A paragraph added above the chat.\n\n'))
    await until('the page patched', async () => (await page.locator('text=A paragraph added above').count()) || null)
    await still(600) // past the patch's own settling
    const after = await state()
    const what = maximized ? 'maximized' : 'in the page'
    assert.ok(Math.abs(after.top - before.top) <= 1, `${what}: the list stayed at ${before.top}, is at ${after.top}`)
    assert.equal(after.bubble, before.bubble, `${what}: the same bubble in the middle`)
    if (maximized) {
      assert.ok(Math.abs(after.winTop - after.nav) <= 1, `maximized: the window is under the header (${after.winTop} vs ${after.nav})`)
      assert.ok(Math.abs(after.winTop - before.winTop) <= 1)
    } else assert.ok(Math.abs(after.bubbleY - before.bubbleY) <= 1, `${what}: the bubble stayed on screen`)
  }
  for (const maximized of [false, true]) {
    await prepare(maximized, 'bottom')
    await becomes(async () => (await state()).gap < 2, true)
    proj.page('p', source('A paragraph added above the chat.\n\n'))
    await until('the page patched', async () => (await page.locator('text=A paragraph added above').count()) || null)
    await still(600) // past the patch's own settling
    await becomes(
      async () => (await state()).gap < 2,
      true,
      `${maximized ? 'maximized' : 'in the page'}: a list at its bottom stays there`,
    )
  }
})
