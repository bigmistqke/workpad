// A tab loads its page's events whole once, then only what changed: the events after the place its
// last load ended (its cursor), and the marks of earlier ones that changed (received, handled).
// What rewrites the log (`workpad edit`) loads them whole again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { START, becomes, browser, project, until } from './project.ts'

const PAGE = `# Talk

:::chat{name=talk}
:::
`

interface Loaded {
  cursor: string
  full?: true
  events: { id: string }[]
  marks?: Record<string, { receivedBy?: string }>
}

test('a tab fetches only new events and changed marks; an edit loads them whole', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // each load of the page's events: the cursor it asked from, and what came back
  const loads: Loaded[] = []
  page.on('response', async res => {
    const at = new URL(res.url())
    if (at.pathname !== '/api/wp/events' || res.request().method() !== 'GET') return
    loads.push({ cursor: at.searchParams.get('cursor')!, ...(await res.json()) })
  })
  await page.goto(proj.url('q'))
  await page.waitForSelector('section[data-chat=talk] textarea')
  await until('loaded whole', () => loads.find(l => l.full))
  // the page settles first: its own load once its live channel opens (whole too), and the seen flag
  // it sets for what the reader sees as it opens, in the log and loaded back. Else either can come
  // in the same load as the agent's message below
  await until('loaded whole again, on its live channel', () => loads.filter(l => l.full).length >= 2 || null)
  const seen = await until('its seen flag in the log', () => proj.events().find(e => e.type === 'workpad:flag'))
  await until('its seen flag loaded', () => loads.find(l => l.events.some(e => e.id === seen.id)))

  // an agent's message: the next load asks from where the last ended, and gets just that
  const hello = proj.logged(
    proj.cli(
      'append',
      '--page',
      'q',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'talk', text: 'hello' }),
    ),
  )
  await page.waitForSelector('.wp-chat-bubble >> text=hello')
  const step = await until('a load brought it', () => loads.find(l => l.events.some(e => e.id === hello.id)))
  assert.notEqual(step.cursor, '', 'asked from a cursor')
  assert.equal(step.full, undefined, 'not whole')
  assert.deepEqual(
    step.events.map(e => e.id),
    [hello.id],
  )

  // the reader's message, then an agent receives it: the mark comes on its own, for the earlier event
  await page.fill('section[data-chat=talk] textarea', 'is anyone there?')
  await page.click('section[data-chat=talk] .wp-chat-input button')
  const line = page.locator('.wp-chat-message[data-from=you] .wp-chat-delivery')
  await until('sent', async () => (await line.textContent().catch(() => null))?.startsWith('not received: no one follows') || null)
  const mine = proj.events().find(e => e.type === 'chat:message' && e.data.text === 'is anyone there?')!
  // loaded back before an agent receives it: else the load brings it with its mark already on it
  await until('the message loaded', () => loads.find(l => l.events.some(e => e.id === mine.id)))
  const as = { WORKPAD_AGENT: 'helper-1', CLAUDE_CODE_SESSION_ID: '' }
  proj.cliWith(as, 'agent', 'name', 'Helper')
  const wait = proj.spawnWith(as, 'listen', '--wait', '--page', 'q')
  await until('the wait got it', () => wait.output(), START)
  await until('the chat says who received it', async () => (await line.textContent()) === 'received by Helper' || null)
  // the loads are noted as their bodies are read, which can come after the page showed what they brought
  await becomes(
    () => loads.some(l => !l.full && l.marks?.[mine.id]?.receivedBy === 'Helper'),
    true,
    "the received mark came as the earlier event's mark",
  )

  // the agent's message edited in place: loaded whole, the new text shown
  const before = loads.length
  proj.cli('edit', hello.id, '--data', JSON.stringify({ text: 'hello, edited' }))
  await page.waitForSelector('.wp-chat-bubble >> text=hello, edited')
  await becomes(() => loads.slice(before).some(l => l.full), true, 'the edit loaded them whole')
  assert.deepEqual(errors, [])
})
