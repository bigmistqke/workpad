// The Claude Code channel (`workpad claude channel`): an MCP server a session starts. It
// listens on nothing until the agent pinged it (`workpad agent ping`) and confirmed the pong it pushed;
// then it listens on the session's own pages as a watch does, and pushes their answers into the
// session, as received.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { project, still, until, type Project } from './project.ts'

// `solo`: a role that hears only the agent's own pages, for what following page by page does
const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()], roles: { solo: { hears: 'own' } } }\n`
const SOLO = { WORKPAD_ROLE: 'solo' }
const FORM = '# P\n\n:::form{name=q}\n:radio[Pears]{name=fruit} :radio[Apples]{name=fruit}\n:::\n'
/** Longer than a push of the channel takes: what must not be pushed would have been by then. */
const PUSH = 1500
/** How often the channel looks again at what it follows (plugins/claude/channel.ts). */
const ROUND = 5000

/** A page made by `session`, so it is that session's. */
function pageOf(proj: Project, session: string, name: string) {
  const file = proj.run(['new', name], { env: { CLAUDE_CODE_SESSION_ID: session } }).stdout.trim()
  fs.writeFileSync(file, FORM)
  return file
}

function answer(dir: string, page: string, id: string) {
  fs.appendFileSync(
    path.join(dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id, ts: new Date().toISOString(), page, type: 'q', action: 'Send', data: { fruit: 'Pears' } }) +
      '\n',
  )
}

/** Start the channel for `session`, past the handshake; what it sends, line by line. */
async function channel(proj: Project, session: string) {
  const child = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: session }, 'claude', 'channel')
  const sent = () =>
    child
      .output()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
  const call = (msg: object) => child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
  const init = await until('initialized', () => sent().find(m => m.id === 1) ?? null)
  assert.deepEqual(init.result.capabilities.experimental, { 'claude/channel': {} })
  call({ method: 'notifications/initialized' })
  return { sent, call, child }
}

const listeners = async (proj: Project, page: string) =>
  (await (await fetch(proj.url(`api/wp/listeners?page=${page}`))).json()) as { command: string }[]

/** What the channel pushed into the session, its content and meta each. */
const pushed = (ch: Awaited<ReturnType<typeof channel>>) =>
  ch
    .sent()
    .filter(m => m.method === 'notifications/claude/channel')
    .map(m => m.params as { content: string; meta: Record<string, string> })

/** The agent pings its channel, gets the pong, and confirms it; `extra`: its role. */
async function pingpong(proj: Project, ch: Awaited<ReturnType<typeof channel>>, session: string, extra: Record<string, string> = {}) {
  const env = { CLAUDE_CODE_SESSION_ID: session, ...extra }
  const ping = await until('the channel answers a ping', () => {
    const r = proj.run(['agent', 'ping'], { env })
    return r.status === 0 ? r : null
  }, 10000)
  assert.match(ping.stdout, /^pinged this session’s channel/)
  const p = await until('the pong pushed', () => pushed(ch).find(m => m.meta.type === 'pong'))
  const code = p.content.match(/`workpad agent ping (\w+)`/)![1]!
  assert.match(proj.run(['agent', 'ping', code], { env }).stdout, /^confirmed/)
  assert.match(proj.run(['agent', 'ping'], { env }).stdout, /^answers on your pages come to you already/)
}

test(
  "the channel: listens on nothing until pinged and confirmed, then on every page (no role), pushing their answers as received",
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    pageOf(proj, 's1', 'mine')
    pageOf(proj, 's2', 'theirs')
    const ch = await channel(proj, 's1')
    const nobody = proj.run(['agent', 'ping'], { env: { CLAUDE_CODE_SESSION_ID: 's2' } })
    assert.equal(nobody.status, 1, 'a session without a channel')
    assert.match(nobody.stdout, /nothing brings answers to this session/)
    assert.equal(proj.run(['agent', 'ping', 'nope']).status, 1, 'a code no ping has')

    await still(PUSH)
    assert.equal((await listeners(proj, 'mine')).length, 0, 'unconfirmed, it listens on nothing')
    await pingpong(proj, ch, 's1')
    await until('it listens on its page', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null))
    await until("and on another session's page: it has no role", async () =>
      (await listeners(proj, 'theirs')).length === 1 ? true : null,
    )

    answer(proj.dir, 'theirs', 'b1')
    answer(proj.dir, 'mine', 'a1')
    const note = await until('the answer pushed', () => pushed(ch).find(m => m.meta.id === 'a1'))
    assert.equal(note.content, 'mine: form q: "Pears" (id a1; `workpad thread a1` shows it with its question)')
    assert.deepEqual(note.meta, { page: 'mine', id: 'a1', type: 'q' })
    await until("another session's answer too", () => pushed(ch).find(m => m.meta.id === 'b1'))
    await until('received as it is sent', () =>
      proj.events().some(e => e.type === 'workpad:received' && e.data.event === 'a1'),
    )
  },
)

test(
  'the channel follows the session a hook names, not the provisional one it started with (a resume)',
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    pageOf(proj, 'resumed', 'mine')
    const ch = await channel(proj, 'provisional')
    proj.run(['claude', 'hook', 'session'], {
      input: JSON.stringify({ session_id: 'resumed' }),
      env: { CLAUDE_CODE_SESSION_ID: 'provisional' },
    })
    await pingpong(proj, ch, 'resumed')
    await until('it listens on the resumed session’s page', async () =>
      (await listeners(proj, 'mine')).length === 1 ? true : null,
    )
    const log = fs.readFileSync(path.join(proj.dir, '.workpad', 'claude', 'channel.log'), 'utf8')
    assert.match(log, /following another session than at start.*"now":"resumed"/)
  },
)

test('a listen beside the channel on the same page: both hear the answer', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const file = pageOf(proj, 's1', 'mine')
  const listen = proj.spawn('listen', '--wait', '--page', file, '--agent', 'other')
  await until('the listen listens', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null))
  const ch = await channel(proj, 's1')
  await pingpong(proj, ch, 's1')
  await until('the channel listens too', async () => ((await listeners(proj, 'mine')).length === 2 ? true : null))
  answer(proj.dir, 'mine', 'a1')
  const out = await until('the listen got it', () => listen.output() || null)
  assert.equal(JSON.parse(out).id, 'a1')
  await until('the channel pushed it', () => (pushed(ch).some(m => m.meta.id === 'a1') ? true : null))
})

test('listen --channel: refused without a confirmed channel; with one, every page is the session’s, also later ones, whatever its role', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  pageOf(proj, 's2', 'theirs')
  const env = { CLAUDE_CODE_SESSION_ID: 's1', ...SOLO }
  const ch = await channel(proj, 's1')

  // unconfirmed: nothing taken on, and it says what to do
  const early = proj.run(['listen', '--channel'], { env })
  assert.equal(early.status, 1)
  assert.match(early.stderr, /no confirmed channel .*workpad agent ping/)
  assert.ok(!proj.events().some(e => e.type === 'workpad:subscribe' && e.by === 's1'), 'nothing taken on')

  await pingpong(proj, ch, 's1', SOLO)
  // the ping says what the channel covers: none of the pages yet, and which wait elsewhere
  const before = proj.run(['agent', 'ping'], { env }).stdout
  assert.match(before, /You hear what your role solo hears: own: 0 pages now\./)
  assert.match(before, /Not yours, with questions waiting: theirs\. `workpad listen --channel --page <page>`/)
  // the past on their page: another session's message, which a third one received; one no one
  // received; and the reader's answer, still waiting
  proj.run(['append', '--page', 'theirs', '--type', 'chat:message', '--data', '{"chat":"page","text":"old"}'], {
    env: { CLAUDE_CODE_SESSION_ID: 's2' },
  })
  proj.run(['listen', '--wait', '--page', 'theirs', '--timeout', '3'], { env: { CLAUDE_CODE_SESSION_ID: 's3' } })
  proj.run(['append', '--page', 'theirs', '--type', 'chat:message', '--data', '{"chat":"page","text":"unread"}'], {
    env: { CLAUDE_CODE_SESSION_ID: 's2' },
  })
  const old = proj.events().find(e => e.type === 'chat:message' && e.data.text === 'old')!
  const unread = proj.events().find(e => e.type === 'chat:message' && e.data.text === 'unread')!
  answer(proj.dir, 'theirs', 'b0')
  const handed = proj.run(['listen', '--channel'], { env })
  assert.equal(handed.status, 0, handed.stderr)
  assert.match(handed.stdout, /every page, also those made later/)
  assert.match(handed.stdout, /2 earlier messages from other agents not brought \(on theirs\): `workpad thread <id>` or `workpad events --page <page>` reads them/)
  // the reader's answer comes; other agents' messages from before don't, received by someone or not
  await until('the waiting answer pushed', () => pushed(ch).find(m => m.meta.id === 'b0'))
  await still(PUSH)
  assert.ok(!pushed(ch).some(m => m.meta.id === old.id), 'the old message is not brought')
  assert.ok(!pushed(ch).some(m => m.meta.id === unread.id), 'nor the one no one received')
  const after = proj.run(['agent', 'ping'], { env }).stdout
  assert.match(after, /: 1 page now: theirs\./)
  assert.doesNotMatch(after, /Not yours/)

  // another session's page, and one made after it: the channel brings their answers
  await until('it listens on their page', async () => ((await listeners(proj, 'theirs')).length >= 1 ? true : null))
  answer(proj.dir, 'theirs', 'b1')
  await until('an answer on their page pushed', () => pushed(ch).find(m => m.meta.id === 'b1'))
  pageOf(proj, 's2', 'later')
  answer(proj.dir, 'later', 'c1')
  await until('an answer on a page made later pushed', () => pushed(ch).find(m => m.meta.id === 'c1'))

  // with --wait it is refused, and so is the --follow that listen no longer takes
  assert.equal(proj.run(['listen', '--channel', '--wait'], { env }).status, 1)
})

test('listen --unfollowed --channel: the channel brings the answers on pages no one follows, while no one does', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  pageOf(proj, 's1', 'mine')
  // a page whose session is gone: it subscribed, and listens nowhere
  pageOf(proj, 's2', 'theirs')
  const env = { CLAUDE_CODE_SESSION_ID: 's1' }
  const ch = await channel(proj, 's1')
  const early = proj.run(['listen', '--unfollowed', '--channel'], { env })
  assert.equal(early.status, 1, 'refused without a confirmed channel')
  assert.match(early.stderr, /no confirmed channel/)

  // a role that hears its own pages: theirs is no one's
  await pingpong(proj, ch, 's1', SOLO)
  answer(proj.dir, 'theirs', 'b0')
  const taken = proj.run(['listen', '--unfollowed', '--channel'], { env })
  assert.equal(taken.status, 0, taken.stderr)
  assert.match(taken.stdout, /the channel brings the answers on the pages no one follows/)
  const note = await until('the waiting answer pushed', () => pushed(ch).find(m => m.meta.id === 'b0'))
  assert.equal(
    note.content,
    'theirs: form q: "Pears" (id b0; `workpad thread b0` shows it with its question), on a page no one follows',
  )
  await until('received by the session', () =>
    proj.events().some(e => e.type === 'workpad:received' && e.data.event === 'b0' && e.by === 's1'),
  )
  // its own page is followed by its channel already: it isn't taken a second time
  answer(proj.dir, 'mine', 'a1')
  await until('its own answer pushed', () => pushed(ch).find(m => m.meta.id === 'a1'))
  await still(PUSH)
  assert.equal(pushed(ch).filter(m => m.meta.id === 'a1').length, 1, 'once')
  // the page doesn't become the session's: no subscriber added
  const status = (await (await fetch(proj.url('api/wp/status?page=theirs'))).json()) as { subscribers: string[] }[]
  assert.deepEqual(status[0]!.subscribers, ['s2'])

  // its session comes back and listens: the page drops out, and the answer is its alone
  assert.equal(proj.run(['handled', 'b0'], { env }).status, 0)
  const back = proj.spawn('listen', '--wait', '--page', 'theirs', '--agent', 's2')
  await until('only s2 listens on theirs', async () => {
    const l = (await listeners(proj, 'theirs')) as unknown as { agent: string }[]
    return l.length === 1 && l[0]!.agent === 's2' ? true : null
  })
  answer(proj.dir, 'theirs', 'b1')
  await until('s2 got it', () => back.output() || null)
  await still(PUSH)
  assert.ok(!pushed(ch).some(m => m.meta.id === 'b1'), 'not brought to the channel')
  // it goes again: the page joins again
  await until('the channel takes theirs again', async () =>
    ((await listeners(proj, 'theirs')) as unknown as { agent: string }[]).some(l => l.agent === 's1') ? true : null,
  )
  answer(proj.dir, 'theirs', 'b2')
  await until('brought again', () => pushed(ch).find(m => m.meta.id === 'b2'))
})

test('ping --wait: ends when the pong is confirmed, or its timeout after the turn ended without one', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  pageOf(proj, 's1', 'mine')
  const ch = await channel(proj, 's1')
  const exited = (child: ReturnType<Project['spawn']>) =>
    new Promise<number | null>(r => (child.exitCode !== null ? r(child.exitCode) : child.on('exit', code => r(code))))
  const hook = (mode: string, input: object) =>
    proj.run(['claude', 'hook', mode], { input: JSON.stringify({ session_id: 's1', ...input }) })

  // a session whose turn ends nothing records: it gives up its timeout after the ping, and says to listen
  await until('the channel answers a ping', () => {
    const r = proj.run(['agent', 'ping'], { env: { CLAUDE_CODE_SESSION_ID: 's1' } })
    return r.status === 0 ? r : null
  }, 10000)
  const unrecorded = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: 's1' }, 'agent', 'ping', '--wait', '--timeout', '2')
  assert.equal(await exited(unrecorded), 1)
  assert.match(unrecorded.output(), /no pong came within 2 s: nothing brings answers here\. Listen/)

  // the session started under the hooks: its turn ends are recorded. While its turn runs, the
  // timeout doesn't count: the pong can't come before the turn ends
  hook('session', {})
  const late = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: 's1' }, 'agent', 'ping', '--wait', '--timeout', '2')
  t.after(() => late.kill())
  await still(4000) // well past its 2 s timeout
  assert.equal(late.exitCode, null, 'it waits while the turn runs')
  // a turn the Stop hook sends on with a reminder (an answer nobody received) hasn't ended
  answer(proj.dir, 'mine', 'a1')
  assert.match(hook('stop', {}).stdout, /additionalContext/)
  await still(3000) // past its 2 s timeout again
  assert.equal(late.exitCode, null, 'a turn sent on is still running')
  // the turn ends: no pong came in the 2 s after it, so it gives up
  const ended = Date.now()
  hook('stop', { stop_hook_active: true })
  assert.equal(await exited(late), 1)
  assert.ok(Date.now() - ended >= 1900, 'it counted from the turn end')
  assert.match(late.output(), /no pong came within 2 s after your turn ended: nothing brings answers here\. Listen/)

  // the agent confirms the pong it pushed: the wait ends at once, confirmed
  const waiting = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: 's1' }, 'agent', 'ping', '--wait')
  const before = pushed(ch).filter(m => m.meta.type === 'pong').length
  const p = await until('a new pong pushed', () => pushed(ch).filter(m => m.meta.type === 'pong')[before])
  const code = p.content.match(/`workpad agent ping (\w+)`/)![1]!
  assert.equal(proj.run(['agent', 'ping', code], { env: { CLAUDE_CODE_SESSION_ID: 's1' } }).status, 0)
  assert.equal(await exited(waiting), 0)
  assert.match(waiting.output(), /confirmed: answers on your pages come to you now/)
})

test('the SessionStart hook pings the channel; a Stop hook confirms the pong once the conversation holds it', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const env = { CLAUDE_CODE_SESSION_ID: 'auto', CLAUDE_PROJECT_DIR: proj.dir }
  pageOf(proj, 'auto', 'mine')
  const transcript = path.join(proj.dir, 'transcript.jsonl')
  fs.writeFileSync(transcript, '{"type":"user","message":"hi"}\n')
  const hook = (mode: string, input: object = {}) =>
    proj.run(['claude', 'hook', mode], { env, input: JSON.stringify({ session_id: 'auto', transcript_path: transcript, ...input }) })
  const confirmed = async () =>
    ((await (await fetch(proj.url('api/wp/channels'))).json()) as { session: string; confirmed: boolean }[]).some(
      c => c.session === 'auto' && c.confirmed,
    )

  // without the channel set up for the project, the session start pings nothing
  const early = await channel(proj, 'auto')
  t.after(() => early.child.kill())
  assert.equal(hook('session').stdout, '')
  await still(PUSH)
  assert.equal(pushed(early).filter(m => m.meta.type === 'pong').length, 0)
  early.child.kill()

  // set up: the session starts before its channel comes, and the channel is pinged once it does
  fs.writeFileSync(path.join(proj.dir, '.mcp.json'), JSON.stringify({ mcpServers: { workpad: { command: 'workpad', args: ['claude', 'channel'] } } }))
  const started = hook('session')
  assert.equal(started.stdout + started.stderr, '', 'it says nothing')
  const ch = await channel(proj, 'auto')
  t.after(() => ch.child.kill())
  const pong = await until('the pong pushed', () => pushed(ch).find(m => m.meta.type === 'pong'), 10000)
  const code = pong.content.match(/`workpad agent ping (\w+)`/)![1]!

  // a turn ends before the pong is in the conversation: nothing is confirmed, and nobody listens yet
  const before = JSON.parse(hook('stop').stdout)
  assert.equal(before.systemMessage, undefined)
  assert.match(before.hookSpecificOutput.additionalContext, /nobody listens for q/)
  assert.equal(await confirmed(), false)

  // the pong read into another session's conversation (it read this one's output, say): not that
  // session's to confirm
  const elsewhere = path.join(proj.dir, 'elsewhere.jsonl')
  fs.writeFileSync(elsewhere, JSON.stringify({ type: 'user', message: { content: pong.content } }) + '\n')
  const intruder = proj.run(['claude', 'hook', 'stop'], {
    env: { ...env, WORKPAD_AGENT: 'intruder' },
    input: JSON.stringify({ session_id: 'auto', transcript_path: elsewhere }),
  })
  assert.equal(intruder.status, 0, intruder.stderr)
  assert.equal(intruder.stdout, '')
  assert.equal(await confirmed(), false)

  // the pong reached the conversation: the next turn end confirms it, says so, and the channel listens
  fs.appendFileSync(transcript, JSON.stringify({ type: 'user', message: { content: `<channel source="workpad" type="pong">${pong.content}</channel>` } }) + '\n')
  const after = JSON.parse(hook('stop').stdout)
  assert.match(after.systemMessage, new RegExp(`^workpad: confirmed this session's channel by its pong in the conversation \\(${code}\\)`))
  assert.equal(after.systemMessage.split('\n').length, 1)
  assert.equal(after.hookSpecificOutput, undefined, 'its pages are heard now: nothing left to say')
  assert.equal(await confirmed(), true)
  // the agent confirming it by hand too is told it is already
  assert.match(proj.run(['agent', 'ping', code], { env }).stdout, /^confirmed already/)
  // the next turn end confirms nothing again
  assert.equal(hook('stop').stdout, '')
})

test(
  'the Stop hook: the pages a confirmed channel and a listen listen on are heard, also while the server is too busy to answer at once',
  { timeout: 90000 },
  async t => {
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    const env = { CLAUDE_CODE_SESSION_ID: 's1' }
    const START = (name: string) => `:::form[Start ${name}?]{name=start-${name} chat=false}\n:button[Start it]\n:::\n`
    const file = proj.run(['new', 'follow-ups'], { env }).stdout.trim()
    fs.writeFileSync(file, `# Follow-ups\n\n${START('live')}\n${START('release')}`)
    const nested = proj.run(['new', 'design/syntax'], { env }).stdout.trim()
    fs.writeFileSync(nested, `# Syntax\n\n${START('modes')}`)
    const ch = await channel(proj, 's1')
    await pingpong(proj, ch, 's1')
    await until('the channel listens', async () => ((await listeners(proj, 'follow-ups')).length === 1 ? true : null))
    const listen = proj.spawnWith(env, 'listen', '--wait', '--page', file)
    t.after(() => listen.kill())
    await until('the listen listens too', async () => ((await listeners(proj, 'follow-ups')).length === 2 ? true : null))
    const [status] = await (await fetch(proj.url('api/wp/status?page=follow-ups'))).json()
    assert.deepEqual(status.open, ['start-live', 'start-release'], 'asked, and open')
    assert.deepEqual(status.unheard, [])
    const input = JSON.stringify({ session_id: 's1', stop_hook_active: false })
    const stop = proj.run(['claude', 'hook', 'stop'], { input })
    assert.equal(stop.status, 0, stop.stderr)
    assert.equal(stop.stdout, '', 'nothing left: both listen')

    // the server busy past the health check's wait (a slow status, say): the hook waits for it, and
    // doesn't take it for gone and its listeners with it
    const { pid } = JSON.parse(fs.readFileSync(path.join(proj.dir, '.workpad', 'server.json'), 'utf8'))
    const resume = () => {
      try {
        process.kill(pid, 'SIGCONT')
      } catch {
        /* gone already */
      }
    }
    t.after(resume)
    process.kill(pid, 'SIGSTOP')
    const hook = proj.spawn('claude', 'hook', 'stop')
    let stderr = ''
    hook.stderr!.on('data', d => {
      stderr += d
    })
    hook.stdin!.end(input)
    // longer than a health check waits for an answer
    await new Promise(r => setTimeout(r, 10000))
    resume()
    const code = await new Promise(r => (hook.exitCode !== null ? r(hook.exitCode) : hook.on('exit', r)))
    assert.equal(code, 0, stderr)
    assert.equal(stderr, '')
    assert.doesNotMatch(hook.output(), /nobody listens/)
    assert.equal(hook.output(), '', 'nothing left: both listen')
  },
)

/** An agent's chat message on `page`, appended with `env` (its session, its WORKPAD_AGENT). */
function say(proj: Project, page: string, text: string, env: Record<string, string>) {
  const r = proj.run(['append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat: 'page', text })], {
    env,
  })
  assert.equal(r.status, 0, r.stderr)
  return proj.logged(r.stdout) as { id: string; by?: string; session?: string }
}

test(
  "an agent's own messages never come back to its channel, also those written under its WORKPAD_AGENT; another agent's do, once",
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    pageOf(proj, 's1', 'mine')
    const ch = await channel(proj, 's1')
    await pingpong(proj, ch, 's1')
    await until('it listens on its page', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null))
    const own = say(proj, 'mine', 'On it', { CLAUDE_CODE_SESSION_ID: 's1' })
    const named = say(proj, 'mine', 'Doing it', { CLAUDE_CODE_SESSION_ID: 's1', WORKPAD_AGENT: 'coord' })
    assert.equal(named.by, 'coord')
    assert.equal(named.session, 's1', 'the session it ran in, beside the name')
    const theirs = say(proj, 'mine', 'Done', { CLAUDE_CODE_SESSION_ID: 's2' })
    await until("the other agent's message pushed", () => pushed(ch).find(m => m.meta.id === theirs.id))
    await still(PUSH)
    const ids = pushed(ch).map(m => m.meta.id)
    assert.ok(!ids.includes(own.id), 'its own, by its session')
    assert.ok(!ids.includes(named.id), 'its own, by its WORKPAD_AGENT')
    assert.equal(ids.filter(id => id === theirs.id).length, 1, 'once')
  },
)

test(
  "listen --wait never hands an agent its own messages, by its session or its WORKPAD_AGENT; another agent's it does",
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    const file = pageOf(proj, 's1', 'mine')
    say(proj, 'mine', 'On it', { CLAUDE_CODE_SESSION_ID: 's1' })
    say(proj, 'mine', 'Doing it', { CLAUDE_CODE_SESSION_ID: 's1', WORKPAD_AGENT: 'coord' })
    const theirs = say(proj, 'mine', 'Done', { CLAUDE_CODE_SESSION_ID: 's2' })
    const envs: Record<string, string>[] = [{ CLAUDE_CODE_SESSION_ID: 's1', WORKPAD_AGENT: 'coord' }, { CLAUDE_CODE_SESSION_ID: 's1' }]
    for (const env of envs) {
      const r = proj.run(['listen', '--wait', '--page', file, '--timeout', '5'], { env })
      assert.equal(r.status, 0, r.stderr)
      const got = r.stdout
        .trim()
        .split('\n')
        .map(l => JSON.parse(l).id)
      assert.deepEqual(got, [theirs.id], JSON.stringify(env))
    }
  },
)

test(
  'a session that moves on (a clear) in a running channel: what it writes now is its own, and so is what it wrote before',
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    pageOf(proj, 's1', 'mine')
    const hook = (session: string) =>
      proj.run(['claude', 'hook', 'session'], {
        input: JSON.stringify({ session_id: session }),
        env: { CLAUDE_CODE_SESSION_ID: 's1' },
      })
    hook('s1')
    const ch = await channel(proj, 's1')
    await pingpong(proj, ch, 's1')
    await until('it listens on its page', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null))
    const before = say(proj, 'mine', 'On it', { CLAUDE_CODE_SESSION_ID: 's1' })
    // the conversation is cleared: a new session in the same claude process, which takes the page on
    hook('s1b')
    const env = { CLAUDE_CODE_SESSION_ID: 's1b' }
    await until(
      'the channel serves the new session',
      () => {
        const r = proj.run(['listen', '--channel', '--page', 'mine'], { env })
        return r.status === 0 ? r : null
      },
      15000,
    )
    await until(
      'it listens on the page as the new session alone',
      async () => {
        const l = (await listeners(proj, 'mine')) as unknown as { agent: string }[]
        return l.length === 1 && l[0]!.agent === 's1b' ? true : null
      },
      15000,
    )
    const now = say(proj, 'mine', 'Doing it', env)
    const theirs = say(proj, 'mine', 'Done', { CLAUDE_CODE_SESSION_ID: 's2' })
    await until("the other agent's message pushed", () => pushed(ch).find(m => m.meta.id === theirs.id), 10000)
    await still(PUSH)
    const ids = pushed(ch).map(m => m.meta.id)
    assert.ok(!ids.includes(now.id), 'what it writes as the new session')
    assert.ok(!ids.includes(before.id), 'what it wrote as the session before')
  },
)

test(
  'a server restart, or the channel started again, pushes no handled answer again, nor another agent’s message it had',
  { timeout: 90000 },
  async t => {
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    pageOf(proj, 's1', 'mine')
    const env = { CLAUDE_CODE_SESSION_ID: 's1' }
    const ch = await channel(proj, 's1')
    await pingpong(proj, ch, 's1')
    await until('it listens on its page', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null))
    const theirs = say(proj, 'mine', 'Done', { CLAUDE_CODE_SESSION_ID: 's2' })
    answer(proj.dir, 'mine', 'a1')
    await until('both pushed', () =>
      pushed(ch).some(m => m.meta.id === 'a1') && pushed(ch).some(m => m.meta.id === theirs.id) ? true : null,
    )
    // the agent replies in the answer's chat: that handles it
    proj.run(['append', '--page', 'mine', '--type', 'chat:message', '--data', '{"chat":"q","text":"Pears it is"}'], { env })
    const [status] = await (await fetch(proj.url('api/wp/status?page=mine'))).json()
    assert.deepEqual(status.forAgent.filter((i: { state?: string }) => i.state === 'unhandled'), [], 'the reply handled it')

    // the server restarts: the channel holds its line again, and pushes nothing again
    const serverFile = path.join(proj.dir, '.workpad', 'server.json')
    const { pid } = JSON.parse(fs.readFileSync(serverFile, 'utf8'))
    process.kill(pid)
    await until(
      'a new server, started by the channel',
      () => {
        try {
          return JSON.parse(fs.readFileSync(serverFile, 'utf8')).pid !== pid
        } catch {
          return false
        }
      },
      20000,
    )
    await until(
      'it listens again',
      async () => {
        try {
          return (await listeners(proj, 'mine')).length === 1 ? true : null
        } catch {
          return null
        }
      },
      20000,
    )
    answer(proj.dir, 'mine', 'a2')
    await until('a new answer pushed', () => pushed(ch).find(m => m.meta.id === 'a2'))
    await still(PUSH)
    const count = (id: string, of = ch) => pushed(of).filter(m => m.meta.id === id).length
    assert.equal(count('a1'), 1, 'the handled answer once')
    assert.equal(count(theirs.id), 1, "the other agent's message once")

    // the session starts again (a new channel process): neither comes again
    ch.child.kill()
    const again = await channel(proj, 's1')
    await pingpong(proj, again, 's1')
    await until('the new channel listens', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null), 10000)
    // the reader's answer it was given and didn't handle does come again, saying so
    const a2 = await until('the unhandled answer again', () => pushed(again).find(m => m.meta.id === 'a2'))
    assert.match(a2.content, /received before, not handled yet/)
    await still(PUSH)
    assert.equal(count('a1', again), 0, 'the handled answer')
    assert.equal(count(theirs.id, again), 0, "the other agent's message it had")
  },
)

test("the channel pushes the reader's settle and reopen from a form's chat, as received", { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  pageOf(proj, 's1', 'mine')
  const ch = await channel(proj, 's1')
  await pingpong(proj, ch, 's1')
  await until('it listens on its page', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null))
  const reader = (id: string, type: string) =>
    fs.appendFileSync(
      path.join(proj.dir, '.workpad', 'events.ndjson'),
      JSON.stringify({ id, ts: new Date().toISOString(), page: 'mine', type, action: null, data: { form: 'q' } }) + '\n',
    )
  reader('settle1', 'form:settle')
  const settled = await until('the settle pushed', () => pushed(ch).find(m => m.meta.id === 'settle1'))
  assert.equal(
    settled.content,
    'mine: settled form q from its chat (id settle1; `workpad thread settle1` shows it with its question)',
  )
  assert.deepEqual(settled.meta, { page: 'mine', id: 'settle1', type: 'form:settle' })
  reader('reopen1', 'form:reopen')
  const reopened = await until('the reopen pushed', () => pushed(ch).find(m => m.meta.id === 'reopen1'))
  assert.match(reopened.content, /^mine: reopened form q \(id reopen1;/)
  await until('both received', () =>
    ['settle1', 'reopen1'].every(id => proj.events().some(e => e.type === 'workpad:received' && e.data.event === id)) || null,
  )
  assert.doesNotMatch(proj.cli('status', '--page', 'mine'), /no agent received/)
})

test(
  'a channel that runs older plugin code than the server still pushes what the server hands out to an agent',
  { timeout: 60000 },
  async t => {
    // the channel lives as long as its session; the server restarted since on code whose plugin hands
    // out an event the channel's own copy doesn't know. Here: the config gives the plugin only to a
    // process without OLD_CODE, so the server has it and the channel doesn't
    const proj = await project({
      config:
        `import claude from '@bigmistqke/workpad/claude'\n` +
        `const notes = { name: 'notes', events: { 'notes:new': { handOut: true } } }\n` +
        `export default { plugins: [claude(), ...(process.env.OLD_CODE ? [] : [notes])] }\n`,
    })
    t.after(() => proj.close())
    pageOf(proj, 's1', 'mine')
    const child = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: 's1', OLD_CODE: '1' }, 'claude', 'channel')
    const sent = () =>
      child
        .output()
        .split('\n')
        .filter(Boolean)
        .map(l => JSON.parse(l))
    const call = (msg: object) => child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
    call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
    await until('initialized', () => sent().find(m => m.id === 1) ?? null)
    call({ method: 'notifications/initialized' })
    const ch = { sent, call, child }
    await pingpong(proj, ch, 's1')
    await until('it listens on its page', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null))
    fs.appendFileSync(
      path.join(proj.dir, '.workpad', 'events.ndjson'),
      JSON.stringify({ id: 'n1', ts: new Date().toISOString(), page: 'mine', type: 'notes:new', action: null, data: {} }) + '\n',
    )
    await until('the note pushed', () => pushed(ch).find(m => m.meta.id === 'n1'))
    await until('received', () => proj.events().some(e => e.type === 'workpad:received' && e.data.event === 'n1') || null)
    assert.doesNotMatch(proj.cli('status', '--page', 'mine'), /no agent received/)
  },
)

for (const via of ['show', 'check'])
  test(
    `a page written directly and answered before anyone follows it: ${via} follows it, and the channel of a role that hears its own brings the answer that waited, once`,
    { timeout: 60000 },
    async t => {
      const proj = await project({ config: CONFIG })
      t.after(() => proj.close())
      const env = { CLAUDE_CODE_SESSION_ID: 's1' }
      const ch = await channel(proj, 's1')
      await pingpong(proj, ch, 's1', SOLO)
      // written, not made with `workpad new`: nobody follows it, and the reader answers all the same
      proj.page('written', FORM)
      answer(proj.dir, 'written', 'w1')
      await still(PUSH)
      assert.ok(!pushed(ch).some(m => m.meta.id === 'w1'), 'not followed: not brought')

      const first = proj.run([via, 'written'], { env })
      assert.equal(first.status, 0, first.stderr)
      assert.equal(
        first.stderr,
        'you follow written now; your channel brings what the reader sends there, the 1 answer waiting there first\n',
      )
      const note = await until('the waiting answer pushed', () => pushed(ch).find(m => m.meta.id === 'w1'))
      assert.equal(note.content, 'written: form q: "Pears" (id w1; `workpad thread w1` shows it with its question)')

      // followed already: a second time adds nothing, and nothing comes twice, over the channel's next rounds
      assert.match(proj.run([via, 'written'], { env }).stderr, /^you follow written; your channel brings/)
      assert.equal(
        proj.events().filter(e => e.type === 'workpad:subscribe' && e.page === 'written' && e.by === 's1').length,
        1,
      )
      await still(ROUND + 1000)
      assert.equal(pushed(ch).filter(m => m.meta.id === 'w1').length, 1, 'once')
      assert.equal(
        proj.events().filter(e => e.type === 'workpad:received' && e.data.event === 'w1' && e.by === 's1').length,
        1,
      )
      // a new answer comes as it is sent
      answer(proj.dir, 'written', 'w2')
      await until('the next answer pushed', () => pushed(ch).find(m => m.meta.id === 'w2'))
    },
  )
