/**
 * Workpad as a Claude Code channel, so answers reach the session without a wait.
 *
 * Workpad as a Claude Code channel: an MCP server (stdio) that Claude Code starts with each
 * session, `workpad claude channel`. It pushes the reader's answers on the session's own
 * pages into the session (`notifications/claude/channel`), so the agent needs no wait. Channels are
 * a research preview: a session loads it only when started with
 *
 *   claude --dangerously-load-development-channels server:workpad
 *
 * and the server registered in `.mcp.json` (`workpad claude install`) or for the user
 * (`claude mcp add --scope user workpad -- workpad claude channel`).
 *
 * Claude Code starts the server without the flag too, and then drops what it sends without a word,
 * so the channel is a channel of the core's (`ctx.channel`): it listens on nothing until the agent
 * ran `workpad agent ping` and confirmed the pong it pushed. From then on its pages are those the
 * session hears (src/roles.ts): every page without a role, else what its role hears, also pages
 * made later; for each it holds a listener at the server, as a `listen` does, and hands out the
 * reader's answers there, as received. A page it hears only through '*' (no role) brings what comes
 * after the session came to hear it, not what earlier sessions left waiting (Hearing.fresh); once
 * the page becomes the session's (it listened on it, showed it), that comes too. A page it no
 * longer hears (its role changed) is let go.
 *
 * It serves the board of the folder it was started in, until `workpad -C <folder> agent ping` asks
 * it to serve that folder's (src/channel-moves.ts: it registers which board it serves, and takes a
 * move request there, every round). Then it lets go of its line and its pages here, and runs the
 * channel of that folder as a relay (`workpad -C <folder> claude channel`), passing on what it
 * pushes, its pong naming the -C to confirm with; `workpad agent ping` in its own folder brings it
 * back. The hooks follow it there (index.ts).
 *
 * A page of an ssh remote the session follows (`workpad listen --channel --pad mini:rg/develop/
 * workpad-dev`, a subscription in this board's log) comes through the project's server: the channel holds
 * one line there for all of them (holdRemote), which relays their events (src/remote-relay.ts), each
 * pushed as remoteLine says it, with the commands that answer there.
 *
 * The session is the one the hooks last recorded for this claude process (session.ts), else
 * `CLAUDE_CODE_SESSION_ID`, read again every round: a resume switches it after start. Problems (a
 * page another wait holds, a hand-out that failed) go to `.workpad/claude/channel.log`;
 * normal work leaves no trace.
 */
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { spawn, type ChildProcess } from 'node:child_process'
import type { CommandContext, Hearing, WpEvent } from '../../src/define.ts'
import { ANSWERS_NOTE, answerLine, identity, logReader, pong, remoteLine, unfollowedLine } from '../../src/agents.ts'
import { read, takesUnfollowed } from '../../src/events.ts'
import { subscriptions } from '../../src/status.ts'
import { holdRemote } from '../../src/listen.ts'
import { remotePage } from '../../src/remote-relay.ts'
import { serially, timer } from '../../src/timers.ts'
import { registerChannel, takeMove } from '../../src/channel-moves.ts'
import { isNewerProject, quitWhenNewer } from '../../src/write-guard.ts'
import { claudeProcess, recordedSession, workpadAt } from './session.ts'

const INSTRUCTIONS = [
  'Messages from workpad arrive as <channel source="workpad">: a pong for `workpad agent ping`, which says how to confirm it, and once confirmed the reader\'s answers on your workpad pads (a form, a chat message, a comment), received already.',
  ANSWERS_NOTE,
].join(' ')

export async function channel(ctx: CommandContext) {
  // the log, for what a chat message brought is about (answerLine): read again only once it changed
  const readLog = logReader(ctx.eventsFile)
  const problem = (what: string, data?: unknown) => {
    fs.mkdirSync(ctx.dataDir, { recursive: true })
    fs.appendFileSync(
      path.join(ctx.dataDir, 'channel.log'),
      `${new Date().toISOString()} ${what}${data === undefined ? '' : ' ' + JSON.stringify(data)}\n`,
    )
  }
  // a project migrated past this code (src/write-guard.ts): written to no more, the reason said
  // in the log and on stderr, and the process ends rather than retry
  const quit = (reason: string): never => {
    problem(`stopped: ${reason}`)
    process.stderr.write(`workpad: ${reason}\n`)
    process.exit(1)
  }
  quitWhenNewer(ctx.project.wp, quit)
  // a write refused where nothing catches it (a mark in a hand-out's follow): said here, before the
  // command line's own handler ends the process on it (bin/workpad.ts)
  for (const kind of ['uncaughtException', 'unhandledRejection'] as const)
    process.prependListener(kind, (err: unknown) => void (isNewerProject(err) && quit(err.message)))
  const send = (msg: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')

  const claude = claudeProcess()
  const started = process.env.CLAUDE_CODE_SESSION_ID || null
  /** the conversation's id as Claude Code gives it, before identity() */
  let raw: string | null = null
  let session: string | null = null
  // every id the process's conversation went by: the sessions before a resume or a clear, and the
  // session beside WORKPAD_AGENT. What any of them wrote is the agent's own, never pushed to it
  const selves = new Set<string>()
  /** The conversation now, and a line in the log when it changed after start (a resume). */
  const current = () => {
    raw = recordedSession(ctx.dataDir, claude) ?? started
    const now = identity(raw)
    for (const id of [raw, now]) if (id) selves.add(id)
    if (now !== session) {
      if (!now) problem('no CLAUDE_CODE_SESSION_ID: no pads to follow')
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

  // the line to the server, for `workpad agent ping`; the pages are followed once the agent confirmed
  let confirmed = false
  let line: { move(session: string): void; close(): void } | null = null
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

  // Each page followed on its own, so another session's answers are never handed out here; as the
  // session it is followed for, until that moves on (a resume, a clear): then its pages are let go,
  // and the new session's followed as its own
  // each with the event it hears the page from, while it hears it only from then on (Hearing.fresh)
  const followed = new Map<string, { stop: AbortController; fresh: string | null }>()
  let followedFor: { session: string; stop: AbortController } | null = null
  // the pages no one follows, when the session took them on (`workpad listen --unfollowed --channel`)
  let unfollowed: { session: string; stop: AbortController } | null = null
  const takeUnfollowed = (session: string) => {
    const wanted = takesUnfollowed(read(ctx.eventsFile).events, session)
    if (unfollowed && (!wanted || unfollowed.session !== session)) {
      unfollowed.stop.abort()
      unfollowed = null
    }
    if (!wanted || unfollowed) return
    unfollowed = { session, stop: new AbortController() }
    void ctx
      .unfollowed(
        (e, again, from) =>
          notify(unfollowedLine(e, again, from), {
            pad: e.pad,
            id: e.id,
            type: e.type,
            ...(from && { project: from.project }),
          }),
        { agent: session, signal: unfollowed.stop.signal },
      )
      .catch(err => (isNewerProject(err) ? quit(err.message) : problem('taking the unfollowed pads failed', String(err))))
  }
  // The pads of ssh remotes the session follows (`workpad listen --channel --pad mini:rg/develop/
  // workpad-dev`, a subscription in this board's log): one line to the project's server for all of
  // them, which relays their events (src/remote-relay.ts); made again when they change. Which
  // remotes it relays it says (/api/wp/remote/remotes), asked again each round
  let remote: { key: string; line: { close(): void } } | null = null
  let names: string[] = []
  const askRemotes = () =>
    ctx
      .server()
      .then(base => fetch(`${new URL(base).origin}/api/wp/remote/remotes`, { headers: { 'x-workpad-token': ctx.token } }))
      .then(res => (res.ok ? (res.json() as Promise<{ remotes: string[] }>) : null))
      .then(body => {
        if (body) names = body.remotes
      })
      .catch(() => {})
  const followRemote = (session: string | null) => {
    // only a session that follows a pad named like a remote's asks (and so starts no server for nothing)
    const named = session
      ? subscriptions(read(ctx.eventsFile).events).filter(e => e.by === session && /^[a-z0-9][a-z0-9._-]*:./i.test(e.pad))
      : []
    if (named.length) void askRemotes()
    const pages = [...new Set(named.filter(e => remotePage(e.pad, names)).map(e => e.pad))].sort()
    const key = pages.length ? `${session}\n${pages.join('\n')}` : ''
    if (remote?.key === key) return
    remote?.line.close()
    remote = null
    if (!key) return
    remote = {
      key,
      line: holdRemote(
        async () => new URL(await ctx.server()).origin,
        ctx.token,
        session!,
        pages,
        {
          onEvent: e => {
            // its own, under another of the ids it went by
            if ((e.by && selves.has(e.by)) || (e.session && selves.has(e.session))) return
            notify(remoteLine(e), { pad: e.pad, id: e.id, type: e.type })
          },
          onProblem: (page, error) => problem("a remote's pad can't be followed now", { pad: page, error }),
        },
      ),
    }
  }

  // The board it serves: its own folder's, until `workpad -C <folder> agent ping` asks it to serve
  // another (src/channel-moves.ts). There it runs as a channel of that folder (`workpad -C <folder>
  // claude channel`, a relay), what it pushes passed on; here it lets go of its line and its pages,
  // so this board's answers no longer come, until it is asked back. A relay's moves are its parent's.
  const home = ctx.project.dir
  const isRelay = !!process.env.WORKPAD_CHANNEL_RELAY
  let serving = home
  let relay: { dir: string; child: ChildProcess } | null = null
  /** what it registered last: the session and the folder it serves */
  let registered: { session: string; dir: string } | null = null
  const startRelay = (dir: string) => {
    const [cmd, args] = workpadAt(dir, 'claude', 'channel')
    const child = spawn(cmd, args, {
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: raw ?? '', WORKPAD_CHANNEL_RELAY: '1' },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    const at = `-C ${/\s/.test(dir) ? `'${dir}'` : dir}`
    readline.createInterface({ input: child.stdout! }).on('line', text => {
      let msg: { method?: string; params?: { content: string; meta: Record<string, string> } }
      try {
        msg = JSON.parse(text)
      } catch {
        return
      }
      if (msg.method !== 'notifications/claude/channel' || !msg.params) return
      const { content, meta } = msg.params
      // its pong is confirmed on its board: the command says where
      notify(meta.type === 'pong' ? content.replace(/`workpad agent ping (\w+)`/, `\`workpad ${at} agent ping $1\``) : content, meta)
    })
    child.on('error', err => problem('the channel on another project failed', { dir, err: String(err) }))
    child.on('exit', code => {
      if (relay?.child !== child) return
      problem('the channel on another project ended', { dir, code })
      relay = null
    })
    const call = (msg: object) => child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
    call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } })
    call({ method: 'notifications/initialized' })
    child.stdin!.on('error', () => {})
    relay = { dir, child }
  }
  const moveTo = (dir: string) => {
    if (serving === home) {
      // let go of this board: its line, so a ping here no longer finds it, and its pages
      line?.close()
      line = null
      confirmed = false
      followedFor?.stop.abort()
      followedFor = null
      followed.clear()
      unfollowed?.stop.abort()
      unfollowed = null
      followRemote(null)
    }
    relay?.child.kill()
    relay = null
    serving = dir
  }
  process.on('exit', () => {
    relay?.child.kill()
    if (registered) registerChannel(registered.session, null)
  })

  const follow = async () => {
    const session = current()
    if (!isRelay && session) {
      const to = takeMove(session)
      if (to && to !== serving) moveTo(to)
      if (registered?.session !== session || registered.dir !== serving) {
        if (registered && registered.session !== session) registerChannel(registered.session, null)
        registerChannel(session, serving)
        registered = { session, dir: serving }
      }
    }
    if (serving !== home) {
      // (again, when the one it ran ended)
      if (!relay) startRelay(serving)
      return
    }
    hold(session)
    if (!confirmed || !session) return
    takeUnfollowed(session)
    followRemote(session)
    if (followedFor?.session !== session) {
      followedFor?.stop.abort()
      followed.clear()
      followedFor = { session, stop: new AbortController() }
    }
    const all = followedFor.stop.signal
    const pages = (await ctx.status()).filter(p => p.subscribers.includes(session)).map(p => p.pad)
    // a page it no longer hears (its role changed, it was unsubscribed): let go
    for (const [page, f] of followed)
      if (!pages.includes(page)) {
        f.stop.abort()
        followed.delete(page)
      }
    // received as it is sent: the agent confirmed that what this sends reaches it
    const push = (e: WpEvent, again: boolean) => notify(answerLine(e, again, readLog), { pad: e.pad, id: e.id, type: e.type })
    // what the session hears, read once a round, when it takes a page on or one it heard from its
    // confirm on may have become its own
    let heard: Hearing | null = null
    for (const page of pages) {
      const f = followed.get(page)
      if (all.aborted || (f && !f.fresh)) continue
      heard ??= await ctx.hearing()
      const since = heard.since(session, page) ?? undefined
      const fresh = heard.fresh(session, page)
      if (f) {
        // heard from then on, and the session's now: what was waiting before comes after all
        if (f.fresh && !fresh)
          void ctx
            .handOut({ pad: page, exact: true }, push, { agent: session, aliases: selves, skipReceivedBefore: since, upTo: f.fresh, catchUp: true, signal: f.stop.signal })
            .catch(err => (isNewerProject(err) ? quit(err.message) : problem('handing out failed', { pad: page, err: String(err) })))
        f.fresh = fresh
        continue
      }
      const stop = new AbortController()
      all.addEventListener('abort', () => stop.abort(), { once: true })
      const { signal } = stop
      followed.set(page, { stop, fresh })
      // what is in the log as it takes the page up is the backlog; what comes once it listens is news,
      // though it may come before the hand-out below reads the log
      const takenAt = read(ctx.eventsFile).events.at(-1)?.id ?? null
      await ctx.listen(page, { agent: session, signal })
      // a page taken on through the channel: what is new, not the past someone already received;
      // one heard only through '*': what comes after the session came to hear it
      void ctx
        .handOut({ pad: page, exact: true }, push, {
          agent: session,
          aliases: selves,
          ...(fresh ? { skipBefore: fresh } : { skipReceivedBefore: since }),
          catchUp: true,
          catchUpTo: takenAt,
          signal,
        })
        .catch(err => (isNewerProject(err) ? quit(err.message) : problem('handing out failed', { pad: page, err: String(err) })))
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
          serverInfo: { name: 'workpad', version: '1' },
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

  // one round at a time: two at once would both take a page on that neither had yet, and push its
  // answers twice. One asked for meanwhile runs after it
  const round = serially(() => follow().catch(err => (isNewerProject(err) ? quit(err.message) : problem('finding the session’s pads failed', String(err)))))
  await round()
  setInterval(() => void round(), timer('channelRound'))
  await new Promise(() => {})
}
