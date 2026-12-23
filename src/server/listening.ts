/**
 * Keeps who listens, and the channels agents hear answers through.
 *
 * Who listens: the agents waiting for answers (/api/wp/listen, listeners.ts), each with the name its
 * agent gave itself; the agents' channels and the pings that confirm them; and the listens held on
 * the pages no one follows.
 */
import crypto from 'node:crypto'
import type { Follower, Listener, PadsSource, WpEvent } from '../define.ts'
import { appendEvent, namesOf, readEvents } from '../events.ts'
import { createRegistry, follows } from '../listeners.ts'
import { checkRole, hearing, rolesOf, ROLE, sameRole } from '../roles.ts'
import { subscriptions } from '../status.ts'
import { failure } from '../routes.ts'
import type { ServerContext } from './context.ts'

export interface ListeningDeps {
  /** a page of the project changed, or its log grew: the root's server's overview follows it */
  onChange?: () => void
  /** the project's pages, the served files the log names among them (site.ts) */
  pages(events: WpEvent[]): PadsSource['pads']
}

export function createListening({ project, config, tell }: ServerContext, deps: ListeningDeps) {
  // An agent waiting for answers holds a connection to /api/wp/listen (listeners.ts). Pages
  // show what an agent is waiting for from these, so nothing depends on the agent marking it.
  const registry = createRegistry()
  /** The agents' names (`workpad agent name`), as the log says now; told to the pages when they change. */
  let names = namesOf(readEvents(project.eventsFile))
  // each with the name its agent gave itself, for the page's list of who listens
  const listenersFor = (page: string | null): Listener[] =>
    registry.list(page).map(l => (l.agent && names.has(l.agent) ? { ...l, name: names.get(l.agent) } : l))

  // A plugin that pushes answers into an agent session (a channel) holds a line to /api/wp/channel for
  // it. Whether its messages reach the agent only the agent can say: `workpad agent ping` sends the
  // session's channels a ping with a code each (/api/wp/ping { session }), the channel pushes it into
  // the session as a pong, and the agent confirms with the code (/api/wp/ping { code }). Until then a
  // channel listens on no page (it registers its page listeners once confirmed), so the pages and
  // `workpad status` say nobody listens, and a wait can take them.
  interface Channel {
    session: string
    confirmed: boolean
    send(event: string, data?: unknown): void
  }
  const channels = new Map<string, Channel>()
  /** the codes of pings sent and not confirmed yet: the channel each went to */
  const pings = new Map<string, string>()
  const pingCode = () => crypto.randomBytes(3).toString('hex')
  /**
   * The sessions pinged before their channel came (`within`: Claude Code starts the channel beside
   * the SessionStart hook, which pings), each with until when: its channel is pinged once it comes.
   */
  const awaited = new Map<string, number>()

  /**
   * POST /api/wp/ping. { session }: ping its channels → { sent } or { confirmed } (one is
   * already); { code }: the agent got the pong → { confirmed }. With { role, values }: the agent's
   * role from now on (roles.ts), checked against the config's; a confirmed channel without one,
   * none: every page. { code, session }: only when the code's channel is that session's. With { within } (seconds), a session without a channel yet has it pinged
   * once one comes within that time → { sent: 0, awaited: true }.
   */
  async function ping(body: Record<string, unknown>) {
    const given = typeof body.role === 'string' ? body.role : null
    const values = (typeof body.values === 'object' && body.values !== null ? body.values : {}) as Record<string, string>
    if (given !== null) {
      try {
        checkRole((await config()).roles, given, values)
      } catch (err) {
        throw failure((err as Error).message, 400)
      }
    }
    /** Keep the agent's role: the one given, else (`confirmed`) none, unless it has one */
    const keepRole = (agent: string, confirmed: boolean) => {
      const now = rolesOf(readEvents(project.eventsFile)).get(agent)
      const role = given ?? (confirmed && !now ? null : undefined)
      if (role === undefined || sameRole(now, role, given === null ? {} : values)) return
      appendEvent(project.eventsFile, { pad: '', type: ROLE, data: { role, values: given === null ? {} : values } }, 'cli', agent)
    }
    if (typeof body.code === 'string') {
      const id = pings.get(body.code)
      const channel = id ? channels.get(id) : undefined
      if (!channel) throw failure(`no ping with code ${body.code} waits`, 404)
      // with the session that saw the code (the Stop hook, in its conversation): only its own channel's
      if (typeof body.session === 'string' && channel.session !== body.session)
        throw failure(`no ping with code ${body.code} waits for ${body.session}`, 404)
      for (const [code, to] of pings) if (to === id) pings.delete(code)
      channel.confirmed = true
      channel.send('confirmed', {})
      keepRole(channel.session, true)
      return { confirmed: true, agent: channel.session }
    }
    if (typeof body.session !== 'string') throw failure('session or code required', 400)
    keepRole(body.session, false)
    const theirs = [...channels].filter(([, c]) => c.session === body.session)
    if (theirs.some(([, c]) => c.confirmed)) {
      keepRole(body.session, true)
      return { confirmed: true, agent: body.session }
    }
    for (const [id, c] of theirs) {
      const code = pingCode()
      pings.set(code, id)
      c.send('ping', { code })
    }
    if (!theirs.length && typeof body.within === 'number' && body.within > 0) {
      awaited.set(body.session, Date.now() + body.within * 1000)
      return { sent: 0, awaited: true, agent: body.session }
    }
    return { sent: theirs.length, agent: body.session }
  }

  // A listen on the pages no one follows (`workpad listen --unfollowed`, a coordinator's) is held as
  // a listener on each of them, so they say someone listens; that listener follows nothing itself
  // (listeners.ts, follows). The set is looked at again whenever a listener comes or goes, whenever
  // a page changes (made, deleted), and when the log first names a served file (live.ts).
  interface Unfollowing {
    listener: Listener
    onPages(pages: string[]): void
    held: Map<string, () => void>
    told: string | null
  }
  const unfollowing = new Set<Unfollowing>()
  let looking = false
  function lookAgain() {
    if (looking || !unfollowing.size) return
    looking = true
    // after what changed is done: holding a page is a change of listeners too
    setImmediate(() => {
      looking = false
      const pages = deps.pages(readEvents(project.eventsFile))
        .map(p => p.id)
        .filter(id => !registry.list(id).some(l => follows(l, id)))
      for (const u of unfollowing) {
        for (const [page, release] of u.held)
          if (!pages.includes(page)) {
            release()
            u.held.delete(page)
          }
        for (const page of pages)
          if (!u.held.has(page)) u.held.set(page, registry.add({ ...u.listener, pad: page, unfollowed: true }))
        const now = JSON.stringify(pages)
        if (now !== u.told) {
          u.told = now
          u.onPages(pages)
        }
      }
    })
  }
  registry.onChange(lookAgain)
  function unfollowed(listener: Listener, onPages: (pages: string[]) => void): () => void {
    const u: Unfollowing = { listener, onPages, held: new Map(), told: null }
    unfollowing.add(u)
    lookAgain()
    return () => {
      if (!unfollowing.delete(u)) return
      for (const release of u.held.values()) release()
      u.held.clear()
    }
  }

  /** An agent's channel, `id`, of `session`, open until the function it gives is called (Core.channel). */
  function openChannel(id: string, session: string, confirmed: boolean, send: (event: string, data?: unknown) => void) {
    const channel: Channel = { session, confirmed, send }
    channels.set(id, channel)
    // a ping asked for before this session's channel came (the SessionStart hook's): sent now
    const until = awaited.get(session)
    if (until !== undefined) {
      awaited.delete(session)
      if (!confirmed && Date.now() <= until) {
        const code = pingCode()
        pings.set(code, id)
        setTimeout(() => channel.send('ping', { code }))
      }
    }
    return () => {
      if (channels.get(id) === channel) channels.delete(id)
    }
  }

  // who listens shows on this project's pages, and, under a server of the root, on the others' (onChange)
  registry.onChange(() => {
    tell({ type: 'listeners' })
    deps.onChange?.()
  })

  /**
   * The agents that follow `page` (hear its answers: a subscription, a role), in the order they came
   * to, each with its name: whether answers reach them is whether one of them listens there.
   */
  async function followersFor(page: string): Promise<Follower[]> {
    const log = readEvents(project.eventsFile)
    const named = namesOf(log)
    return hearing(log, (await config()).roles)
      .of(page)
      .map(agent => (named.has(agent) ? { agent, name: named.get(agent)! } : { agent }))
  }

  // who follows what, as the log said when last looked at: a change is told as the listeners' is
  const followingOf = (log: WpEvent[]) =>
    JSON.stringify([subscriptions(log).map(e => [e.by, e.pad]), [...rolesOf(log)]])
  let following = followingOf(readEvents(project.eventsFile))

  /** Take the agents' names and who follows what from the log `log`: whether either changed since. */
  function whoChanged(log: WpEvent[]): boolean {
    const now = namesOf(log)
    const nowFollowing = followingOf(log)
    if (JSON.stringify([...now]) === JSON.stringify([...names]) && nowFollowing === following) return false
    names = now
    following = nowFollowing
    return true
  }

  /** The agents' channels open now: whose session, and whether a ping confirmed it. */
  const channelsOpen = () => [...channels.values()].map(c => ({ session: c.session, confirmed: c.confirmed }))

  return { registry, listenersFor, followersFor, whoChanged, ping, openChannel, channelsOpen, lookAgain, unfollowed }
}
