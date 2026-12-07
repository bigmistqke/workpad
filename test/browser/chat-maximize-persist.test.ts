// The maximized chat is in the page's address (?max=chat:<name>): a reload puts it back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, steady, still, until } from './project.ts'

const say = (proj: Awaited<ReturnType<typeof project>>, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

test('a maximized chat is still maximized after a reload', { timeout: 120000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const proj = await project({
    pages: { p: `# P\n\n${filler}:::chat{name=one}\n:::\n\n${filler}:::chat{name=two}\n:::\n\n${filler}\n` },
  })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 20; i++) {
    say(proj, 'one', `One ${i}: a line of talk from the agent.`)
    say(proj, 'two', `Two ${i}: a line of talk from the agent.`)
  }
  await page.setViewportSize({ width: 1000, height: 1000 })
  const win = (name: string) => page.locator(`.wp-chat-window[data-chat=${name}]`)
  const open = async () => {
    await page.goto(proj.url('p'))
    await until('messages', async () => (await win('two').locator('.wp-chat-message').count()) === 20 || null)
  }
  const isMaximized = (name: string) => win(name).evaluate(w => w.hasAttribute('data-wp-chat-maximized'))
  const max = () => page.evaluate(() => new URL(location.href).searchParams.get('max'))
  const locked = () => page.evaluate(() => document.documentElement.hasAttribute('data-wp-chat-maximized'))

  await open()
  await win('one').scrollIntoViewIfNeeded()
  await win('one').locator('[data-wp-chat-maximize]').click()
  assert.equal(await isMaximized('one'), true)
  await until('the address names it', async () => (await max()) === 'chat:one' || null)
  assert.equal(await page.evaluate(() => localStorage.length), 0, 'nothing in storage')

  await page.reload()
  await until('one maximized again', async () => (await isMaximized('one')) || null)
  assert.equal(await isMaximized('two'), false)
  assert.equal(await locked(), true)
  await steady('one in place', () => win('one').evaluate(w => w.getBoundingClientRect().top))
  const nav = await page.evaluate(() => document.querySelector('.wp-nav')!.getBoundingClientRect().bottom)
  const top = await win('one').evaluate(w => w.getBoundingClientRect().top)
  assert.ok(Math.abs(top - nav) < 3, `window top ${top} at the header's bottom ${nav}`)
  const gap = await win('one').locator('.wp-chat-home .wp-chat-messages').evaluate(s => s.scrollHeight - s.scrollTop - s.clientHeight)
  assert.ok(gap < 2, 'at the newest message')

  // off: gone after a reload
  await page.keyboard.press('Escape')
  assert.equal(await isMaximized('one'), false)
  assert.equal(await max(), null)
  await page.reload()
  await until('messages', async () => (await win('two').locator('.wp-chat-message').count()) === 20 || null)
  await still()
  assert.equal(await isMaximized('one'), false)
  assert.equal(await locked(), false)

  // two chats: B maximized after A was
  await win('one').scrollIntoViewIfNeeded()
  await win('one').locator('[data-wp-chat-maximize]').click()
  await win('two').locator('[data-wp-chat-maximize]').click()
  assert.equal(await isMaximized('one'), false)
  assert.equal(await max(), 'chat:two')
  await page.reload()
  await until('two maximized', async () => (await isMaximized('two')) || null)
  await still()
  assert.equal(await isMaximized('one'), false)

  // a page opened at its address with ?max=chat:one has that chat maximized
  await page.goto(`${proj.url('p')}?max=chat:one`)
  await until('one maximized from the address', async () => (await isMaximized('one')) || null)
  assert.equal(await isMaximized('two'), false)
})
