// `workpad settle`: questions answered elsewhere stop counting as unanswered, on the page (folded into
// a finished box, no counter) and for agents (status); an answer opens one again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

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
  assert.equal(await page.locator('form[data-wp-settled]').count(), 3)
  assert.match(proj.cli('status', '--page', 'p'), /nothing open/)
  assert.equal(proj.run(['settle', 'p', '--all']).stdout.trim(), 'nothing to settle on p')

  // the reader answers one after all ("change" opens its box): it counts again, as an answer
  await page.locator('form[name=two] .wp-folded-reopen').click()
  await page.locator('form[name=two] label', { hasText: 'Yes' }).click()
  await page.locator('form[name=two] button', { hasText: 'Send' }).click()
  await until('two answered', () => proj.events().find(e => e.type === 'two') ?? null)
  await until('no longer settled', () => page.locator('form[name=two][data-wp-settled]').count().then(n => n === 0 || null))
  assert.deepEqual(errors, [])
})

test("the reader's Settle in a form's chat: by their message or none; handed to the agent; Reopen opens it again", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('logger')}\n${FORM('cache')}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const composer = (form: string) => page.locator(`form[name=${form}] .wp-chat-new`)
  const button = (form: string, text: string) => composer(form).locator('button', { hasText: text })
  await until('Settle beside Ask', () => button('logger', 'Settle').count().then(n => n === 1 || null))
  assert.equal(await button('logger', 'Ask').count(), 1)
  assert.equal(await page.locator('.wp-chat-block .wp-chat-new button', { hasText: 'Settle' }).count(), 0, 'not in a chat of no form')

  // with text: the message is theirs, and it settled the form
  await composer('logger').locator('textarea').fill('Pino, for its speed.')
  await button('logger', 'Settle').click()
  const settle = await until('the settle', () => proj.events().find(e => e.type === 'form:settle') ?? null)
  const message = proj.events().find(e => e.type === 'chat:message' && e.data.chat === 'logger')!
  assert.equal(message.data.text, 'Pino, for its speed.')
  assert.deepEqual(settle.data, { form: 'logger', message: message.id })
  await until('logger settled', () => page.locator('form[name=logger][data-wp-settled]').count().then(n => n === 1 || null))
  assert.equal(await page.locator('form[name=logger] > .wp-form-settled a').getAttribute('href'), `#message:${message.id}`)
  await until('it reads Reopen', () => button('logger', 'Reopen').count().then(n => n === 1 || null))
  assert.equal(await button('logger', 'Settle').count(), 0)

  // the agent is handed it like an answer
  const heard = proj.run(['listen', '--wait', '--page', 'p', '--timeout', '10'])
  assert.ok(heard.stdout.split('\n').some(l => l && JSON.parse(l).type === 'form:settle'), heard.stdout)

  // settled, it is a finished question's box; its chat, in the dock, has Reopen: open again, Settle back
  await page.waitForSelector('form[name=logger][data-wp-folded] .wp-folded')
  await page.locator('form[name=logger] .wp-folded-chatbar').click()
  const panel = page.locator('.wp-chat-panel[data-chat=logger]')
  await panel.locator('.wp-chat-settle', { hasText: 'Reopen' }).click()
  await until('logger open', () => page.locator('form[name=logger][data-wp-open]').count().then(n => n === 1 || null))
  await until('Settle back', () => button('logger', 'Settle').count().then(n => n === 1 || null))
  assert.equal(await page.locator('form[name=logger] > .wp-form-settled').count(), 0)
  assert.ok(proj.events().some(e => e.type === 'form:reopen' && e.data.form === 'logger'))
  // handed to the agent too, and counted received
  const reopened = proj.run(['listen', '--wait', '--page', 'p', '--timeout', '10'])
  assert.ok(reopened.stdout.split('\n').some(l => l && JSON.parse(l).type === 'form:reopen'), reopened.stdout)
  assert.doesNotMatch(proj.cli('status', '--page', 'p'), /no agent received/)

  // an empty box: it just settles
  await button('cache', 'Settle').click()
  await until('cache settled', () => page.locator('form[name=cache][data-wp-settled]').count().then(n => n === 1 || null))
  assert.deepEqual(proj.events().findLast(e => e.type === 'form:settle')!.data, { form: 'cache' })
  assert.ok(!proj.events().some(e => e.type === 'chat:message' && e.data.chat === 'cache'))
  assert.match(proj.cli('status', '--page', 'p'), /logger/)
  assert.doesNotMatch(proj.cli('status', '--page', 'p'), /waiting for the reader: .*cache/)
  assert.deepEqual(errors, [])
})

test('settle --replace-with keeps a form chat that talked where the form was; check passes', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('logger')}\n${FORM('cache')}\n${FORM('quiet')}\nAfter.\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const file = path.join(proj.dir, '.workpad', 'pages', 'p.md')
  const say = (chat: string) =>
    proj.run(['append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat }), '--text-file', '-'], {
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
  assert.equal(await page.locator('#wp-chat-dock [data-orphan]').count(), 0, 'no chat left without its place')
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
    ['append', '--page', 'p', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--settles', '--text-file', '-'],
    { input: 'Pino, then.\n' },
  )
  assert.equal(out.status, 0, out.stderr)
  const id = out.stdout.split('\n')[0]!.split(' ')[1]
  await until('logger settled', () => page.locator('form[name=logger][data-wp-settled]').count().then(n => n === 1 || null))
  const link = page.locator('form[name=logger] > .wp-form-settled a')
  await until('the link', () => link.count().then(n => n === 1 || null))
  assert.equal(await link.getAttribute('href'), `#message:${id}`)
  await until('the message it links to', () => page.locator(`[id="message:${id}"]`).count().then(n => n === 1 || null))
  assert.equal(await page.locator('form[name=storage] .wp-form-settled').count(), 0)
  assert.deepEqual(errors, [])
})
