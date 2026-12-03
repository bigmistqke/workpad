// Reminding the agent to wait again: `wait` says what is still unanswered when it hands out an
// answer, and the Claude Code Stop hook continues a turn once when nobody listens.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

const FORM = (name: string) => `:::form{name=${name}}\n:text[Why]{name=why}\n:::\n`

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
    const out = await until('the answer', () => wait.output())
    assert.equal(JSON.parse(out).type, 'first')
    // it may have exited already by the time the answer is read
    if (wait.exitCode === null) await new Promise(r => wait.on('exit', r))
    assert.match(stderr, /still unanswered on p: second → run `workpad listen --wait --page \S*p\.md` again/)
    assert.deepEqual(errors, [])
  },
)

test(
  'the Stop hook: a turn ending with nobody listening goes on once, to start a wait; a continued one ends',
  { timeout: 60000 },
  async t => {
    const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    const session = 'session-1234'
    const file = proj.run(['new', 'mine'], { env: { CLAUDE_CODE_SESSION_ID: session } }).stdout.trim()
    assert.ok(file.endsWith('mine.md'), file)
    fs.writeFileSync(file, `# Mine\n\n${FORM('ask')}`)
    const stop = (active: boolean) =>
      proj.run(['claude', 'hook', 'stop'], {
        input: JSON.stringify({ session_id: session, stop_hook_active: active }),
      })

    const first = JSON.parse(stop(false).stdout)
    assert.equal(first.decision, undefined, 'context for the turn, not a block (no hook error, no list of every hook)')
    assert.equal(first.hookSpecificOutput.hookEventName, 'Stop')
    assert.equal(first.systemMessage, undefined, 'the reason alone: Claude Code shows it to the reader too')
    assert.match(
      first.hookSpecificOutput.additionalContext,
      /On your workpad page mine: nobody listens for ask\. Before ending your turn: run `workpad agent ping --wait` in the background if you haven't this session \(answers may come to you; it ends when you confirmed the pong, or when none came\); else run `workpad listen --wait --page \S*mine\.md` in the background\./,
    )
    const again = JSON.parse(stop(true).stdout)
    assert.equal(again.decision, undefined, 'a turn the hook continued ends')
    assert.match(again.systemMessage, /mine: nobody listens for ask/)

    // with a wait on the page, nothing to say
    const wait = proj.spawn('listen', '--wait', '--page', 'mine')
    await until('the wait listens', async () => !stop(false).stdout.trim() || null)

    // a chat where the reader wrote last: the turn goes on, to reply there
    fs.appendFileSync(
      path.join(proj.dir, '.workpad', 'events.ndjson'),
      JSON.stringify({
        id: 'c1',
        ts: new Date().toISOString(),
        page: 'mine',
        type: 'chat:message',
        action: null,
        data: { chat: 'talk', text: '?' },
      }) + '\n',
    )
    const asked = JSON.parse(await until('the hook sees the chat', () => stop(false).stdout.trim() || null))
    assert.match(asked.hookSpecificOutput.additionalContext, /reply in the chat talk/)
    wait.kill()
  },
)

/** A chat message of the reader's, straight into the log. */
const readerSays = (dir: string, page: string, chat: string, id: string) =>
  fs.appendFileSync(
    path.join(dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id, ts: new Date().toISOString(), page, type: 'chat:message', action: null, data: { chat, text: 'pino?' } }) +
      '\n',
  )

test('wait: an open form whose chat talked within it is marked, to --settles it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# Two\n\n${FORM('first')}\n${FORM('second')}` } })
  t.after(() => proj.close())
  const wait = proj.spawn('listen', '--wait', '--page', 'p')
  let stderr = ''
  wait.stderr!.on('data', d => {
    stderr += d
  })
  await until('the wait listens', () => proj.run(['status', '--page', 'p']).stdout.includes('waiting for the reader') || null)
  readerSays(proj.dir, 'p', 'first', 'c1')
  await until('the message', () => wait.output())
  if (wait.exitCode === null) await new Promise(r => wait.on('exit', r))
  assert.match(stderr, /still unanswered on p: first \(its chat talked: --settles if it decided it\), second → run/)
})

test('the Stop hook: open forms whose chat talked this turn are marked, once per turn', { timeout: 60000 }, async t => {
  const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const session = 'session-talk'
  const env = { env: { CLAUDE_CODE_SESSION_ID: session } }
  const file = proj.run(['new', 'mine'], env).stdout.trim()
  fs.writeFileSync(file, `# Mine\n\n${FORM('logger')}\n${FORM('cache')}`)
  proj.run(['claude', 'hook', 'session'], { input: JSON.stringify({ session_id: session }) })
  const stop = (active: boolean) =>
    proj.run(['claude', 'hook', 'stop'], { input: JSON.stringify({ session_id: session, stop_hook_active: active }) })
  const MARK = /still open: logger \(its chat talked: --settles if it decided it\)/
  // nothing talked: no mark
  assert.doesNotMatch(stop(false).stdout, /its chat talked/)
  stop(true)
  // the agent talks in logger's chat; the reader in the page's
  const said = proj.run(['append', '--page', 'mine', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--text-file', '-'], {
    ...env,
    input: 'Pino, then?\n',
  })
  assert.equal(said.status, 0, said.stderr)
  readerSays(proj.dir, 'mine', 'page', 'c1')
  const first = JSON.parse(stop(false).stdout).hookSpecificOutput.additionalContext
  assert.match(first, MARK)
  assert.doesNotMatch(first, /cache \(its chat/)
  // the continued turn ends, with it shown; the next turn starts with nothing talked
  assert.match(JSON.parse(stop(true).stdout).systemMessage, MARK)
  assert.doesNotMatch(stop(false).stdout, /its chat talked/)
})

test('the Stop hook: a form whose chat talked is no reason by itself to go on', { timeout: 60000 }, async t => {
  const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const session = 'session-quiet'
  const env = { env: { CLAUDE_CODE_SESSION_ID: session } }
  const file = proj.run(['new', 'mine'], env).stdout.trim()
  fs.writeFileSync(file, `# Mine\n\n${FORM('logger')}`)
  proj.run(['claude', 'hook', 'session'], { input: JSON.stringify({ session_id: session }) })
  const stop = (active: boolean) =>
    proj.run(['claude', 'hook', 'stop'], { input: JSON.stringify({ session_id: session, stop_hook_active: active }) })
  // the agent talks in logger's chat this turn
  const said = proj.run(['append', '--page', 'mine', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--text-file', '-'], {
    ...env,
    input: 'Pino, then?\n',
  })
  assert.equal(said.status, 0, said.stderr)
  // nobody listens for logger: the turn goes on for that, and the reminder marks it
  assert.match(
    JSON.parse(stop(false).stdout).hookSpecificOutput.additionalContext,
    /nobody listens for logger; still open: logger \(its chat talked: --settles if it decided it\)/,
  )
  // a wait listens for it: nothing else is left, and the turn ends, though its chat talked. The
  // session's own wait: one without it would be handed the session's message and stop at once
  const wait = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: session }, 'listen', '--wait', '--page', 'mine')
  t.after(() => wait.kill())
  await until('the turn ends', async () => !stop(false).stdout.trim() || null)
})

test('the Stop hook: several pages nobody listens on get one wait for all of them', { timeout: 60000 }, async t => {
  const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const session = 'session-5678'
  for (const name of ['one', 'two']) {
    const file = proj.run(['new', name], { env: { CLAUDE_CODE_SESSION_ID: session } }).stdout.trim()
    fs.writeFileSync(file, `# ${name}\n\n${FORM('ask')}`)
  }
  const stop = proj.run(['claude', 'hook', 'stop'], {
    input: JSON.stringify({ session_id: session, stop_hook_active: false }),
  })
  const reason: string = JSON.parse(stop.stdout).hookSpecificOutput.additionalContext
  const one = reason.match(/run one listen for these pages in the background: `workpad listen --wait ((?:--page \S+ ?)+)`/)
  assert.ok(one, reason)
  assert.deepEqual(
    one[1]
      .trim()
      .split(' --page ')
      .map((p: string) => p.replace('--page ', '').split('/').pop())
      .sort(),
    ['one.md', 'two.md'],
  )
  assert.doesNotMatch(reason, /run `workpad listen --wait --page \S*\.md` in the background/, 'not a listen each')
})

test('claude install and uninstall: the channel and its two hooks; nothing else', { timeout: 60000 }, async t => {
  const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const settingsFile = path.join(proj.dir, '.claude', 'settings.json')
  const mcpFile = path.join(proj.dir, '.mcp.json')
  const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'))
  /** Our hooks' modes, per event. */
  const ourHooks = () =>
    Object.fromEntries(
      Object.entries(read(settingsFile).hooks ?? {}).map(([event, groups]) => [
        event,
        (groups as { hooks: { command: string }[] }[])
          .flatMap(g => g.hooks.map(h => h.command))
          .filter(c => c.includes('claude hook'))
          .map(c => c.split(' ').at(-1)),
      ]),
    )

  proj.run(['claude', 'install'])
  assert.deepEqual(ourHooks(), { SessionStart: ['session'], Stop: ['stop'] })
  assert.deepEqual(read(mcpFile).mcpServers.workpad.args.slice(-2), ['claude', 'channel'])
  assert.match(proj.run(['claude', 'install']).stdout, /channel already installed.*\nhooks already installed/)
  assert.match(proj.run(['claude', 'uninstall']).stdout, /channel removed from .*\nhooks removed from .*: SessionStart, Stop/)
  assert.equal(fs.existsSync(mcpFile), false)
  assert.equal(fs.existsSync(settingsFile), false, 'nothing else was in it')

  // with a hook, a setting and a server of the project's own, and one of ours on an event install
  // doesn't use any more: ours go, the rest stay
  const own = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] } }
  const servers = { mcpServers: { other: { command: 'other-server' } } }
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true })
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({
      ...own,
      hooks: { ...own.hooks, UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'workpad claude hook prompt' }] }] },
    }),
  )
  fs.writeFileSync(mcpFile, JSON.stringify(servers))
  proj.run(['claude', 'install'])
  assert.deepEqual(ourHooks(), { Stop: ['stop'], SessionStart: ['session'] })
  assert.equal(read(settingsFile).hooks.Stop[0].hooks[0].command, 'echo done')
  proj.run(['claude', 'uninstall'])
  assert.deepEqual(read(settingsFile), own)
  assert.deepEqual(read(mcpFile), servers)
  assert.match(proj.run(['claude', 'uninstall']).stdout, /no workpad channel in .*\nno workpad hooks in/)
})

test('hook session: records the session for the channel and says nothing', { timeout: 60000 }, async t => {
  const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const file = proj.run(['new', 'mine'], { env: { CLAUDE_CODE_SESSION_ID: 's1' } }).stdout.trim()
  fs.writeFileSync(file, '# P\n\n:::form{name=q}\n:radio[Pears]{name=fruit}\n:::\n')
  const r = proj.run(['claude', 'hook', 'session'], { input: JSON.stringify({ session_id: 's1' }) })
  assert.equal(r.status, 0)
  assert.equal(r.stdout + r.stderr, '')
  const dir = path.join(proj.dir, '.workpad', 'claude', 'sessions')
  assert.deepEqual(
    fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')),
    ['s1'],
  )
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

test('the Stop hook: an answer the channel sent that the conversation does not hold yet holds no turn up', { timeout: 60000 }, async t => {
  const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const session = 'session-flight'
  const file = proj.run(['new', 'mine'], { env: { CLAUDE_CODE_SESSION_ID: session } }).stdout.trim()
  fs.writeFileSync(file, '# Mine\n\n::chat{name=talk}\n')
  // a listen keeps the page heard, so only the reader's message is left
  const listen = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: '', WORKPAD_AGENT: 'other' }, 'listen', '--page', 'mine')
  t.after(() => listen.kill())
  const log = path.join(proj.dir, '.workpad', 'events.ndjson')
  const transcript = path.join(proj.dir, 'transcript.jsonl')
  fs.writeFileSync(transcript, '{"type":"user","message":"hi"}\n')
  const now = () => new Date().toISOString()
  // the reader writes; the session's channel sent it, and Claude Code holds it till the turn ends
  fs.appendFileSync(log, JSON.stringify({ id: 'm1', ts: now(), page: 'mine', type: 'chat:message', action: null, data: { chat: 'talk', text: '?' } }) + '\n')
  fs.appendFileSync(log, JSON.stringify({ id: 'r1', ts: now(), page: 'mine', type: 'workpad:received', action: null, data: { event: 'm1' }, from: 'cli', by: session }) + '\n')
  const stop = () =>
    proj.run(['claude', 'hook', 'stop'], {
      input: JSON.stringify({ session_id: session, stop_hook_active: false, transcript_path: transcript }),
    }).stdout.trim()
  await until('on its way: nothing to say', async () => (stop() === '' ? true : null))
  // it reached the conversation, and the turn ends without a reply: the turn goes on
  fs.appendFileSync(transcript, '{"type":"user","message":"<channel source=\\"workpad\\" id=\\"m1\\">mine: chat talk: ?</channel>"}\n')
  const held = JSON.parse(stop())
  assert.match(held.hookSpecificOutput.additionalContext, /reply in the chat talk/)
})
