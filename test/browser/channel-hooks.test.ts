// The Claude Code channel (`workpad claude channel`): the hooks that start and confirm its ping
// (SessionStart, Stop), and the Stop hook reading who listens, also from a busy server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { START, project, until } from './project.ts'
import { CONFIG, pageOf, channel, listeners, pushed, pingpong } from './channel.ts'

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
  // a ping of ours after it: the server pings a channel in the order it is asked (one the hook left
  // waiting for the channel to come, at once when it does), so the hook's pong would come first
  await until('the channel answers a ping', () => (proj.run(['agent', 'ping'], { env }).status === 0 ? true : null), 10000)
  await until('our pong pushed', () => pushed(early).find(m => m.meta.type === 'pong'))
  assert.equal(pushed(early).filter(m => m.meta.type === 'pong').length, 1, 'ours alone')
  early.child.kill()
  // gone from the server before the session starts: a ping finds a channel still there at once
  await until('the first channel gone', async () =>
    ((await (await fetch(proj.url('api/wp/channels'))).json()) as { session: string }[]).every(c => c.session !== 'auto') || null,
  )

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
  assert.equal(after.hookSpecificOutput, undefined, 'its pads are heard now: nothing left to say')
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
    const proj = await project({ config: CONFIG, ownServer: true }) // it stops the server's process
    t.after(() => proj.close())
    const env = { CLAUDE_CODE_SESSION_ID: 's1' }
    const startForm = (name: string) => `:::form[Start ${name}?]{name=start-${name} chat=false}\n:button[Start it]\n:::\n`
    const file = proj.run(['new', 'follow-ups'], { env }).stdout.trim()
    fs.writeFileSync(file, `# Follow-ups\n\n${startForm('live')}\n${startForm('release')}`)
    const nested = proj.run(['new', 'design/syntax'], { env }).stdout.trim()
    fs.writeFileSync(nested, `# Syntax\n\n${startForm('modes')}`)
    const ch = await channel(proj, 's1')
    await pingpong(proj, ch, 's1')
    await until('the channel listens', async () => ((await listeners(proj, 'follow-ups')).length === 1 ? true : null))
    const listen = proj.spawnWith(env, 'listen', '--wait', '--pad', file)
    t.after(() => listen.kill())
    await until('the listen listens too', async () => ((await listeners(proj, 'follow-ups')).length === 2 ? true : null), START)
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
    // its health checks wait 1 s for an answer here, not 5 s: the server stopped for 3 s lets
    // more than one go unanswered (its start, on a loaded machine, takes about one)
    const HEALTH = 1000
    const hook = proj.spawnWith({ WORKPAD_TIMERS: `${process.env.WORKPAD_TIMERS},health=${HEALTH}` }, 'claude', 'hook', 'stop')
    let stderr = ''
    hook.stderr!.on('data', d => {
      stderr += d
    })
    hook.stdin!.end(input)
    // longer than a health check waits for an answer
    await new Promise(r => setTimeout(r, 3 * HEALTH))
    resume()
    const code = await new Promise(r => (hook.exitCode !== null ? r(hook.exitCode) : hook.on('exit', r)))
    assert.equal(code, 0, stderr)
    assert.equal(stderr, '')
    assert.doesNotMatch(hook.output(), /nobody listens/)
    assert.equal(hook.output(), '', 'nothing left: both listen')
  },
)
