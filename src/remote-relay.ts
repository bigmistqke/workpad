/**
 * Relays an ssh remote's pages for this machine's agents: their events to a channel, an agent's writes back.
 *
 * A page of an ssh remote (remote-board.ts) is named here by the remote's name, a colon, and the
 * page's path on that server, as its address there has it: `mini:rg/develop/workpad-dev` is page
 * `workpad-dev` of the project the mini serves at `/rg/develop` (shown on this overview as `mini:
 * develop`). A session's channel follows such a page through this server (`follow`): the shared
 * server follows the remote project's log through the tunnel (its `/api/wp/stream`, with the
 * project's token as read over ssh), one connection per remote project however many sessions follow
 * its pages, dropped when nobody does, and passes on each event a local channel would hand its agent
 * (the reader's, another agent's; not the session's own, nor a quiet one), the page named as here.
 * An agent's writes there go the same way, with the token: its reply (`append`, the remote's `POST
 * /api/wp/append`), its `handled`, and what `workpad thread` reads.
 *
 * A remote older than OLDEST_REMOTE speaks the API's old names (`/api/wp/page`, `?page=`): the relay
 * refuses it, and the overview says why (remote-board.ts reads its version from `/api/wp/health`).
 */
import type { IndexProject, WpEvent } from './define.ts'
import type { RelaySource } from './remote-board.ts'
import { forAgent, RECEIVED } from './events.ts'
import { fromReader, isQuiet } from './status.ts'
import { compareVersions } from './package.ts'

/** The oldest workpad a remote may run for the relay: the release that renamed page to pad in the API. */
export const OLDEST_REMOTE = '0.31.0'

/** Why remote `name`, which says it runs `version`, is refused: too old (or silent about it); null when it is new enough. */
export function tooOld(name: string, version: unknown): string | null {
  if (typeof version === 'string' && compareVersions(version, OLDEST_REMOTE) >= 0) return null
  const runs = typeof version === 'string' ? `workpad ${version}` : 'a workpad that says no version'
  return `${name} runs ${runs}, older than ${OLDEST_REMOTE}, which renamed page to pad in the API: update workpad there`
}

/** A remote's page as named here, split: the remote's name and the page's path on its server. */
export interface RemotePageName {
  remote: string
  path: string
}

/**
 * The remote page `name` names (`mini:rg/develop/workpad-dev`), when the part before the colon is
 * one of `remotes` (the ssh remotes the server relays); else null: a page of this machine.
 */
export function remotePage(name: string, remotes: Iterable<string>): RemotePageName | null {
  const colon = name.indexOf(':')
  if (colon <= 0) return null
  const remote = name.slice(0, colon)
  if (![...remotes].includes(remote)) return null
  return { remote, path: name.slice(colon + 1).replace(/^\/+|\/+$/g, '') }
}

/** A remote's page, found: its project there, its id in that project, and its name here. */
export interface Resolved {
  remote: string
  source: RelaySource
  project: IndexProject
  /** the page's id in its project there */
  page: string
  /** `<remote>:<path>`, as here */
  name: string
}

/** The types an agent is handed, when the remote can't say (an older one): the reader's chat and comments. */
const DEFAULT_HANDED_OUT = ['chat:message', 'comments:new']

/** What a relayed write answers: its status and body, as the remote's server (or its ssh) gave them. */
export interface Answer {
  status: number
  body: unknown
}

/** A session following remote pages: told each event of them as it comes. */
interface Follower {
  session: string
  pages: Set<string>
  send(e: WpEvent): void
}

/** One remote project's log, followed through the tunnel for every session that follows a page of it. */
interface Upstream {
  remote: string
  source: RelaySource
  project: IndexProject
  followers: Set<Follower>
  stop: AbortController
  /** the last event's id, to go on from after the connection was lost */
  last: string | null
}

/**
 * Why a remote's pad can't be reached: `transient` when it may be soon (its tunnel being made, its
 * version or projects not read yet), so a command may wait for it; else for good, as it stands.
 */
export class RelayError extends Error {
  transient: boolean
  constructor(message: string, transient = false) {
    super(message)
    this.transient = transient
  }
}

export interface RelayOptions {
  /** the relay source of the ssh remote named so; undefined when the config names no such ssh remote */
  source(remote: string): RelaySource | undefined
  /** where the remotes are configured, for an error about one that isn't (default: the machine config) */
  configuredIn?: () => string[]
  /** how long to wait before connecting again, in ms */
  retry?: number
}

export function createRelay({ source: sourceOf, configuredIn = () => ['the machine config'], retry = 1000 }: RelayOptions) {
  const upstreams = new Map<string, Upstream>()
  let closed = false

  /** The page a name of a remote's page is, on its server now: a RelayError that says why not. */
  function resolve(name: string, remotes: Iterable<string>): Resolved {
    const colon = name.indexOf(':')
    if (colon <= 0) throw new RelayError(`${name} is no remote's pad: a remote's pad is <remote>:<path>, such as mini:rg/develop/workpad-dev`)
    const r = remotePage(name, remotes)
    if (!r) throw new RelayError(`no remote named ${name.slice(0, colon)}; remotes are configured in ${configuredIn().join(' or ')}`)
    const source = sourceOf(r.remote)
    if (!source) throw new RelayError(`${r.remote} is no ssh remote: only an ssh remote's pads are relayed`)
    const refused = source.refused()
    // its version not read yet: soon, once its tunnel is open; too old: for good, until it is updated there
    if (refused) throw new RelayError(refused, /not read yet/.test(refused))
    const projects = source.projects()
    if (!projects.length)
      throw new RelayError(source.up() ? `${r.remote} lists no projects yet` : `${r.remote} can't be reached now`, true)
    const at = `/${r.path}`
    let best: IndexProject | null = null
    for (const p of projects)
      if ((p.base === '' || at === p.base || at.startsWith(`${p.base}/`)) && (!best || p.base.length > best.base.length)) best = p
    if (!best) throw new RelayError(`no project of ${r.remote} is at /${r.path}: its projects are at ${projects.map(p => p.base || '/').join(', ')}`)
    const page = at.slice(best.base.length).replace(/^\/+/, '')
    if (!page) throw new RelayError(`${name} is ${r.remote}'s project ${best.label}, not a pad of it: ${name}/<pad>`)
    return { remote: r.remote, source, project: best, page, name: `${r.remote}:${r.path}` }
  }

  /** The token of a resolved page's project, read over ssh now if it wasn't yet; null: it has none. */
  async function tokenOf(source: RelaySource, dir: string): Promise<string | null> {
    if (source.token(dir) === undefined) await source.readTokens()
    return source.token(dir) ?? null
  }

  const headersWith = (token: string | null, json = false): Record<string, string> => ({
    ...(json && { 'content-type': 'application/json' }),
    ...(token && { 'x-workpad-token': token }),
  })

  /** A request to a remote page's project, with its token: what it answered. */
  async function call(r: Resolved, route: string, body?: unknown): Promise<Answer> {
    const token = await tokenOf(r.source, r.project.dir)
    const res = await fetch(`${r.source.at}${r.project.base}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: headersWith(token, body !== undefined),
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    })
    const text = await res.text()
    let parsed: unknown = text
    try {
      parsed = JSON.parse(text)
    } catch {}
    return { status: res.status, body: parsed }
  }

  /** The name here of page `page` of an upstream's project. */
  const nameOf = (u: Upstream, page: string) => `${u.remote}:${u.project.base.replace(/^\/+/, '')}${u.project.base ? '/' : ''}${page}`

  /** What an upstream's event is to one follower: passed on as a local channel would hand it out, or not. */
  function pass(u: Upstream, e: WpEvent, isForAgent: (type: string) => boolean) {
    // the reader's, or another agent's that says who it is; never a quiet one (a status line)
    if (!(fromReader(e) || e.by) || isQuiet(e) || !isForAgent(e.type)) return
    const { project: _project, kind: _kind, ...event } = e as WpEvent & { project?: string; kind?: string }
    for (const f of u.followers) {
      if (!f.pages.has(e.pad)) continue
      // its own: what it wrote here (by it), or what was written beside its session
      if (e.by === f.session || e.session === f.session) continue
      f.send({ ...event, pad: nameOf(u, e.pad) })
    }
  }

  /** Follow an upstream's log for as long as anyone follows a page of it. */
  async function run(u: Upstream) {
    const { signal } = u.stop
    while (!signal.aborted && !closed) {
      try {
        const token = await tokenOf(u.source, u.project.dir)
        // the types its plugins hand an agent, as a channel there would take them
        let types = DEFAULT_HANDED_OUT
        try {
          const res = await fetch(`${u.source.at}${u.project.base}/api/wp/handed-out`, {
            headers: headersWith(token),
            signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          })
          if (res.ok) types = (await res.json()) as string[]
        } catch {}
        const isForAgent = forAgent(new Set(types))
        const since = u.last ? `?since=${encodeURIComponent(u.last)}` : ''
        const res = await fetch(`${u.source.at}${u.project.base}/api/wp/stream${since}`, { headers: headersWith(token), signal })
        if (!res.ok || !res.body) throw new Error(String(res.status))
        const decoder = new TextDecoder()
        let buf = ''
        for await (const chunk of res.body) {
          buf += decoder.decode(chunk, { stream: true })
          let end
          while ((end = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, end)
            buf = buf.slice(end + 2)
            if (/^event: (.*)$/m.exec(block)?.[1] !== 'event') continue
            const data = /^data: (.*)$/m.exec(block)?.[1]
            if (!data) continue
            let e: WpEvent
            try {
              e = JSON.parse(data) as WpEvent
            } catch {
              continue
            }
            u.last = e.id
            pass(u, e, isForAgent)
          }
        }
      } catch {}
      if (signal.aborted || closed) return
      await new Promise(r => setTimeout(r, retry).unref())
    }
  }

  /** Take a follower on for a page of a remote project: its upstream, made when it is the first. */
  function attach(r: Resolved, f: Follower): () => void {
    const key = `${r.remote}\n${r.project.base}`
    let u = upstreams.get(key)
    if (!u) {
      u = { remote: r.remote, source: r.source, project: r.project, followers: new Set(), stop: new AbortController(), last: null }
      upstreams.set(key, u)
      void run(u)
    }
    u.followers.add(f)
    const mine = u
    return () => {
      mine.followers.delete(f)
      // nobody follows it now: its connection goes
      if (!mine.followers.size && upstreams.get(key) === mine) {
        mine.stop.abort()
        upstreams.delete(key)
      }
    }
  }

  /**
   * Follow remote pages for `session` until the function it gives is called: each event of them
   * that is for it to `send`, its page named as here. A page that can't be found now (its remote not
   * reached yet) is looked for again every few seconds; `problem` says why, once for each reason.
   */
  function follow(
    session: string,
    names: string[],
    remotes: () => Iterable<string>,
    send: (e: WpEvent) => void,
    problem: (name: string, error: string, transient: boolean) => void = () => {},
  ): () => void {
    const pending = new Set(names)
    const said = new Map<string, string>()
    const stops: (() => void)[] = []
    // a follower per remote project: the pages of it this session follows
    const followers = new Map<string, Follower>()
    const take = () => {
      for (const name of [...pending]) {
        let r: Resolved
        try {
          r = resolve(name, remotes())
        } catch (err) {
          const why = (err as Error).message
          if (said.get(name) !== why) {
            said.set(name, why)
            problem(name, why, (err as RelayError).transient ?? false)
          }
          continue
        }
        pending.delete(name)
        const key = `${r.remote}\n${r.project.base}`
        const had = followers.get(key)
        if (had) had.pages.add(r.page)
        else {
          const f: Follower = { session, pages: new Set([r.page]), send }
          followers.set(key, f)
          stops.push(attach(r, f))
        }
      }
      if (!pending.size) clearInterval(again)
    }
    const again = setInterval(take, retry * 3)
    again.unref()
    take()
    return () => {
      clearInterval(again)
      for (const stop of stops.splice(0)) stop()
    }
  }

  /** An agent's event on a remote page, as `workpad append` writes it: through the remote's `POST /api/wp/append` with the project's token. */
  const append = (r: Resolved, body: { type: string; data: Record<string, unknown>; agent: string; session?: string | null }) =>
    call(r, '/api/wp/append', { pad: r.page, ...body })

  return {
    resolve,
    follow,
    append,
    /**
     * mark events of a remote page received by the agent (a listen handed them out), as `workpad
     * listen` marks a local one: a `workpad:received` of each, through its `POST /api/wp/append`
     */
    async received(r: Resolved, ids: string[], agent: string, session: string | null): Promise<Answer> {
      let last: Answer = { status: 200, body: { received: [] } }
      const received: unknown[] = []
      for (const id of ids) {
        last = await append(r, { type: RECEIVED, data: { event: id }, agent, session })
        if (last.status !== 200) return last
        received.push(last.body)
      }
      return { status: 200, body: { received } }
    },
    /**
     * what a listen on a remote page hands out from: its events (and the marks on them: received,
     * handled), and the event types its plugins hand an agent
     */
    async log(r: Resolved): Promise<{ events: WpEvent[]; handedOut: string[] }> {
      const events = await call(r, `/api/wp/events?pad=${encodeURIComponent(r.page)}&exact=1`)
      if (events.status !== 200) throw new RelayError((events.body as { error?: string })?.error ?? `${r.remote} answered ${events.status}`)
      const handed = await call(r, '/api/wp/handed-out')
      const handedOut = handed.status === 200 && Array.isArray(handed.body) ? (handed.body as string[]) : DEFAULT_HANDED_OUT
      return { events: (events.body as WpEvent[]).filter(e => e.pad === r.page), handedOut }
    },
    /** mark events of a remote page's project handled, as the agent: its `POST /api/wp/handled` */
    handled: (r: Resolved, ids: string[], agent: string | null) => call(r, '/api/wp/handled', { ids, ...(agent && { agent }) }),
    /** what `workpad thread` reads of a remote page: its events and its source */
    async thread(r: Resolved): Promise<{ events: WpEvent[]; source: string }> {
      const events = await call(r, `/api/wp/events?pad=${encodeURIComponent(r.page)}`)
      if (events.status !== 200) throw new Error((events.body as { error?: string })?.error ?? `${r.remote} answered ${events.status}`)
      const page = await call(r, `/api/wp/pad?pad=${encodeURIComponent(r.page)}`)
      const source = page.status === 200 ? String((page.body as { source?: string })?.source ?? '') : ''
      return { events: (events.body as WpEvent[]).filter(e => e.pad === r.page), source }
    },
    /** the remote projects followed now, by `<remote>\n<base>`, with how many sessions follow each (tests) */
    upstreams: () => new Map([...upstreams].map(([k, u]) => [k, u.followers.size])),
    close() {
      closed = true
      for (const u of upstreams.values()) u.stop.abort()
      upstreams.clear()
    },
  }
}

export type Relay = ReturnType<typeof createRelay>
