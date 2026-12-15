// The Claude Code channel (`workpad claude channel`): which answers and messages it listens for and pushes into the session.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { START, project, until } from './project.ts'
import { CONFIG, pageOf, answer, channel, listeners, pushed, pingpong, say } from './channel.ts'

test('a listen beside the channel on the same page: both hear the answer', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const file = pageOf(proj, 's1', 'mine')
  const listen = proj.spawn('listen', '--wait', '--page', file, '--agent', 'other')
  await until('the listen listens', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null), START)
  const ch = await channel(proj, 's1')
  await pingpong(proj, ch, 's1')
  await until('the channel listens too', async () => ((await listeners(proj, 'mine')).length === 2 ? true : null))
  answer(proj.dir, 'mine', 'a1')
  const out = await until('the listen got it', () => listen.output() || null)
  assert.equal(JSON.parse(out).id, 'a1')
  await until('the channel pushed it', () => (pushed(ch).some(m => m.meta.id === 'a1') ? true : null))
})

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
    // one hand-out reads the page in the log's order: its own two, before theirs, would have come first
    await until("the other agent's message pushed", () => pushed(ch).find(m => m.meta.id === theirs.id))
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
  'a server restart, or the channel started again, pushes no handled answer again, nor another agent’s message it had',
  { timeout: 90000 },
  async t => {
    const proj = await project({ config: CONFIG, ownServer: true }) // it ends the server's process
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
    15000)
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
    // a1 and theirs are before a2 in the log: a hand-out that brought them again would have, before a2
    await until('a new answer pushed', () => pushed(ch).find(m => m.meta.id === 'a2'))
    const count = (id: string, of = ch) => pushed(of).filter(m => m.meta.id === id).length
    assert.equal(count('a1'), 1, 'the handled answer once')
    assert.equal(count(theirs.id), 1, "the other agent's message once")

    // the session starts again (a new channel process): neither comes again. The channel marks a2
    // received just after it writes it out: killed in between, a2 would come as new
    await until('a2 marked received', () =>
      proj.events().some(e => e.type === 'workpad:received' && e.data.event === 'a2' && e.by === 's1') || null,
    )
    ch.child.kill()
    const again = await channel(proj, 's1')
    await pingpong(proj, again, 's1')
    await until('the new channel listens', async () => ((await listeners(proj, 'mine')).length === 1 ? true : null), 10000)
    // the reader's answer it was given and didn't handle does come again, saying so
    const a2 = await until('the unhandled answer again', () => pushed(again).find(m => m.meta.id === 'a2'))
    assert.match(a2.content, /received before, not handled yet/)
    // the new channel's catch-up goes in the log's order: a1 and theirs would have come before a2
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
    await until('initialized', () => sent().find(m => m.id === 1) ?? null, START)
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
