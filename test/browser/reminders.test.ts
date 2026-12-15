// Reminding the agent to wait again: `wait` says what is still unanswered when it hands out an
// answer, and a listen on a page subscribes who runs it. Claude Code's Stop hook, which reminds at
// a turn's end: stop-hook.test.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { START, browser, project, until } from './project.ts'

const FORM = (name: string) => `:::form{name=${name}}\n:text[Why]{name=why}\n:::\n`

/** A chat message of the reader's, straight into the log. */
const readerSays = (dir: string, page: string, chat: string, id: string) =>
  fs.appendFileSync(
    path.join(dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id, ts: new Date().toISOString(), page, type: 'chat:message', action: null, data: { chat, text: 'pino?' } }) +
      '\n',
  )

test(
  'wait: with the answer, what is still unanswered on the page and the command to wait again',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: `# Two\n\n${FORM('first')}\n${FORM('second')}` } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    const wait = proj.spawn('listen', '--wait', '--page', 'p')
    let stderr = ''
    wait.stderr!.on('data', d => {
      stderr += d
    })
    await page.goto(proj.url('p'))
    await page.fill('form[name=first] input[name=why]', 'because')
    await page.click('form[name=first] button')
    const out = await until('the answer', () => wait.output(), START)
    assert.equal(JSON.parse(out).type, 'first')
    // it may have exited already by the time the answer is read
    if (wait.exitCode === null) await new Promise(r => wait.on('exit', r))
    assert.match(stderr, /still unanswered on p: second → run `workpad listen --wait --page \S*p\.md` again/)
    assert.deepEqual(errors, [])
  },
)

test('wait: an open form whose chat talked within it is marked, to --settles it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# Two\n\n${FORM('first')}\n${FORM('second')}` } })
  t.after(() => proj.close())
  const wait = proj.spawn('listen', '--wait', '--page', 'p')
  let stderr = ''
  wait.stderr!.on('data', d => {
    stderr += d
  })
  await until('the wait listens', () => proj.run(['status', '--page', 'p']).stdout.includes('waiting for the reader') || null, START)
  readerSays(proj.dir, 'p', 'first', 'c1')
  await until('the message', () => wait.output())
  if (wait.exitCode === null) await new Promise(r => wait.on('exit', r))
  assert.match(stderr, /still unanswered on p: first \(its chat talked: --settles if it decided it\), second → run/)
})

test(
  'subscriptions: new and a listen on a page subscribe who runs them, once; status names them',
  { timeout: 60000 },
  async t => {
    const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
    const proj = await project({ config: CONFIG, pages: { board: `# Board\n\n${FORM('ask')}` } })
    t.after(() => proj.close())
    const env = (session: string) => ({ env: { CLAUDE_CODE_SESSION_ID: session, WORKPAD_AGENT: '' } })
    proj.run(['new', 'mine'], env('first'))
    // a listen on a page subscribes who listens; again, it subscribes no one twice
    proj.run(['listen', '--wait', '--page', 'board', '--timeout', '1'], env('first'))
    proj.run(['listen', '--wait', '--page', 'board', '--timeout', '1'], env('first'))
    proj.run(['listen', '--wait', '--page', 'board', '--timeout', '1', '--agent', 'lead'], env('second'))
    const subscribed = proj.events().filter(e => e.type === 'workpad:subscribe')
    assert.deepEqual(
      subscribed.map(e => `${e.page}:${e.by}`),
      ['mine:first', 'board:first', 'board:lead'],
    )
    assert.match(proj.run(['status'], env('first')).stdout, /board \(you, lead\)/)
    // an unnamed process subscribes no one
    proj.run(['listen', '--wait', '--page', 'board', '--timeout', '1'], { env: { CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: '' } })
    assert.equal(proj.events().filter(e => e.type === 'workpad:subscribe').length, 3)
    // claim is gone
    assert.equal(proj.run(['claim', 'board'], env('first')).status, 1)
  },
)
