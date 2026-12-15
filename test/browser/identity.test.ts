// Who runs a command: `--agent`, else `WORKPAD_AGENT`, else the session an agent plugin names, else
// nobody. What an agent appends records it (`by`), from any harness, a shell or a script.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { START, becomes, browser, project, until } from './project.ts'

const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`

test('identity: --agent, then WORKPAD_AGENT, then a plugin’s session, else none', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { p: '# P\n' } })
  t.after(() => proj.close())
  const append = (args: string[], env: Record<string, string> = {}) =>
    proj.logged(
      proj.run(['append', '--page', 'p', '--type', 'chat:message', '--data', '{"chat":"c","text":"hi"}', ...args], {
        env: { CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: '', ...env },
      }).stdout,
    )
  assert.equal(append(['--agent', 'reviewer'], { WORKPAD_AGENT: 'other', CLAUDE_CODE_SESSION_ID: 's1' }).by, 'reviewer')
  assert.equal(append([], { WORKPAD_AGENT: 'other', CLAUDE_CODE_SESSION_ID: 's1' }).by, 'other')
  assert.equal(append([], { CLAUDE_CODE_SESSION_ID: 's1' }).by, 's1')
  assert.equal(append([]).by, undefined, 'nobody said who')

  const answer = append(['--agent', 'reviewer'])
  // it names what it handled, in one line; the mark in the log says by whom
  assert.equal(proj.run(['handled', answer.id], { env: { WORKPAD_AGENT: 'lead' } }).stdout, `handled ${answer.id}\n`)
  const handled = proj.events().find(e => e.type === 'workpad:handled' && e.data.event === answer.id)!
  assert.equal(handled.by, 'lead', 'handled says by whom')
  // again: nothing handled now, said on stderr
  const again = proj.run(['handled', answer.id])
  assert.equal(again.stdout, '')
  assert.match(again.stderr, /was handled already/)
})

test('workpad agent: who you are, one name each that replaces the last, everyone on the board', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { p: '# P\n' } })
  t.after(() => proj.close())
  const as = (id: string) => ({ env: { CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: id } })
  assert.match(proj.run(['agent'], as('s1')).stdout, /^s1 \(no name: workpad agent name <name>\)/)
  assert.equal(proj.run(['agent'], { env: { CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: '' } }).status, 1, 'nobody')

  proj.run(['agent', 'name', 'logger fix'], as('s1'))
  proj.run(['agent', 'name', 'reviewer'], as('s1'))
  proj.run(['agent', 'name', 'lead'], as('s2'))
  const names = () => proj.events().filter(e => e.type === 'workpad:name')
  assert.deepEqual(
    names().map(e => [e.by, e.data.name, e.page]),
    [
      ['s1', 'reviewer', ''],
      ['s2', 'lead', ''],
    ],
    'one each, on no page: the newer took the older one’s place',
  )
  assert.match(proj.run(['agent'], as('s1')).stdout, /^reviewer \(s1\)/)

  // the list: everyone, by name, what each is subscribed to
  proj.run(['new', 'mine'], as('s1'))
  const list = proj.run(['agent', 'list'], as('s1')).stdout
  assert.match(list, /^reviewer \(s1\) · you\n  subscribed: mine/m)
  assert.match(list, /^lead \(s2\)$/m)
  // status names the subscribers
  fs.writeFileSync(proj.run(['new', 'shared'], as('s2')).stdout.trim(), '# S\n\n:::form{name=q}\n:button[Go]\n:::\n')
  proj.run(['listen', '--wait', '--page', 'shared', '--timeout', '1'], as('s1'))
  assert.match(proj.run(['status'], as('s1')).stdout, /shared \(lead, you\)/)

  proj.run(['agent', 'name', '--clear'], as('s1'))
  assert.deepEqual(
    names().map(e => e.by),
    ['s2'],
    'cleared: gone from the log',
  )
})

test('the list of who listens shows a name once the agent gives itself one, the id on hover', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { p: '# P\n\n:::form{name=q}\n:button[Go]\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  const listen = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: 'abc-123' }, 'listen', '--page', 'p')
  t.after(async () => {
    listen.kill()
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.waitForSelector('.wp-live[data-agent]')
  await page.click('.wp-live')
  const row = page.locator('.wp-listeners li')
  await until('the id, unnamed', async () => ((await row.textContent()) === 'abc-123' ? true : null))
  proj.run(['agent', 'name', 'reviewer'], { env: { CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: 'abc-123' } })
  await until('the name, as it is given', async () => ((await row.textContent()) === 'reviewer' ? true : null))
  await becomes(() => row.getAttribute('title'), 'abc-123')
  // its button copies the id; with a mouse it shows on the row pointed at
  const copy = row.locator('.wp-listeners-copy')
  await row.hover()
  await becomes(() => copy.isVisible(), true)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  // a click anywhere on the row copies it too
  await row.locator('.wp-listeners-who').click()
  await until('a check for a moment', () => copy.evaluate(b => b.hasAttribute('data-copied') || null))
  await becomes(() => page.evaluate(() => navigator.clipboard.readText()), 'abc-123')
  assert.deepEqual(errors, [])
})

test('an agent listening several ways is one row in the list of who listens; each unnamed process is one of its own', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { p: '# P\n\n:::form{name=q}\n:button[Go]\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  const as = (agent: string) => ({ CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: agent })
  const anon = { CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: '' }
  const listens = [
    proj.spawnWith(as('abc-123'), 'listen', '--page', 'p'),
    proj.spawnWith(as('abc-123'), 'listen', '--page', 'p'),
    proj.spawnWith(anon, 'listen', '--page', 'p'),
    proj.spawnWith(anon, 'listen', '--page', 'p'),
  ]
  t.after(async () => {
    for (const l of listens) l.kill()
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await until(
    'all four listen',
    async () => (await (await fetch(proj.url('api/wp/listeners?page=p'))).json()).length === 4 || null,
    START,
  )
  await page.click('.wp-live')
  const rows = () => page.locator('.wp-listeners li').allTextContents()
  await until('three rows', async () => ((await rows()).length === 3 ? true : null))
  await becomes(async () => (await rows()).sort(), ['abc-123', 'unnamed', 'unnamed'])
  await becomes(async () => /3 listen on this page/.test((await page.getAttribute('.wp-live', 'title'))!), true)
  assert.deepEqual(errors, [])
})
