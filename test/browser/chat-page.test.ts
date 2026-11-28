// A chat as a small whiteboard: the agent's message is a page in the chat (every block), a form in it
// named in the chat, `<chat>/<name>`, and sent like a page's; the reader's message is plain markdown.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

test(
  "chat as a page: a form in the agent's message is sent as <chat>/<name>; the reader's stays text",
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('p'))
    await page.waitForSelector('[data-chat=talk] textarea')
    const say = (text: string) =>
      proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text }))
    say(
      'Which way?\n\n:::form{name=way}\n:radio[Plain links]{name=cross value=plain} :radio[Full URL]{name=cross value=url}\n:::\n\n:::details[Why ask?]\nBecause.\n:::',
    )
    const form = page.locator('[data-chat=talk] form[name="talk/way"]')
    await form.waitFor()
    assert.equal(await form.getAttribute('id'), 'form:talk/way')
    // a question of the page: waiting for the reader, as one on the page would be
    await until('marked open', () => form.evaluate(f => f.hasAttribute('data-wb-open') || null))
    assert.equal(await page.locator('[data-chat=talk] details[id="details:talk/why-ask"]').count(), 1)

    await form.locator('label', { hasText: 'Plain links' }).click()
    await form.locator('button').click()
    const sent = await until('the answer in the log', () => proj.events().find(e => e.type === 'talk/way') ?? null)
    assert.deepEqual(sent.data, { cross: 'plain' })

    // the agent reworks its message (an option more): it updates in place, marked new until seen,
    // and the form, keeping its name, keeps its answer
    const posted = proj.events().find(e => e.type === 'chat:message')!
    proj.cli(
      'edit',
      posted.id,
      '--data',
      JSON.stringify({
        text: 'Which way?\n\n:::form{name=way}\n:radio[Plain links]{name=cross value=plain} :radio[Full URL]{name=cross value=url} :radio[Both]{name=cross value=both}\n:::',
      }),
    )
    await until('the new option shows', () => form.locator('label', { hasText: 'Both' }).count())
    await until('marked new', () =>
      page.evaluate(() => !!document.querySelector('[data-chat=talk] .wb-chat-bubble.wb-new') || null),
    )
    assert.equal(await form.locator('input[value=plain]').isChecked(), true, 'its answer still in it')

    // the reader's message: plain markdown, a form written in it stays text
    await page.fill('[data-chat=talk] textarea', ':::form{name=mine}\n:button[Go]\n:::')
    await page.press('[data-chat=talk] textarea', 'Enter')
    await until('the message shows', () =>
      page.evaluate(() => [...document.querySelectorAll('[data-chat=talk] .wb-chat-message')].length === 2 || null),
    )
    assert.equal(
      await page.locator('[data-chat=talk] form[name="mine"], [data-chat=talk] form[name="talk/mine"]').count(),
      0,
    )
    // the chat taken off for good: its messages go, and the answers to the forms in them
    assert.match(
      proj.cli('chat', 'prune', 'p', 'talk'),
      /pruned 2 messages of chat talk on p, and 1 answer to the forms in them/,
    )
    assert.equal(proj.events().filter(e => e.type === 'talk/way').length, 0)
    assert.deepEqual(errors, [])
  },
)

test(
  "chat as a page under a form: a form in the agent's message is sent, not submitted by the browser",
  { timeout: 60000 },
  async t => {
    // the chat under a form is inside that form, so a form in its message is a form in a form
    const proj = await project({ pages: { p: '# P\n\n:::form{name=ask}\n:radio[Yes]{name=pick}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    proj.cli(
      'append',
      '--page',
      'p',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'ask', text: ':::form{name=seam}\n:radio[Agnostic]{name=pick}\n:::' }),
    )
    await page.goto(proj.url('p'))
    const form = page.locator('form[name="ask/seam"]')
    await form.waitFor({ state: 'attached' })
    const at = page.url()
    // as its button sends it: the browser's own submit, unless the page takes it
    await form.evaluate((f: HTMLFormElement) => {
      f.querySelector<HTMLInputElement>('input[value=Agnostic]')!.checked = true
      f.requestSubmit(f.querySelector('button'))
    })
    const sent = await until('the answer in the log', () => proj.events().find(e => e.type === 'ask/seam') ?? null)
    assert.deepEqual(sent.data, { pick: 'Agnostic' })
    assert.equal(page.url(), at, 'the page did not go anywhere')
    assert.equal(proj.events().filter(e => e.type === 'ask').length, 0, 'the form around it was not sent')
    assert.deepEqual(errors, [])
  },
)

test('a chat message is new only when the agent edits it: not the reader’s, not on load', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'before' }))
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] .wb-chat-message[data-from=agent] .wb-chat-bubble[data-md]')
  await page.fill('[data-chat=talk] textarea', 'mine')
  await page.press('[data-chat=talk] textarea', 'Enter')
  await until('the reader’s message in the log', () =>
    proj.events().some(e => e.type === 'chat:message' && e.data.text === 'mine') || null,
  )
  await page.waitForTimeout(500)
  const marked = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-chat=talk] .wb-chat-bubble.wb-new')].map(b => b.textContent!.trim()),
    )
  assert.deepEqual(await marked(), [], 'neither is new')
  const agent = proj.events().find(e => e.type === 'chat:message' && e.data.text === 'before')!
  proj.cli('edit', agent.id, '--data', JSON.stringify({ text: 'after' }))
  await until('the edit marked new', async () => ((await marked()).includes('after') ? true : null))
  assert.deepEqual(await marked(), ['after'])
  assert.deepEqual(errors, [])
})

test('a form in a message under a form closes once that form is decided: no longer unanswered', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::form{name=ask}\n:radio[Yes]{name=pick}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli(
    'append',
    '--page',
    'p',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'ask', text: ':::form{name=more}\n:radio[Sure]{name=x}\n:::' }),
  )
  await page.goto(proj.url('p'))
  const inner = page.locator('form[name="ask/more"]')
  await inner.waitFor({ state: 'attached' })
  await until('the inner form open', () => inner.evaluate(f => f.hasAttribute('data-wb-open') || null))
  // the reader answers the outer form, and the agent decides it
  fs.appendFileSync(
    path.join(proj.dir, '.whiteboard', 'events.ndjson'),
    JSON.stringify({ id: 'o1', ts: new Date().toISOString(), page: 'p', type: 'ask', action: 'Send', data: { pick: 'Yes' } }) + '\n',
  )
  proj.cli('handled', 'o1')
  await until('the inner form settled', () => inner.evaluate(f => f.hasAttribute('data-wb-settled') || null))
  assert.equal(await inner.evaluate(f => f.hasAttribute('data-wb-open')), false, 'not counted as unanswered')
  assert.doesNotMatch(proj.cli('status', '--page', 'p'), /ask\/more/, 'the server agrees')
  assert.deepEqual(errors, [])
})

test('what the reader types in a chat stays until sent: across a reload, a change to the page and going elsewhere', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n', q: '# Q\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const box = page.locator('[data-chat=talk] textarea')
  await page.goto(proj.url('p'))
  await box.fill('half a thought')
  const kept = (what: string) => until(what, async () => (await box.inputValue()) === 'half a thought' || null)
  await page.reload()
  await kept('back after a reload')

  // the agent rewrites the page while the reader types
  proj.page('p', '# P, again\n\nMore now.\n\n:::chat{name=talk}\n:::\n')
  await until('the page updated', async () => (await page.textContent('h1'))?.includes('again') || null)
  await kept('kept through a change to the page')

  await page.goto(proj.url('q'))
  await page.goto(proj.url('p'))
  await kept('back after going elsewhere')

  await box.press('Enter')
  await until('sent', () => proj.events().find(e => e.type === 'chat:message') ?? null)
  // drawn as markdown: nothing of it still being fetched when the page reloads
  await page.waitForSelector('[data-chat=talk] .wb-chat-bubble[data-md]')
  await page.reload()
  await page.waitForSelector('[data-chat=talk] textarea')
  assert.equal(await box.inputValue(), '', 'sent: no longer kept')
  assert.deepEqual(errors, [])
})

test('the chat box shows a scrollbar only once it is as tall as it may be', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const box = page.locator('[data-chat=talk] textarea')
  await box.waitFor()
  const overflow = () => box.evaluate(el => getComputedStyle(el).overflowY)
  await until('measured', async () => (await overflow()) === 'hidden' || null)
  await box.fill(Array.from({ length: 4 }, (_, i) => `line ${i}`).join('\n'))
  assert.equal(await overflow(), 'hidden', 'a few lines fit: no scrollbar')
  await box.fill(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'))
  await until('scrolls when full', async () => (await overflow()) === 'auto' || null)
  assert.deepEqual(errors, [])
})
