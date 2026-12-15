// The Claude Code channel (`workpad claude channel`): `workpad agent ping --wait`, which ends when
// the pong is confirmed, or its timeout after the session's turn ended without one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { START, project, still, until, type Project } from './project.ts'
import { CONFIG, pageOf, answer, channel, pushed } from './channel.ts'

test('ping --wait: ends when the pong is confirmed, or its timeout after the turn ended without one', { timeout: 90000 }, async t => {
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
  // its timeout counts from its ping: past it, and a look of its poll after
  await until('it pinged', () => late.output().includes('pinged this session’s channel') || null, START)
  await still(2000 + 500)
  assert.equal(late.exitCode, null, 'it waits while the turn runs')
  // a turn the Stop hook sends on with a reminder (an answer nobody received) hasn't ended
  answer(proj.dir, 'mine', 'a1')
  assert.match(hook('stop', {}).stdout, /additionalContext/)
  await still(2000 + 500) // past its 2 s timeout again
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
  // a process started: its ping, and so the pong, may take START
  const p = await until('a new pong pushed', () => pushed(ch).filter(m => m.meta.type === 'pong')[before], START)
  const code = p.content.match(/`workpad agent ping (\w+)`/)![1]!
  assert.equal(proj.run(['agent', 'ping', code], { env: { CLAUDE_CODE_SESSION_ID: 's1' } }).status, 0)
  assert.equal(await exited(waiting), 0)
  assert.match(waiting.output(), /confirmed: answers on your pages come to you now/)
})
