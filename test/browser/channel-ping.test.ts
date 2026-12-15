// The Claude Code channel (`workpad claude channel`): its ping and pong, and the session it follows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { project, still, until } from './project.ts'
import { CONFIG, ROUND, pageOf, answer, channel, listeners, pushed, pingpong, say } from './channel.ts'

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

    // its first round holds its line at the server, then stops short of listening, unconfirmed; one
    // more round after that one
    await until('its line held', async () =>
      ((await (await fetch(proj.url('api/wp/channels'))).json()) as { session: string }[]).some(c => c.session === 's1') || null,
    )
    await still(ROUND)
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
    // one hand-out reads the page in the log's order: before and now, written before theirs, would have come first
    await until("the other agent's message pushed", () => pushed(ch).find(m => m.meta.id === theirs.id), 10000)
    const ids = pushed(ch).map(m => m.meta.id)
    assert.ok(!ids.includes(now.id), 'what it writes as the new session')
    assert.ok(!ids.includes(before.id), 'what it wrote as the session before')
  },
)
