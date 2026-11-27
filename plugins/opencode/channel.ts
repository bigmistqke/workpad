// The channel of an opencode process, `whiteboard opencode channel`: the plugin opencode loads
// (shim.ts) starts it, and tells it on its standard input which sessions to follow, one JSON line
// each (again: look for their new pages now, as at a turn's end):
//
//   {"follow":"ses_…"}
//
// For each, it is a channel of the core's (`ctx.channel`): `whiteboard ping` in the session makes
// it say a pong, which the plugin brings into the session; once the agent confirmed it, the
// channel listens on the session's pages (those it claimed with `whiteboard new`, also later
// ones), as a `watch` does, and says each answer there. On its standard output, one JSON line each:
//
//   {"session":"ses_…","pong":true,"text":"whiteboard: pong. …"}
//   {"session":"ses_…","id":"mwv…","page":"plan","type":"q","text":"plan: form q: \"Pears\" (id mwv…; …)"}
//
// It hands the answers out without marking them: the plugin brings them in once their session is
// idle, and then says
//
//   {"received":["mwv…"]}
//
// and the channel marks them received. Problems (a page another wait holds, a hand-out that
// failed) go to `.whiteboard/opencode/channel.log`.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import type { CommandContext, WbEvent } from '../../src/define.ts'
import { read, receive, receivedIds } from '../../src/events.ts'
import { answerLine, pong } from '../../src/agents.ts'

export async function channel(ctx: CommandContext) {
  const problem = (what: string, data?: unknown) => {
    fs.mkdirSync(ctx.dataDir, { recursive: true })
    fs.appendFileSync(
      path.join(ctx.dataDir, 'channel.log'),
      `${new Date().toISOString()} ${what}${data === undefined ? '' : ' ' + JSON.stringify(data)}\n`,
    )
  }
  const say = (msg: object) => process.stdout.write(JSON.stringify(msg) + '\n')

  /** the sessions followed: whether each confirmed a pong */
  const sessions = new Map<string, boolean>()
  const hold = (session: string) => {
    sessions.set(session, false)
    ctx.channel(session, {
      onPing: code => say({ session, pong: true, text: pong(code) }),
      onConfirmed: () => {
        sessions.set(session, true)
        void round()
      },
    })
  }
  // each page followed on its own, so another session's answers are never handed out here; a page
  // another wait holds is left to it, and tried again on the next round
  const followed = new Set<string>()
  const refused = new Set<string>()
  const follow = async () => {
    if (![...sessions.values()].some(Boolean)) return
    const pages = (await ctx.status()).filter(p => p.owner && sessions.get(p.owner))
    for (const { page, owner } of pages) {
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
      const push = (e: WbEvent, again: boolean) =>
        say({
          session: owner,
          id: e.id,
          page: e.page,
          type: e.type,
          text: answerLine(e, again),
        })
      void ctx
        .handOut({ page, exact: true }, push, { mark: false, signal: stop.signal })
        .catch(err => problem('handing out failed', { page, err: String(err) }))
    }
  }

  /** The plugin brought these answers into their session. */
  const received = (ids: string[]) => {
    const { events } = read(ctx.eventsFile)
    const had = receivedIds(events)
    for (const id of ids) {
      const e = events.find(x => x.id === id)
      if (e && !had.has(id)) receive(ctx.eventsFile, e)
    }
  }

  const round = () => follow().catch(err => problem('finding the sessions’ pages failed', String(err)))
  const rl = readline.createInterface({ input: process.stdin })
  rl.on('line', line => {
    let msg: { follow?: unknown; received?: unknown }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (typeof msg.follow === 'string') {
      if (!sessions.has(msg.follow)) hold(msg.follow)
      void round()
    }
    if (Array.isArray(msg.received)) received(msg.received.map(String))
  })
  // opencode ended
  rl.on('close', () => process.exit(0))

  setInterval(() => void round(), 5000)
  await new Promise(() => {})
}
