// An event of a type that requires data (a chat message's chat and text) is refused without it, by
// `workpad append` and the API; and one already in the log without it is shown nowhere, so it isn't
// unread: neither the page's toast nor the server's count has it, while a whole message still counts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, project, still, until } from './project.ts'

// the chat far below the top, so a message in it is out of view (and stays unread) until gone to
const PAGE = `# P\n\n${Array.from({ length: 80 }, (_, i) => `Paragraph ${i}.`).join('\n\n')}\n\n:::chat{name=talk}\n:::\n`

test('append refuses a chat message or a comment without its text, and nothing is appended', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  t.after(() => proj.close())
  const append = (type: string, data?: string) =>
    proj.run(['append', '--page', 'p', '--type', type, ...(data === undefined ? [] : ['--data', data])])

  for (const [type, data, missing] of [
    ['chat:message', '{}', /chat and text are missing/],
    ['chat:message', undefined, /chat and text are missing/],
    ['chat:message', '{"chat":"talk","text":"  "}', /; text is missing/],
    ['chat:message', '{"text":"hi"}', /; chat is missing/],
    ['comments:new', '{"quote":"Paragraph 1"}', /; text is missing/],
  ] as const) {
    const r = append(type, data)
    assert.equal(r.status, 1, `${type} ${data}: refused`)
    assert.match(r.stderr, missing)
    assert.match(r.stderr, new RegExp(`a ${type} needs`))
    assert.match(r.stderr, /Its data: \{/, 'the shape it needs')
    assert.match(r.stderr, /the JSON in a file with --file message\.json, or the text on standard input with --text-file -/)
  }
  assert.deepEqual(
    proj.events().filter(e => e.type.includes(':message') || e.type.startsWith('comments:')),
    [],
    'nothing appended',
  )
  assert.equal(append('chat:message', '{"chat":"talk","text":"hi"}').status, 0, 'a whole one goes in')
})

test('a message the page cannot show is not unread; a whole one is, and the toast goes to it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // as an older command line left it: a chat message with no chat and no text
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    JSON.stringify({
      id: 'mx4uzhxq-2be4b1',
      ts: new Date().toISOString(),
      page: 'p',
      type: 'chat:message',
      action: null,
      data: {},
      from: 'cli',
    }) + '\n',
  )
  // the page's clock, to move it on past the unread toast's delay
  await page.clock.install()
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea', { state: 'attached' })
  const awaiting = () =>
    page.evaluate(async () => {
      const pages = (await (await fetch('/api/wp/pages')).json()) as { page: string; awaiting: number }[]
      return pages.find(p => p.page === 'p')!.awaiting
    })
  const toast = page.locator('[data-pill=unread]')
  // past the unread toast's 1 s delay (src/client/page/waiting.ts)
  await page.clock.fastForward(1100)
  await still()
  await becomes(() => toast.isHidden(), true, 'no toast for a message nothing shows')
  assert.equal(await awaiting(), 0, 'nor does the server count it')

  // the API refuses one too
  const refused = await page.evaluate(async () => {
    const r = await fetch('/api/wp/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page: 'p', type: 'chat:message', data: {} }),
    })
    return { status: r.status, body: await r.json() }
  })
  assert.equal(refused.status, 400)
  assert.match(refused.body.error, /a chat:message needs chat and text/)
  assert.equal(proj.events().filter(e => e.type === 'chat:message').length, 1, 'only the old one')

  // a whole message, out of view: unread, counted, and the toast goes to it
  const sent = proj.logged(
    proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'hello' })),
  )
  await toast.waitFor({ state: 'visible' })
  await becomes(() => toast.getAttribute('aria-label'), 'unread: 1')
  assert.equal(await awaiting(), 1)
  await toast.click()
  const message = page.locator(`[data-wp-message="${sent.id}"]`)
  await until('the message in view', () => message.isVisible().then(v => v && message.evaluate(el => {
    const r = el.getBoundingClientRect()
    return r.top >= 0 && r.bottom <= innerHeight
  })))
  await toast.waitFor({ state: 'hidden' })
  await until('the read is in the log', () =>
    proj.events().some(e => e.type === 'workpad:flag' && e.data.ids.includes(sent.id)),
  )
  assert.deepEqual(
    errors.filter(e => !e.includes('status of 400')),
    [],
    'none but the refusal asked for',
  )
})
