// The Claude Code channel moved to another board: `workpad -C <folder> agent ping` in a running
// session takes the session's channel to that folder's board, and `workpad agent ping` in its own
// folder brings it back; the hooks follow it there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { project, still, until, type Project } from './project.ts'
import { CONFIG, ROUND, answer, channel, listeners, pageOf, pushed } from './channel.ts'

const channelsOf = async (proj: Project) =>
  ((await (await fetch(proj.url('api/wp/channels'))).json()) as { session: string; confirmed: boolean }[]).filter(
    c => c.session === 's1',
  )

test(
  "`agent ping -C <other>` moves the session's channel to the other board, its Stop hook confirms it there, and `agent ping` at home brings it back",
  { timeout: 90000 },
  async t => {
    const home = await project({ config: CONFIG })
    t.after(() => home.close())
    const other = await project({ config: CONFIG })
    t.after(() => other.close())
    pageOf(home, 's1', 'here')
    pageOf(other, 's1', 'there')
    const env = { CLAUDE_CODE_SESSION_ID: 's1' }
    const pongs = (ch: Awaited<ReturnType<typeof channel>>) => pushed(ch).filter(m => m.meta.type === 'pong')

    // the session's channel, confirmed on its own board
    const ch = await channel(home, 's1')
    t.after(() => ch.child.kill())
    const first = await until(
      'the channel answers a ping',
      () => {
        const r = home.run(['agent', 'ping'], { env })
        return r.status === 0 ? r : null
      },
      10000,
    )
    assert.match(first.stdout, /^pinged this session’s channel/)
    const code1 = (await until('the pong', () => pongs(ch)[0])).content.match(/`workpad agent ping (\w+)`/)![1]!
    assert.match(home.run(['agent', 'ping', code1], { env }).stdout, /^confirmed/)
    await until('it listens on its page', async () => ((await listeners(home, 'here')).length === 1 ? true : null))

    // pinged from the other board: it moves there, and its pong says to confirm there
    const moved = home.run(['-C', other.dir, 'agent', 'ping'], { env })
    assert.equal(moved.status, 0, moved.stdout + moved.stderr)
    assert.match(moved.stdout, /^pinged this session’s channel/)
    const pong = await until('the pong from the other board', () => pongs(ch)[1], 20000)
    const code2 = pong.content.match(/`workpad -C (\S+) agent ping (\w+)`/)
    assert.ok(code2, pong.content)
    assert.equal(code2[1], fs.realpathSync(other.dir))
    // it let go of its own board at once
    await until('it no longer listens at home', async () =>
      (await listeners(home, 'here')).length === 0 ? true : null,
    )
    assert.deepEqual(await channelsOf(home), [], 'no line to the home board')

    // a turn ends in the session's folder with the pong in its conversation: the Stop hook confirms it
    // on the board the channel follows now
    const transcript = path.join(home.dir, 'transcript.jsonl')
    fs.writeFileSync(
      transcript,
      JSON.stringify({
        type: 'user',
        message: { content: `<channel source="workpad" type="pong">${pong.content}</channel>` },
      }) + '\n',
    )
    const stop = home.run(['claude', 'hook', 'stop'], {
      env,
      input: JSON.stringify({ session_id: 's1', transcript_path: transcript }),
    })
    assert.equal(stop.status, 0, stop.stderr)
    assert.ok(stop.stdout, `the Stop hook said nothing: ${stop.stderr}`)
    assert.match(
      JSON.parse(stop.stdout).systemMessage,
      new RegExp(`confirmed this session's channel by its pong in the conversation \\(${code2[2]}\\)`),
    )
    assert.deepEqual(
      (await channelsOf(other)).map(c => c.confirmed),
      [true],
    )
    await until('it listens on the other board’s page', async () =>
      (await listeners(other, 'there')).length === 1 ? true : null,
    )

    // the other board's answers come; the home board's don't
    answer(other.dir, 'there', 'b1')
    await until('the other board’s answer pushed', () => pushed(ch).find(m => m.meta.id === 'b1'))
    answer(home.dir, 'here', 'a1')
    await still(ROUND * 2)
    assert.equal(
      pushed(ch).find(m => m.meta.id === 'a1'),
      undefined,
      'nothing from the home board',
    )

    // `agent ping` at home brings it back, confirmed as any ping
    const back = await until(
      'pinged at home',
      () => {
        const r = home.run(['agent', 'ping'], { env })
        return r.status === 0 ? r : null
      },
      10000,
    )
    assert.match(back.stdout, /^pinged this session’s channel/)
    const pong3 = await until('the pong from home', () => pongs(ch)[2], 20000)
    const code3 = pong3.content.match(/Run `workpad agent ping (\w+)`/)![1]!
    assert.match(home.run(['agent', 'ping', code3], { env }).stdout, /^confirmed/)
    await until('it listens at home again', async () => ((await listeners(home, 'here')).length === 1 ? true : null))
    await until('and no longer on the other board', async () =>
      (await listeners(other, 'there')).length === 0 ? true : null,
    )
    assert.deepEqual(await channelsOf(other), [], 'no line to the other board')
    answer(home.dir, 'here', 'a2')
    await until('the home board’s answer pushed', () => pushed(ch).find(m => m.meta.id === 'a2'))
  },
)
