// Whiteboard as a Claude Code channel: an MCP server (stdio) that Claude Code starts with each
// session, `whiteboard claude-code channel`. It pushes the reader's answers on the session's own
// pages into the session (`notifications/claude/channel`), so the agent needs no wait. Channels are
// a research preview: a session loads it only when started with
//
//   claude --dangerously-load-development-channels server:whiteboard
//
// and the server registered in `.mcp.json` (`whiteboard claude-code install`) or for the user
// (`claude mcp add --scope user whiteboard -- whiteboard claude-code channel`).
//
// Claude Code starts the server without the flag too, and then drops what it sends without a word,
// so the channel is a channel of the core's (`ctx.channel`): it listens on nothing until the agent
// ran `whiteboard ping` and confirmed the pong it pushed. From then on its pages are those the
// session claimed with `whiteboard new`, also later ones; for each it holds a listener at the
// server, as a `watch` does, and hands out the reader's answers there, as received.
//
// The session is the one the hooks last recorded for this claude process (session.ts), else
// `CLAUDE_CODE_SESSION_ID`, read again every round: a resume switches it after start. Problems (a
// page another wait holds, a hand-out that failed) go to `.whiteboard/claude-code/channel.log`;
// normal work leaves no trace.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import type { CommandContext, WbEvent } from '../../src/define.ts'
import { ANSWERS_NOTE, answerLine, pong } from '../../src/agents.ts'
import { claudeProcess, recordedSession } from './session.ts'

const INSTRUCTIONS = [
  'Messages from whiteboard arrive as <channel source="whiteboard">: a pong for `whiteboard ping`, which says how to confirm it, and once confirmed the reader\'s answers on your whiteboard pages (a form, a chat message, a comment), received already.',
  ANSWERS_NOTE,
].join(' ')

export async function channel(ctx: CommandContext) {
  const problem = (what: string, data?: unknown) => {
    fs.mkdirSync(ctx.dataDir, { recursive: true })
    fs.appendFileSync(
      path.join(ctx.dataDir, 'channel.log'),
      `${new Date().toISOString()} ${what}${data === undefined ? '' : ' ' + JSON.stringify(data)}\n`,
    )
  }
  const send = (msg: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')

  const claude = claudeProcess()
  const started = process.env.CLAUDE_CODE_SESSION_ID || null
  let session: string | null = null
  /** The conversation now, and a line in the log when it changed after start (a resume). */
  const current = () => {
    const now = recordedSession(ctx.dataDir, claude) ?? started
    if (now !== session) {
      if (!now) problem('no CLAUDE_CODE_SESSION_ID: no pages to follow')
      else if (now !== started || session) problem('following another session than at start', { started, now })
      session = now
    }
    return session
  }

  // what came before Claude Code said it is ready waits for it
  let ready = false
  const queue: object[] = []
  const notify = (content: string, meta: Record<string, string>) => {
    const msg = { method: 'notifications/claude/channel', params: { content, meta } }
    if (!ready) return void queue.push(msg)
    send(msg)
  }

  // the line to the server, for `whiteboard ping`; the pages are followed once the agent confirmed
  let confirmed = false
  let line: { move(session: string): void } | null = null
  const hold = (session: string | null) => {
    if (!session) return
    if (line) return line.move(session)
    line = ctx.channel(session, {
      onPing: code => notify(pong(code), { type: 'pong' }),
      onConfirmed: () => {
        confirmed = true
        void round()
      },
    })
  }

  // Each page followed on its own, so another session's answers are never handed out here. A page
  // another wait holds is left to it, and tried again on the next round.
  const followed = new Set<string>()
  const refused = new Set<string>()
  const follow = async () => {
    const session = current()
    hold(session)
    if (!confirmed || !session) return
    const pages = (await ctx.status()).filter(p => p.owner === session).map(p => p.page)
    for (const page of pages) {
      if (followed.has(page)) continue
      followed.add(page)
      const stop = new AbortController()
      const held = await ctx.listen(page, {
        onReplaced: () => {
          problem('a wait --force took the page over', { page })
          stop.abort()
          followed.delete(page)
        },
      })
      if (held.refused) {
        if (!refused.has(page)) problem('another wait holds the page', { page, reason: held.refused })
        refused.add(page)
        followed.delete(page)
        continue
      }
      refused.delete(page)
      // received as it is sent: the agent confirmed that what this sends reaches it
      const push = (e: WbEvent, again: boolean) => notify(answerLine(e, again), { page: e.page, id: e.id, type: e.type })
      void ctx
        .handOut({ page, exact: true }, push, { signal: stop.signal })
        .catch(err => problem('handing out failed', { page, err: String(err) }))
    }
  }

  const rl = readline.createInterface({ input: process.stdin })
  rl.on('line', line => {
    let msg: { id?: number | string; method?: string; params?: Record<string, unknown> }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (msg.method === 'initialize')
      send({
        id: msg.id,
        result: {
          protocolVersion: (msg.params?.protocolVersion as string) ?? '2025-06-18',
          capabilities: { experimental: { 'claude/channel': {} } },
          serverInfo: { name: 'whiteboard', version: '1' },
          instructions: INSTRUCTIONS,
        },
      })
    else if (msg.method === 'notifications/initialized') {
      ready = true
      for (const m of queue.splice(0)) send(m)
    } else if (msg.method === 'ping') send({ id: msg.id, result: {} })
    // anything else asked (Claude Code probes with methods of its own): not offered here
    else if (msg.id !== undefined) send({ id: msg.id, error: { code: -32601, message: `no method ${msg.method}` } })
  })
  // the session ended
  rl.on('close', () => process.exit(0))

  const round = () => follow().catch(err => problem('finding the session’s pages failed', String(err)))
  await round()
  setInterval(() => void round(), 5000)
  await new Promise(() => {})
}
