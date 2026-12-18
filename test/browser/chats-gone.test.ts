// A chat whose block is gone from the page (its form rewritten away) is listed under ☰'s Dangling,
// and kept after the page's content, in "No longer on this page" (data-wp-frame="gone") with the
// comment threads whose text is gone, each kind under its own heading, which shows only once
// something in it is gone to; drawn as a chat: what the agent writes in it is unread like any message, and is read
// there. Its button removes it from the log, as `workpad chat prune` does. The form back, its chat is
// under it again and the list is empty.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until, type Project } from './project.ts'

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
  await becomes(() => page.locator('.wp-chats-gone').count(), 0, 'no list while its form is there')

  await becomes(() => page.locator('[data-wp-frame="gone"]').isVisible(), false, 'nothing gone: no details')

  proj.page('q', '# Q\n\nThe question is gone.\n')
  const place = page.locator('[data-wp-frame="gone"]')
  const listed = page.locator('.wp-chats-gone .wp-chat-gone[data-chat-gone=pick]')
  await listed.waitFor({ state: 'attached' })
  await becomes(() => place.getAttribute('hidden'), 'until-found', 'not on the page')
  await becomes(() => listed.isVisible(), false)
  await becomes(async () => (await page.locator('.wp-chats-gone-title').textContent())?.trim(), '1 chat')
  await becomes(
    async () => /^No longer on this page\s*1 chat$/.test((await place.locator(':scope > summary').textContent()) ?? ''),
    true,
  )
  // ☰'s Dangling goes to it: the place shows, unfolded
  await page.locator('#wp-bar .wp-bar-menu').click()
  await page.locator('#wp-outline .wp-outline-filter [data-filter=dangling]').click()
  await page.locator('#wp-outline .wp-outline-line[data-chat=pick] .wp-outline-title').click()
  await listed.waitFor({ state: 'visible' })
  await becomes(() => place.evaluate(d => (d as HTMLDetailsElement).open), true, 'unfolded')
  await becomes(
    async () => /about pick/.test(await listed.locator('.wp-chat-window[data-chat=pick]').textContent() ?? ''),
    true,
  )
  // after the page's content: below its text
  await becomes(
    () =>
      page.evaluate(() => {
        const text = [...document.querySelectorAll('#wp-main p')].find(p => p.textContent?.includes('The question is gone'))!
        return !!(text.compareDocumentPosition(document.querySelector('.wp-chats-gone')!) & Node.DOCUMENT_POSITION_FOLLOWING)
      }),
    true,
    'after the content',
  )

  // the agent writes in it: unread, counted, and read once in view there
  say(proj, 'q', 'pick', 'still here')
  await until('drawn in the list', () =>
    page.evaluate(() => document.querySelector('.wp-chats-gone [data-chat=pick]')?.textContent?.includes('still here') || null),
  )
  const read = () => proj.events().filter(e => e.type === 'workpad:flag').flatMap(e => e.data.ids as string[])
  const latest = proj.events().findLast(e => e.type === 'chat:message')!
  await page.locator(`.wp-chats-gone [data-wp-message="${latest.id}"]`).scrollIntoViewIfNeeded()
  await until('read where it is listed', () => read().includes(latest.id) || null)

  // the form comes back: its chat is under it, and the list is gone
  proj.page('q', `# Q\n\n${FORM}`)
  await until('back under its form', () =>
    page.evaluate(() => !!document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('still here') || null),
  )
  await until('the list empty', async () => (await page.locator('.wp-chats-gone').count()) === 0 || null)
  await until('no details', async () => !(await place.isVisible()) || null)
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
  await becomes(() => pill.getAttribute('aria-label'), 'unread: 1', 'counted though its form is gone')
  await until('a count in the tab title', async () => /^\(/.test(await page.title()) || null)

  // the pill goes to it: in the list after the page, which shows, and lands on the message
  const place = page.locator('[data-wp-frame="gone"]')
  await becomes(() => place.getAttribute('hidden'), 'until-found', 'hidden until gone to')
  await pill.click()
  const listed = page.locator('.wp-chat-gone[data-chat-gone=pick]')
  await listed.waitFor({ state: 'visible' })
  await becomes(() => place.evaluate(d => (d as HTMLDetailsElement).open), true, 'unfolded')
  const message = proj.events().findLast(e => e.type === 'chat:message')!
  await until('the message in view', () =>
    page.evaluate(id => {
      const el = document.querySelector(`.wp-chat-gone [data-wp-message="${id}"]`)
      const r = el?.getBoundingClientRect()
      return (!!r && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight) || null
    }, message.id),
  )

  // removed: asked first; then out of the list, the log and the count
  page.once('dialog', d => d.accept())
  await listed.locator('.wp-chat-gone-remove').click()
  await until('out of the log', () => proj.events().every(e => e.data?.chat !== 'pick' && e.type !== 'pick/1') || null)
  await until('out of the list', async () => (await page.locator('.wp-chats-gone').count()) === 0 || null)
  await until('no longer counted', () => pill.isHidden())
  await until('no details', async () => !(await place.isVisible()) || null)
  assert.deepEqual(errors, [])
})

test('a gone chat and a gone comment thread share one details: two headings, chats first, both counted; ☰ lists them under Dangling', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\nRewritten: no form here.\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'q', 'pick', 'about pick')
  say(proj, 'q', 'other', 'about other')
  // a comment on text that is gone, with nothing of where it was left
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'comments:new',
    '--data',
    JSON.stringify({ quote: 'a passage long gone', before: 'nothing like it', after: 'here at all', block: 50, text: 'hm' }),
  )
  await page.goto(proj.url('q'))
  const place = page.locator('[data-wp-frame="gone"]')
  await until('both listed', async () =>
    (await place.locator('.wp-chat-gone').count()) === 2 && (await place.locator('.wp-orphan-comments [data-row]').count()) === 1
      ? true
      : null,
  )
  await becomes(() => page.locator('[data-wp-frame="gone"]').count(), 1, 'one details')
  await becomes(() => place.isVisible(), false, 'not on the page')
  // ☰ lists the gone chats and the comment under Dangling, and going to one from there shows the details
  await page.locator('#wp-bar .wp-bar-menu').click()
  await page.locator('#wp-outline .wp-outline-filter [data-filter=dangling]').click()
  const line = page.locator('#wp-outline .wp-outline-line[data-chat=other]')
  await line.waitFor({ state: 'visible' })
  await becomes(() => page.locator('#wp-outline .wp-outline-line[data-chat=pick]').count(), 1)
  await becomes(() => page.locator('#wp-outline .wp-outline-line[data-comment][data-dangling]').count(), 1)
  await line.locator('.wp-outline-title').click()
  await until('unfolded', () => place.evaluate(d => (d as HTMLDetailsElement).open || null))
  await page.locator('.wp-chat-gone[data-chat-gone=other]').waitFor({ state: 'visible' })
  const headings = await place.evaluate(d =>
    [...d.querySelectorAll<HTMLElement>('h2, h3')]
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
      .map(h => h.textContent!.trim()),
  )
  assert.deepEqual(headings, ['2 chats', '1 comment thread'], 'chats, then comment threads')
  await becomes(
    async () => /^No longer on this page\s*2 chats, 1 comment thread$/.test((await place.locator(':scope > summary').textContent()) ?? ''),
    true,
  )
  assert.deepEqual(errors, [])
})
