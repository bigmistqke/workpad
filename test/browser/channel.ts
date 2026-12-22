// Shared helpers of the channel tests (channel-*.test.ts).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { START, TIMERS, until, type Project } from './project.ts'

export const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()], roles: { solo: { hears: 'own' } } }\n`
export const SOLO = { WORKPAD_ROLE: 'solo' }
export const FORM = '# P\n\n:::form{name=q}\n:radio[Pears]{name=fruit} :radio[Apples]{name=fruit}\n:::\n'
/** How often the channel looks again at what it follows (plugins/claude/channel.ts), short for tests. */
export const ROUND = TIMERS.channelRound

/** A page made by `session`, so it is that session's. */
export function pageOf(proj: Project, session: string, name: string) {
  const file = proj.run(['new', name], { env: { CLAUDE_CODE_SESSION_ID: session } }).stdout.trim()
  fs.writeFileSync(file, FORM)
  return file
}

export function answer(dir: string, page: string, id: string) {
  fs.appendFileSync(
    path.join(dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id, ts: new Date().toISOString(), pad: page, type: 'q', action: 'Send', data: { fruit: 'Pears' } }) +
      '\n',
  )
}

/** Start the channel for `session`, past the handshake; what it sends, line by line. */
export async function channel(proj: Project, session: string) {
  const child = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: session }, 'claude', 'channel')
  const sent = () =>
    child
      .output()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
  const call = (msg: object) => child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
  const init = await until('initialized', () => sent().find(m => m.id === 1) ?? null, START)
  assert.deepEqual(init.result.capabilities.experimental, { 'claude/channel': {} })
  call({ method: 'notifications/initialized' })
  return { sent, call, child }
}

export const listeners = async (proj: Project, page: string) =>
  (await (await fetch(proj.url(`api/wp/listeners?pad=${page}`))).json()) as { command: string }[]

/** What the channel pushed into the session, its content and meta each. */
export const pushed = (ch: Awaited<ReturnType<typeof channel>>) =>
  ch
    .sent()
    .filter(m => m.method === 'notifications/claude/channel')
    .map(m => m.params as { content: string; meta: Record<string, string> })

/** The agent pings its channel, gets the pong, and confirms it; `extra`: its role. */
export async function pingpong(proj: Project, ch: Awaited<ReturnType<typeof channel>>, session: string, extra: Record<string, string> = {}) {
  const env = { CLAUDE_CODE_SESSION_ID: session, ...extra }
  const ping = await until('the channel answers a ping', () => {
    const r = proj.run(['agent', 'ping'], { env })
    return r.status === 0 ? r : null
  }, 10000)
  assert.match(ping.stdout, /^pinged this session’s channel/)
  const p = await until('the pong pushed', () => pushed(ch).find(m => m.meta.type === 'pong'))
  const code = p.content.match(/`workpad agent ping (\w+)`/)![1]!
  assert.match(proj.run(['agent', 'ping', code], { env }).stdout, /^confirmed/)
  assert.match(proj.run(['agent', 'ping'], { env }).stdout, /^answers on your pads come to you already/)
}


/** An agent's chat message on `page`, appended with `env` (its session, its WORKPAD_AGENT). */
export function say(proj: Project, page: string, text: string, env: Record<string, string>) {
  const r = proj.run(['append', '--pad', page, '--type', 'chat:message', '--data', JSON.stringify({ chat: 'pad', text })], {
    env,
  })
  assert.equal(r.status, 0, r.stderr)
  return proj.logged(r.stdout) as { id: string; by?: string; session?: string }
}
