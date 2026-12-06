// A chat whose block is gone from the page (its form rewritten away) is listed after the page's
// content, drawn as a chat: what the agent writes in it is unread like any message, and is read
// there. Its button removes it from the log, as `workpad chat prune` does. The form back, its chat is
// under it again and the list is empty.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until, type Project } from './project.ts'

const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

const FORM = ':::form{name=pick}\n:radio[A]{name=x}\n:::\n'

test('a chat whose form is gone is listed after the page, unread until read there; the form back, it is under it again', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: `# Q\n\n${FORM}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'q', 'pick', 'about pick')
  await page.goto(proj.url('q'))
  await until('the chat under its form', () =>
    page.evaluate(() => document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('about pick') || null),
  )
  assert.equal(await page.locator('.wp-chats-gone').count(), 0, 'no list while its form is there')

  proj.page('q', '# Q\n\nThe question is gone.\n')
  const listed = page.locator('.wp-chats-gone .wp-chat-gone[data-chat-gone=pick]')
  await listed.waitFor({ state: 'visible' })
  assert.match(await page.locator('.wp-chats-gone-title').textContent() ?? '', /1 chat no longer on this page/)
  assert.match(await listed.locator('.wp-chat-window[data-chat=pick]').textContent() ?? '', /about pick/)
  // after the page's content: below its text
  assert.ok(
    await page.evaluate(() => {
      const text = [...document.querySelectorAll('#wp-main p')].find(p => p.textContent?.includes('The question is gone'))!
      return !!(text.compareDocumentPosition(document.querySelector('.wp-chats-gone')!) & Node.DOCUMENT_POSITION_FOLLOWING)
    }),
    'after the content',
  )

  // the agent writes in it: unread, counted, and read once in view there
  say(proj, 'q', 'pick', 'still here')
  await until('drawn in the list', () =>
    page.evaluate(() => document.querySelector('.wp-chats-gone [data-chat=pick]')?.textContent?.includes('still here') || null),
  )
  const read = () => proj.events().filter(e => e.type === 'workpad:read').flatMap(e => e.data.ids as string[])
  const latest = proj.events().findLast(e => e.type === 'chat:message')!
  await page.locator(`.wp-chats-gone [data-wp-message="${latest.id}"]`).scrollIntoViewIfNeeded()
  await until('read where it is listed', () => read().includes(latest.id) || null)

  // the form comes back: its chat is under it, and the list is gone
  proj.page('q', `# Q\n\n${FORM}`)
  await until('back under its form', () =>
    page.evaluate(() => !!document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('still here') || null),
  )
  await until('the list empty', async () => (await page.locator('.wp-chats-gone').count()) === 0 || null)
  assert.deepEqual(errors, [])
})

test('an unread message in a chat whose form is gone is counted, and its remove button prunes the chat', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\nRewritten: no form here.\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the agent's message in a chat whose form is gone, and an answer to a form in it
  say(proj, 'q', 'pick', 'an answer nobody has read')
  proj.cli('append', '--page', 'q', '--type', 'pick/1', '--data', JSON.stringify({ x: 'A' }))
  // the tab counts as hidden: nothing is read by being in view
  await page.addInitScript(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }))
  await page.goto(proj.url('q'))
  const pill = page.locator('#wp-bar [data-pill=unread]')
  await pill.waitFor({ state: 'visible' })
  assert.equal(await pill.getAttribute('aria-label'), 'unread: 1', 'counted though its form is gone')
  await until('a count in the tab title', async () => /^\(/.test(await page.title()) || null)

  // the pill goes to it: in the list after the page
  await pill.click()
  const listed = page.locator('.wp-chat-gone[data-chat-gone=pick]')
  await listed.waitFor({ state: 'visible' })

  // removed: asked first; then out of the list, the log and the count
  page.once('dialog', d => d.accept())
  await listed.locator('.wp-chat-gone-remove').click()
  await until('out of the log', () => proj.events().every(e => e.data?.chat !== 'pick' && e.type !== 'pick/1') || null)
  await until('out of the list', async () => (await page.locator('.wp-chats-gone').count()) === 0 || null)
  await until('no longer counted', () => pill.isHidden())
  assert.deepEqual(errors, [])
})
