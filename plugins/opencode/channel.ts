/**
 * The channel of an opencode process, bringing the reader's answers into its sessions.
 *
 * The channel of an opencode process, `workpad opencode channel`: the plugin opencode loads
 * (shim.ts) starts it, and tells it on its standard input which sessions to follow, one JSON line
 * each (again: look for their new pages now, as at a turn's end):
 *
 *   {"follow":"ses_…"}
 *
 * For each, it is a channel of the core's (`ctx.channel`): `workpad agent ping` in the session makes
 * it say a pong, which the plugin brings into the session; once the agent confirmed it, the
 * channel listens on the session's pages (those it is subscribed to, also later
 * ones), as a `listen` does, and says each answer there. On its standard output, one JSON line each:
 *
 *   {"session":"ses_…","pong":true,"text":"workpad: pong. …"}
 *   {"session":"ses_…","id":"mwv…","pad":"plan","type":"q","text":"plan: form q: \"Pears\" (id mwv…; …)"}
 *
 * It hands the answers out without marking them: the plugin brings them in once their session is
 * idle, and then says
 *
 *   {"session":"ses_…","received":["mwv…"]}
 *
 * and the channel marks them received by that session. Problems (a hand-out that failed) go to
 * `.workpad/opencode/channel.log`.
 */
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import type { CommandContext, Hearing, WpEvent } from '../../src/define.ts'
import { read, receive, receivedBy, takesUnfollowed } from '../../src/events.ts'
import { answerLine, identity, logReader, pong, unfollowedLine } from '../../src/agents.ts'
import { project as projectAt } from '../../src/config.ts'
import { recordTurn } from '../../src/turns.ts'
import { serially, timer } from '../../src/timers.ts'
import { isNewerProject, quitWhenNewer } from '../../src/write-guard.ts'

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
  const say = (msg: object) => process.stdout.write(JSON.stringify(msg) + '\n')

  /** the sessions followed: whether each confirmed a pong */
  const sessions = new Map<string, boolean>()
  const hold = (session: string) => {
    sessions.set(session, false)
    // its turn ends are recorded from now on (`hook stop`), for `workpad agent ping --wait` (turns.ts)
    recordTurn(ctx.project.wp, identity(session), false)
    ctx.channel(identity(session)!, {
      onPing: code => say({ session, pong: true, text: pong(code) }),
      onConfirmed: () => {
        sessions.set(session, true)
        void round()
      },
    })
  }
  // each page followed on its own, so another session's answers are never handed out here
  // and the event its agent hears it from, while it hears it only from then on (Hearing.fresh)
  const followed = new Map<string, { agent: string; stop: AbortController; fresh: string | null }>()
  // the sessions that took the pages no one follows on (`workpad listen --unfollowed --channel`),
  // and the log each answer they were given from another project is in, to mark it received there
  const unfollowed = new Map<string, AbortController>()
  const logOf = new Map<string, string>()
  const takeUnfollowed = (agent: string, session: string) => {
    const wanted = takesUnfollowed(read(ctx.eventsFile).events, agent)
    if (!wanted) {
      unfollowed.get(session)?.abort()
      unfollowed.delete(session)
      return
    }
    if (unfollowed.has(session)) return
    const stop = new AbortController()
    unfollowed.set(session, stop)
    void ctx
      .unfollowed(
        (e, again, from) => {
          const log = from ? projectAt(from.project)?.eventsFile : null
          if (log) logOf.set(e.id, log)
          say({ session, id: e.id, pad: e.pad, type: e.type, text: unfollowedLine(e, again, from) })
        },
        { agent, mark: false, signal: stop.signal },
      )
      .catch(err => (isNewerProject(err) ? quit(err.message) : problem('taking the unfollowed pads failed', String(err))))
  }
  const follow = async () => {
    // who each confirmed session is on the boards, and the session to bring its pages' answers to
    const who = new Map<string, string>()
    for (const [session, confirmed] of sessions) if (confirmed) who.set(identity(session)!, session)
    if (!who.size) return
    for (const [agent, session] of who) takeUnfollowed(agent, session)
    const statuses = await ctx.status()
    // a page its agent no longer hears (its role changed, it was unsubscribed): let go
    for (const [page, f] of followed)
      if (!statuses.some(p => p.pad === page && p.subscribers.includes(f.agent))) {
        f.stop.abort()
        followed.delete(page)
      }
    // what the sessions hear, read once a round, when one takes a page on or one heard from its
    // confirm on may have become its own
    let heard: Hearing | null = null
    for (const p of statuses) {
      const page = p.pad
      const f = followed.get(page)
      if (f && !f.fresh) continue
      const agent = f?.agent ?? p.subscribers.find(s => who.has(s))
      if (!agent) continue
      const session = who.get(agent)
      if (!session) continue
      heard ??= await ctx.hearing()
      const push = (e: WpEvent, again: boolean) =>
        say({
          session,
          id: e.id,
          pad: e.pad,
          type: e.type,
          text: answerLine(e, again, readLog),
        })
      const since = heard.since(agent, page) ?? undefined
      const fresh = heard.fresh(agent, page)
      // what it wrote in its session, when WORKPAD_AGENT names it, is its own too
      const aliases = new Set([session])
      if (f) {
        // heard from then on, and the agent's now: what was waiting before comes after all
        if (f.fresh && !fresh)
          void ctx
            .handOut({ pad: page, exact: true }, push, { mark: false, agent, aliases, skipReceivedBefore: since, upTo: f.fresh, catchUp: true, signal: f.stop.signal })
            .catch(err => (isNewerProject(err) ? quit(err.message) : problem('handing out failed', { pad: page, err: String(err) })))
        f.fresh = fresh
        continue
      }
      const stop = new AbortController()
      const { signal } = stop
      followed.set(page, { agent, stop, fresh })
      await ctx.listen(page, { agent, signal })
      // a page taken on through the channel: what is new, not the past someone already received;
      // one heard only through '*': what comes after the agent came to hear it
      void ctx
        .handOut({ pad: page, exact: true }, push, {
          mark: false,
          agent,
          aliases,
          ...(fresh ? { skipBefore: fresh } : { skipReceivedBefore: since }),
          catchUp: true,
          signal,
        })
        .catch(err => (isNewerProject(err) ? quit(err.message) : problem('handing out failed', { pad: page, err: String(err) })))
    }
  }

  /** The plugin brought these answers into their session. */
  const received = (ids: string[], session: string) => {
    const agent = identity(session)
    // by log: this project's, or another's an unfollowed page is in
    for (const log of new Set(ids.map(id => logOf.get(id) ?? ctx.eventsFile))) {
      const { events } = read(log)
      const had = receivedBy(events, agent)
      for (const id of ids) {
        if ((logOf.get(id) ?? ctx.eventsFile) !== log) continue
        const e = events.find(x => x.id === id)
        if (e && !had.has(id)) receive(log, e, agent)
        logOf.delete(id)
      }
    }
  }

  // one round at a time: two at once would both take a page on that neither had yet, and say its
  // answers twice. One asked for meanwhile runs after it
  const round = serially(() => follow().catch(err => (isNewerProject(err) ? quit(err.message) : problem('finding the sessions’ pads failed', String(err)))))
  const rl = readline.createInterface({ input: process.stdin })
  rl.on('line', line => {
    let msg: { follow?: unknown; received?: unknown; session?: unknown }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (typeof msg.follow === 'string') {
      if (!sessions.has(msg.follow)) hold(msg.follow)
      void round()
    }
    if (Array.isArray(msg.received) && typeof msg.session === 'string') received(msg.received.map(String), msg.session)
  })
  // opencode ended
  rl.on('close', () => process.exit(0))

  setInterval(() => void round(), timer('channelRound'))
  await new Promise(() => {})
}
