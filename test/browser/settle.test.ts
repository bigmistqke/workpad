// `workpad settle`: questions answered elsewhere stop counting as unanswered, on the page (folded into
// a finished box, no counter) and for agents (status); an answer opens one again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, project, until } from './project.ts'

const FORM = (name: string) => `:::form{name=${name}}\n:radio[Yes]{name=x} :radio[No]{name=x}\n:::\n`

test('settle: the open questions, or those named; dimmed, uncounted, out of status; an answer opens one again', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('one')}\n${FORM('two')}\n${FORM('three')}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await until('three open', () => page.locator('form[data-wp-open]').count().then(n => n === 3 || null))
  // the open questions, as the tab title counts them
  const counted = (n: number) => async () => {
    const title = await page.title()
    return (n ? title.startsWith(`(!${n}) `) : !title.startsWith('(!')) || null
  }
  await until('counted', counted(3))

  // one named; one that isn't there is refused, saying what is
  const wrong = proj.run(['settle', 'p', 'nope'])
  assert.equal(wrong.status, 1)
  assert.match(wrong.stderr, /no form nope on p: its questions are one, two, three/)
  assert.equal(proj.run(['settle', 'p', 'one']).stdout.trim(), 'settled on p: one')
  await until('one dimmed', () => page.locator('form[name=one][data-wp-settled]').count().then(n => n === 1 || null))
  await until('two counted', counted(2))

  // no forms named: nothing settles, it asks for --all and says which are open
  const bare = proj.run(['settle', 'p'])
  assert.equal(bare.status, 1)
  assert.match(bare.stderr, /--all for every open one: open on p are two, three/)
  assert.equal(proj.run(['settle', 'p', 'two', '--all']).status, 1)

  // the rest: all that are open
  assert.equal(proj.run(['settle', 'p', '--all']).stdout.trim(), 'settled on p: two, three')
  await until('none counted', counted(0))
  await becomes(() => page.locator('form[data-wp-settled]').count(), 3)
  assert.match(proj.cli('status', '--pad', 'p'), /nothing open/)
  assert.equal(proj.run(['settle', 'p', '--all']).stdout.trim(), 'nothing to settle on p')

  // the reader answers one after all (its chevron unfolds it, a pick answers it): it counts again, as an answer
  await page.locator('form[name=two] .wp-folded-bar > [data-wp-unfold]').click()
  await page.locator('form[name=two] label', { hasText: 'Yes' }).click()
  await page.locator('form[name=two] button.wp-decided-change[title="Answer Yes"]').click()
  await until('two answered', () => proj.events().find(e => e.type === 'two') ?? null)
  await until('no longer settled', () => page.locator('form[name=two][data-wp-settled]').count().then(n => n === 0 || null))
  assert.deepEqual(errors, [])
})

test("the reader's Settle in a form's chat: by their message or none; handed to the agent; settled, no Settle or Reopen there", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('logger')}\n${FORM('cache')}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const composer = (form: string) => page.locator(`form[name=${form}] .wp-chat-input`)
  const button = (form: string, name: string) => composer(form).getByRole('button', { name, exact: true })
  await until('Settle beside Ask', () => button('logger', 'Settle').count().then(n => n === 1 || null))
  await becomes(() => button('logger', 'Ask').count(), 1)
  await becomes(
    () => page.locator('.wp-chat-block .wp-chat-input').getByRole('button', { name: 'Settle', exact: true }).count(),
    0,
    'not in a chat of no form',
  )

  // with text: the message is theirs, and it settled the form
  await composer('logger').locator('textarea').fill('Pino, for its speed.')
  await button('logger', 'Settle').click()
  const settle = await until('the settle', () => proj.events().find(e => e.type === 'form:settle') ?? null)
  const message = proj.events().find(e => e.type === 'chat:message' && e.data.chat === 'logger')!
  assert.equal(message.data.text, 'Pino, for its speed.')
  assert.deepEqual(settle.data, { form: 'logger', message: message.id })
  await until('logger settled', () => page.locator('form[name=logger][data-wp-settled]').count().then(n => n === 1 || null))
  await becomes(
    () => page.locator('form[name=logger] .wp-form-settled a').getAttribute('href'),
    `#message:${message.id}`,
  )
  // settled: neither Settle nor Reopen in its chat (it opens again by unfolding it and answering)
  await until('no Settle', () => button('logger', 'Settle').count().then(n => n === 0 || null))
  await becomes(() => button('logger', 'Reopen').count(), 0)

  // the agent is handed it like an answer
  const heard = proj.run(['listen', '--wait', '--pad', 'p', '--timeout', '10'])
  assert.ok(heard.stdout.split('\n').some(l => l && JSON.parse(l).type === 'form:settle'), heard.stdout)

  // an empty box: it just settles
  await button('cache', 'Settle').click()
  await until('cache settled', () => page.locator('form[name=cache][data-wp-settled]').count().then(n => n === 1 || null))
  // the page shows it settled at once, before the log has it (an append is optimistic)
  const second = await until('its settle in the log', () => proj.events().filter(e => e.type === 'form:settle')[1])
  assert.deepEqual(second.data, { form: 'cache' })
  assert.ok(!proj.events().some(e => e.type === 'chat:message' && e.data.chat === 'cache'))
  assert.match(proj.cli('status', '--pad', 'p'), /logger/)
  assert.doesNotMatch(proj.cli('status', '--pad', 'p'), /waiting for the reader: .*cache/)
  assert.deepEqual(errors, [])
})

test('settle --replace-with keeps a form chat that talked where the form was; check passes', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('logger')}\n${FORM('cache')}\n${FORM('quiet')}\nAfter.\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const file = path.join(proj.dir, '.workpad', 'pads', 'p.md')
  const say = (chat: string) =>
    proj.run(['append', '--pad', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat }), '--text-file', '-'], {
      input: 'Pino?\n',
    })
  say('logger')
  say('cache')
  // talked: its chat goes after the decision
  const r = proj.run(['settle', 'p', 'logger', '--replace-with', '-'], { input: '**Decided:** pino.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(fs.readFileSync(file, 'utf8'), /\*\*Decided:\*\* pino\.\n\n::chat\{name=logger\}\n/)
  // the decision brings a chat of that name: none added
  proj.run(['settle', 'p', 'cache', '--replace-with', '-'], { input: ':::chat{name=cache}\n**Decided:** none.\n:::\n' })
  assert.equal(fs.readFileSync(file, 'utf8').match(/chat\{name=cache\}/g)?.length, 1)
  // no messages: no chat
  proj.run(['settle', 'p', 'quiet', '--replace-with', '-'], { input: '**Decided:** quiet.\n' })
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /name=quiet/)
  const check = proj.run(['check', 'p'])
  assert.equal(check.status, 0, check.stdout + check.stderr)
  await page.goto(proj.url('p'))
  await until('the chat in place', () =>
    page.locator('.wp-chat-block[data-chat=logger] .wp-chat-message').count().then(n => n === 1 || null),
  )
  assert.deepEqual(errors, [])
})

test('append --settles: the reply settles its form, which links to the message',{ timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('logger')}\n${FORM('storage')}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await until('two open', () => page.locator('form[data-wp-open]').count().then(n => n === 2 || null))
  const out = proj.run(
    ['append', '--pad', 'p', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--settles', '--text-file', '-'],
    { input: 'Pino, then.\n' },
  )
  assert.equal(out.status, 0, out.stderr)
  const id = out.stdout.split('\n')[0]!.split(' ')[1]
  await until('logger settled', () => page.locator('form[name=logger][data-wp-settled]').count().then(n => n === 1 || null))
  const link = page.locator('form[name=logger] .wp-form-settled a')
  await until('the link', () => link.count().then(n => n === 1 || null))
  await becomes(() => link.getAttribute('href'), `#message:${id}`)
  await until('the message it links to', () => page.locator(`[id="message:${id}"]`).count().then(n => n === 1 || null))
  await becomes(() => page.locator('form[name=storage] .wp-form-settled').count(), 0)
  assert.deepEqual(errors, [])
})

test('a form in a chat message counts until the reader writes in that chat after it; then `workpad status` leaves it out, and settle still names it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('one')}\n:::chat{name=talk}\n:::\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea')
  const counted = (n: number) => async () => {
    const title = await page.title()
    return (n ? title.startsWith(`(!${n}) `) : !title.startsWith('(!')) || null
  }
  await until('one counted', counted(1))
  const text = ':::form{name=ask}\n:radio[Yes]{name=x} :radio[No]{name=x}\n:::'
  proj.cli('append', '--pad', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text }))
  await page.locator('[data-chat=talk] form[name="talk/ask"]').waitFor()
  await until('both counted', counted(2))
  assert.match(proj.cli('status', '--pad', 'p'), /talk\/ask/)

  // the reader answers in words: the chat's form no longer counts, the page's own form does
  await page.fill('[data-chat=talk] textarea', 'let me think')
  await page.press('[data-chat=talk] textarea', 'Enter')
  await until('only the page form counted', counted(1))
  // passed over, it no longer reminds the agent either: `status` leaves it out, as the bar does
  const status = proj.cli('status', '--pad', 'p')
  assert.doesNotMatch(status, /talk\/ask/, 'passed over: not listed for the agent')
  // the page's own form, `one`, still is
  assert.match(status, /nobody listens for one$/m)

  // it stays open in the page's state, so the agent can still settle it by name
  const r = proj.run(['settle', 'p', 'talk/ask'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout + r.stderr, /talk\/ask/)
  assert.deepEqual(errors, [])
})

test('settle --replace-with refuses a form the reader answered: it stays, its answer in its box', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('logger')}\n${FORM('cache')}\nAfter.\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const file = path.join(proj.dir, '.workpad', 'pads', 'p.md')
  // the reader answers logger in the page
  await page.goto(proj.url('p'))
  await page.waitForSelector('form[name=logger][data-wp-open]', { state: 'attached' })
  await page.locator('form[name=logger] input[type=radio]').first().check()
  await page.locator('form[name=logger] button.wp-primary').click()
  await until('the answer logged', () => (proj.events().some(e => e.type === 'logger' && e.from !== 'cli') ? true : null))
  const before = fs.readFileSync(file, 'utf8')
  const r = proj.run(['settle', 'p', 'logger', '--replace-with', '-'], { input: '**Decided:** pino.\n' })
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /answered logger/)
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'the page as it was')
  // one nobody answered is still replaced
  const ok = proj.run(['settle', 'p', 'cache', '--replace-with', '-'], { input: '**Decided:** none.\n' })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(fs.readFileSync(file, 'utf8'), /\*\*Decided:\*\* none\./)
  assert.deepEqual(errors, [])
})

test('settle --replace-with refuses while the form chat waits for an answer; once answered, or settled without replacing, it works', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('logger')}\nAfter.\n` } })
  t.after(() => proj.close())
  const file = path.join(proj.dir, '.workpad', 'pads', 'p.md')
  // the reader's message: not from the command line
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id: 'm1', ts: new Date().toISOString(), pad: 'p', type: 'chat:message', data: { chat: 'logger', text: 'Why pino?' } }) +
      '\n',
  )
  const before = fs.readFileSync(file, 'utf8')
  const r = proj.run(['settle', 'p', 'logger', '--replace-with', '-'], { input: '**Decided:** pino.\n' })
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /chat of logger on p has a message from the reader without an answer/)
  assert.match(r.stderr, /answer it in the chat first.*settle without replacing/)
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'the page as it was')
  assert.ok(!proj.events().some(e => e.type === 'form:settle'), 'nothing settled')
  // answered in the chat: replaced, the chat kept where the form was
  proj.run(['append', '--pad', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'logger' }), '--text-file', '-'], {
    input: 'Fast.\n',
  })
  const ok = proj.run(['settle', 'p', 'logger', '--replace-with', '-'], { input: '**Decided:** pino.\n' })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(fs.readFileSync(file, 'utf8'), /\*\*Decided:\*\* pino\.\n\n::chat\{name=logger\}\n/)
})

test('settle without --replace-with still settles a form whose chat waits for an answer', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('logger')}\nAfter.\n` } })
  t.after(() => proj.close())
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id: 'm1', ts: new Date().toISOString(), pad: 'p', type: 'chat:message', data: { chat: 'logger', text: 'Why?' } }) + '\n',
  )
  const r = proj.run(['settle', 'p', 'logger'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /settled on p: logger/)
})
