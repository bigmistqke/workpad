// A chat, headless (api.chat): what a plugin draws its own chat with. Sending is optimistic and
// writes the chat's birth once; a plugin's own box (bindComposer) sends on Enter, keeps its draft
// across a reload, and puts a message that never got there back in the box, with a toast.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

// a plugin of the project's own, its browser module in .workpad/public/, handing the api to the test
const CONFIG = `export default { plugins: [{ name: 'probe', setup: () => ({ client: 'probe.js' }) }] }\n`
const CLIENT = `export default (root, page, api) => { window.wpApi = api }\n`

type W = { wpApi: import('../../src/define.ts').Api }

const setUp = async (t: import('node:test').TestContext) => {
  const proj = await project({
    config: CONFIG,
    pages: { p: '# P\n\nNotes.\n' },
    files: { '.workpad/public/probe.js': CLIENT },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await until('the plugin', () => page.evaluate(() => 'wpApi' in window || null))
  return { proj, page, errors }
}

test('send: the message is in the chat at once, its birth written once, its data kept', { timeout: 60000 }, async t => {
  const { proj, page, errors } = await setUp(t)
  const at = await page.evaluate(() => {
    const chat = (window as unknown as W).wpApi.chat('note-1', { source: 'probe' })
    const sent = chat.send('listen here', { start: 0.57, end: 0.68 })
    // before the server answered
    const now = chat.messages().map(m => ({ text: m.text, sending: m.sending, data: m.data }))
    ;(window as unknown as { sent: Promise<unknown> }).sent = sent.then(() => chat.send('and here'))
    return now
  })
  assert.deepEqual(at, [{ text: 'listen here', sending: true, data: { start: 0.57, end: 0.68 } }])
  await page.evaluate(() => (window as unknown as { sent: Promise<unknown> }).sent)
  const log = proj.events().filter(e => e.page === 'p' && e.type.startsWith('chat:') && e.data.chat === 'note-1')
  assert.deepEqual(
    log.map(e => [e.type, e.data.text ?? e.data.source]),
    [
      ['chat:new', 'probe'],
      ['chat:message', 'listen here'],
      ['chat:message', 'and here'],
    ],
    'one birth, before its messages',
  )
  await becomes(
    () => page.evaluate(() => (window as unknown as W).wpApi.chat('note-1').messages().map(m => [m.text, m.sending])),
    [
      ['listen here', false],
      ['and here', false],
    ],
  )
  // the chat is the plugin's: drawn by no block, never gone from the page
  assert.doesNotMatch(proj.run(['check', 'p']).stdout, /note-1/)
  assert.deepEqual(errors, [])
})

test("unread: the agent's message waits until marked read", { timeout: 60000 }, async t => {
  const { proj, page } = await setUp(t)
  await page.evaluate(() => (window as unknown as W).wpApi.chat('note-1', { source: 'probe' }).send('hi'))
  const reply = proj.logged(
    proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'note-1', text: 'hello' })),
  )
  const unread = () => page.evaluate(() => (window as unknown as W).wpApi.chat('note-1').unread().map(m => m.id))
  await becomes(unread, [reply.id])
  await page.evaluate(() => (window as unknown as W).wpApi.chat('note-1').markRead())
  await becomes(unread, [])
})

test('bindComposer: Enter sends, Shift+Enter is a new line; the draft is kept across a reload', { timeout: 60000 }, async t => {
  const { proj, page, errors } = await setUp(t)
  const bind = () =>
    page.evaluate(() => {
      const box = document.createElement('textarea')
      box.id = 'mine'
      document.querySelector('main')!.append(box)
      ;(window as unknown as W).wpApi.chat('note-1', { source: 'probe' }).bindComposer(box, { data: () => ({ start: 1 }) })
    })
  await bind()
  const box = page.locator('#mine')
  await box.fill('first line')
  await box.press('Shift+Enter')
  await box.pressSequentially('second')
  await becomes(() => box.inputValue(), 'first line\nsecond')
  await page.reload()
  await until('the plugin', () => page.evaluate(() => 'wpApi' in window || null))
  await bind()
  await becomes(() => box.inputValue(), 'first line\nsecond', 'the draft back in the box')
  await box.press('Enter')
  await becomes(() => box.inputValue(), '')
  const sent = await until('sent', () =>
    proj.events().find(e => e.type === 'chat:message' && e.data.chat === 'note-1') ?? null,
  )
  assert.deepEqual(sent.data, { start: 1, chat: 'note-1', text: 'first line\nsecond' })
  // sent: no draft left for the next load
  await page.reload()
  await until('the plugin', () => page.evaluate(() => 'wpApi' in window || null))
  await bind()
  await becomes(() => box.inputValue(), '', 'no draft left')
  assert.deepEqual(errors, [])
})

test('a message that never got there goes back in the box, with a toast', { timeout: 60000 }, async t => {
  const { proj, page } = await setUp(t)
  // the server refuses the message (a refusal is not sent again)
  await page.route('**/api/wp/events', async route => {
    const body = route.request().postDataJSON() as { type?: string }
    if (body?.type === 'chat:message') return route.fulfill({ status: 400, body: 'refused' })
    return route.continue()
  })
  await page.evaluate(() => {
    const box = document.createElement('textarea')
    box.id = 'mine'
    document.querySelector('main')!.append(box)
    ;(window as unknown as W).wpApi.chat('note-1', { source: 'probe' }).bindComposer(box)
  })
  const box = page.locator('#mine')
  await box.fill('lost?')
  await box.press('Enter')
  await page.locator('.wp-toast[data-toast=chat-failed]').waitFor()
  await becomes(() => box.inputValue(), 'lost?', 'back in the box')
  await becomes(
    () => page.evaluate(() => (window as unknown as W).wpApi.chat('note-1').messages().length),
    0,
    'gone from the chat again',
  )
  assert.equal(proj.events().filter(e => e.type === 'chat:message').length, 0)
})
