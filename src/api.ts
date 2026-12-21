/**
 * `@bigmistqke/workpad/api`: a typed way into workpad's state for scripts that read or change boards.
 *
 * `@bigmistqke/workpad/api`: a typed way into workpad's state, for a script that builds boards
 * of its own (every form waiting across projects, a kanban) or acts on them (hold a merge's form
 * until another lands). Every call is an HTTP request to a workpad server, so it works from
 * another process, a container or another machine as well as from a project's folder:
 *
 *   import { connect } from '@bigmistqke/workpad/api'
 *
 *   const wp = await connect()                     // this folder's project, else the shared server
 *   for (const form of await wp.forms({ state: 'open' }))
 *     console.log(form.project, form.page, form.question, form.options.map(o => o.label))
 *   await wp.hold({ page: 'awaiting-you', name: 'merge-2152' }, 'waits for !2145')
 *   for await (const e of wp.live({ kind: ['answer', 'chat'] })) console.log(e.project, e.page, e.type, e.data)
 *
 * A command gets the same client as `ctx.wp` (CommandContext), connected to its project.
 *
 * It sits on the server's HTTP API (guide/api.md), which any language can call:
 * the routes of the core's own plugin, `workpad`:
 *   GET  /api/wp/projects | pages | forms | chats | subscriptions | agents   the lists (state.ts)
 *   GET  /api/wp/status | events | listeners | anchors              per project
 *   GET  /api/wp/stream                                             the log as it grows (server-sent events)
 *   POST /api/wp/forms/hold | release | settle, handled, page       the writes (the project's token)
 * A project's server answers for its project; the shared server answers the lists and the stream
 * for every project it serves, each item with its project's path (`project`), and each project's
 * own routes under that path.
 *
 * The live stream is server-sent events rather than the pages' WebSocket (/api/wp/live): that
 * one tells a page that something changed so it asks again, and checks it is opened from a page of
 * the server's; a script wants the events themselves, over plain HTTP that any proxy passes and fetch
 * reads, resumed after a dropped connection from the last event it had (`since`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { findProjectDir, project as projectAt, resolveProject } from './config.ts'
import { machineServerFile } from './entries.ts'
import { nameFound, projectServer, recordedOrigin, sharedServer, slowLookup } from './running.ts'
import type { FormState, Listener, PageStatus, WpEvent } from './define.ts'
import type { Anchor } from './anchors.ts'
import { kindOf } from './event-kind.ts'
import type {
  AgentInfo,
  ChatInfo,
  EventKind,
  EventQuery,
  FormInfo,
  FormOption,
  HoldInfo,
  LiveEvent,
  PageInfo,
  ProjectInfo,
  SubscriptionInfo,
} from './state.ts'

export type {
  AgentInfo,
  Anchor,
  ChatInfo,
  EventKind,
  EventQuery,
  FormInfo,
  FormOption,
  FormState,
  HoldInfo,
  Listener,
  LiveEvent,
  PageInfo,
  PageStatus,
  ProjectInfo,
  SubscriptionInfo,
  WpEvent,
}

/** Where to connect, and as whom. */
export interface ConnectOptions {
  /**
   * A server's address: a project's own (`http://localhost:4777`), the shared server
   * (`http://localhost:4790`), or a project under it (`https://workpad.local/develop`).
   */
  url?: string
  /** a project's folder (or a folder inside it): the server that serves it, its own or the shared one */
  dir?: string
  /** the machine's shared server, as its record in the machine folder says */
  shared?: boolean
  /**
   * The token the writes send (each project has its own, in `.workpad/token`): one for every
   * project, or one per project. Without it, a project's token is read from its folder when this
   * machine has it.
   */
  token?: string | ((project: ProjectInfo) => string | null | undefined)
  /** who writes: the `by` of what is appended (default: WORKPAD_AGENT) */
  agent?: string | null
}

/** A form, by where it is: `{ page, name }`, with `project` under the shared server; or `page#name`. */
export type FormRef = string | { project?: string; page: string; name: string }

/** Which page (and those below it), and in which project; without a project, every one the server serves. */
export interface Scope {
  project?: string
  page?: string
}

/** An error the server answered with: its status and what it said. */
export class WorkpadError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** A connection to a workpad server: every call an HTTP request. */
export interface Workpad {
  /** the server's address: its origin, and the project's path under it when connected to one project */
  url(): Promise<string>
  /** the projects it serves: one for a project's server */
  projects(): Promise<ProjectInfo[]>
  /** the pages, each with its title, address, subscribers, questions and how much waits on it */
  pages(scope?: Scope): Promise<PageInfo[]>
  /** what is open on each page, as `workpad status` reports it (PageStatus), with its project */
  status(scope?: Scope): Promise<(PageStatus & { project: string })[]>
  /**
   * The forms: each question with its text, options, anchor, when it was asked, where it stands
   * (open, pending, received, handled, held, settled), why it is held and its latest answer.
   */
  forms(query?: Scope & { state?: FormState | FormState[]; name?: string | string[] }): Promise<FormInfo[]>
  /** one form, or null when there is none of that name */
  form(ref: FormRef): Promise<FormInfo | null>
  /** the chats on the pages: their messages, and whether one waits for a reply */
  chats(query?: Scope & { chat?: string }): Promise<ChatInfo[]>
  /** the events in the log that match, oldest first (`since`: those after an event's id or a time) */
  events(query?: EventQuery & { project?: string }): Promise<LiveEvent[]>
  /**
   * The events as they come, for as long as it is iterated (break, or abort `signal`, to stop):
   * those after `since` first, when given. A dropped connection is made again, from the last event.
   */
  live(query?: EventQuery & { project?: string; signal?: AbortSignal }): AsyncIterable<LiveEvent>
  /** who is subscribed to which pages */
  subscriptions(query?: Scope & { agent?: string }): Promise<SubscriptionInfo[]>
  /** the agents each project knows: their name, subscriptions, what they listen on now, when last seen */
  agents(scope?: { project?: string }): Promise<AgentInfo[]>
  /** who listens now (a running `workpad listen`, a channel) */
  listeners(scope?: Scope): Promise<(Listener & { project: string })[]>
  /** what a page can be linked to: `#form:pick`, a heading's slug… */
  anchors(page: string, scope?: { project?: string }): Promise<Anchor[]>
  /**
   * Write a page: its markdown, as a whole. A page made here is subscribed to by whoever writes it
   * (`agent`). As with its file, a form keeps its answers while it keeps its name.
   */
  writePage(
    page: string,
    markdown: string,
    scope?: { project?: string },
  ): Promise<{ page: string; file: string; url: string; created: boolean }>
  /** hold a form, with why ("waits for !2145"): it doesn't wait for the reader until released */
  hold(form: FormRef, reason: string): Promise<WpEvent>
  /** release a held form: open again */
  release(form: FormRef): Promise<WpEvent>
  /** settle a form answered elsewhere: it no longer counts as unanswered */
  settle(form: FormRef): Promise<{ event: WpEvent | null; forms: string[]; skipped: { name: string; state: string }[] }>
  /** say the agent is done with these events (answers): no listen hands them out again */
  handled(
    events: string | LiveEvent | (string | LiveEvent)[],
    scope?: { project?: string },
  ): Promise<{ handled: WpEvent[]; already: string[] }>
}

/** What a client needs of where it connects: the server's origin, and the project's path when it is one project's. */
export interface Target {
  origin: string
  /** the project's path when connected to one project; null for the shared server, all of its projects */
  base: string | null
}

/**
 * Connect to a workpad server: a URL (`'http://localhost:4777'`, `'https://workpad.local/develop'`),
 * a project's folder, or options. Without any: the project of `WORKPAD_PROJECT` when set, else of the
 * current folder (its own server, or the shared server's path for it), else the shared server. It
 * asks the server once, to know what it is; a server that doesn't run is an error that says so.
 */
export async function connect(target?: string | ConnectOptions): Promise<Workpad> {
  const options: ConnectOptions =
    typeof target === 'string' ? (/^https?:\/\//.test(target) ? { url: target } : { dir: target }) : (target ?? {})
  const at = await locate(options)
  const wp = client(async () => at, options)
  await wp.projects()
  return wp
}

/** Where `options` point: a URL as it is; a folder's project; else this folder's (or WORKPAD_PROJECT's), else the shared server. */
async function locate(options: ConnectOptions): Promise<Target> {
  if (options.url) return probe(options.url)
  // without a folder, this one's: WORKPAD_PROJECT, else the current folder
  const dir = options.shared ? null : options.dir ? findProjectDir(options.dir) : resolveProject().dir
  if (options.dir && !dir)
    throw new Error(`${options.dir} is not in a workpad project (no .workpad/ folder in it or above it)`)
  if (dir) {
    const url = await projectServer(projectAt(dir)!)
    if (!url)
      throw new Error(
        `no server serves ${dir}: \`workpad show <page>\` there starts its own, and the shared server is started outside the agents' sandboxes`,
      )
    return probe(url)
  }
  const shared = await sharedServer(machineServerFile())
  const at = recordedOrigin(machineServerFile())
  const slow = !shared && at && slowLookup(at, 'the shared server')
  if (slow) throw new Error(slow)
  if (!shared)
    throw new Error(
      `the shared server is not running${recordedOrigin(machineServerFile()) ? '' : ' (it has no record in the machine folder)'}: give a project's folder or a server's url`,
    )
  return { origin: shared.origin, base: null }
}

/** What a server at `url` is: the shared one (all its projects), or a project's, at its path. */
export async function probe(url: string): Promise<Target> {
  const clean = url.replace(/\/+$/, '')
  let health: { hub?: boolean; base?: string }
  if (!(await nameFound(clean)))
    throw new Error(slowLookup(clean) ?? `no workpad server answers at ${clean}: its name has no address`)
  try {
    const res = await fetch(`${clean}/api/wp/health`, { signal: AbortSignal.timeout(5000) })
    health = (await res.json()) as typeof health
  } catch (err) {
    throw new Error(`no workpad server answers at ${clean}: ${(err as Error).message}`)
  }
  const { origin, pathname } = new URL(clean)
  // a server of one project is the router too (hub), and says it is a project's by its `base`
  if (health.hub && typeof health.base !== 'string') return { origin: `${origin}${pathname === '/' ? '' : pathname}`, base: null }
  const base = typeof health.base === 'string' ? health.base : ''
  // the address up to the project's path is the server's
  const prefix = pathname.replace(/\/+$/, '')
  return { origin: `${origin}${prefix.endsWith(base) ? prefix.slice(0, prefix.length - base.length) : prefix}`, base }
}

const query = (q: Record<string, unknown>) => {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(q))
    if (v != null && v !== '' && !(Array.isArray(v) && !v.length))
      params.set(k, Array.isArray(v) ? v.join(',') : String(v))
  const s = params.toString()
  return s ? `?${s}` : ''
}

/**
 * A client whose calls go to the server `target` says, asked for at the first call, so that one
 * made before a server runs can start it then.
 */
export function client(
  target: () => Promise<Target>,
  options: Omit<ConnectOptions, 'url' | 'dir' | 'shared'> = {},
): Workpad {
  let at: Promise<Target> | null = null
  const where = () => (at ??= target().catch(err => ((at = null), Promise.reject(err))))
  const agent = options.agent !== undefined ? options.agent : (process.env.WORKPAD_AGENT ?? null)
  let known: ProjectInfo[] | null = null

  async function request<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, init)
    const text = await res.text()
    let body: unknown
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      throw new WorkpadError(`${url}: not JSON (${res.status})`, res.status)
    }
    if (!res.ok) throw new WorkpadError((body as { error?: string } | null)?.error ?? res.statusText, res.status)
    return body as T
  }

  async function projects(): Promise<ProjectInfo[]> {
    const t = await where()
    known = await request<ProjectInfo[]>(`${t.origin}${t.base ?? ''}/api/wp/projects`)
    return known
  }

  /** The project a call is about: the one connected to, else the one named (by its path, folder or name). */
  async function projectOf(name: string | undefined): Promise<ProjectInfo | null> {
    const t = await where()
    const all = known ?? (await projects())
    if (t.base !== null) return all[0] ?? null
    if (name == null) return null
    const found =
      all.find(p => p.base === name) ??
      all.find(p => p.dir === name) ??
      (await projects()).find(p => p.base === name || p.dir === name || p.label === name || p.name === name)
    if (!found) throw new Error(`the server serves no project ${name}: it serves ${all.map(p => p.base).join(', ')}`)
    return found
  }

  /** A project's own route. */
  const at_ = async (p: ProjectInfo, route: string) => `${(await where()).origin}${p.base}${route}`

  /** A list: of the project named or connected to, else of every project (the shared server puts them together). */
  async function list<T>(what: string, q: Record<string, unknown>, project?: string): Promise<T[]> {
    const p = await projectOf(project)
    const t = await where()
    return request<T[]>(`${p ? await at_(p, `/api/wp/${what}`) : `${t.origin}/api/wp/${what}`}${query(q)}`)
  }

  /** A route each project answers for its own: of the one named or connected to, else of each, put together. */
  async function each<T>(
    route: string,
    q: Record<string, unknown>,
    project?: string,
  ): Promise<(T & { project: string })[]> {
    const p = await projectOf(project)
    const ps = p ? [p] : (known ?? (await projects()))
    const all = await Promise.all(
      ps.map(async x =>
        (await request<T[]>(`${await at_(x, route)}${query(q)}`)).map(item => ({ ...item, project: x.base })),
      ),
    )
    return all.flat()
  }

  /** A project's token, for its writes: given, or read from its folder. */
  function tokenOf(p: ProjectInfo): string | null {
    const t = typeof options.token === 'function' ? options.token(p) : options.token
    if (t) return t
    try {
      return fs.readFileSync(path.join(p.dir, '.workpad', 'token'), 'utf8').trim()
    } catch {
      return null
    }
  }

  async function write<T>(project: string | undefined, route: string, body: Record<string, unknown>): Promise<T> {
    const p = await projectOf(project)
    if (!p) throw new Error(`name the project: the server serves ${(known ?? []).map(x => x.base).join(', ')}`)
    const token = tokenOf(p)
    return request<T>(await at_(p, route), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-workpad-token': token } : {}) },
      body: JSON.stringify({ ...body, ...(agent ? { agent } : {}) }),
    })
  }

  /** A form's page, name and project, from a ref: `page#name` (`#form:name` too), or the parts. */
  function parse(ref: FormRef): { project?: string; page: string; name: string } {
    if (typeof ref !== 'string') return ref
    const hash = ref.lastIndexOf('#')
    if (hash < 0) throw new Error(`a form is <page>#<name>: ${ref}`)
    return { page: ref.slice(0, hash), name: ref.slice(hash + 1).replace(/^form:/, '') }
  }

  async function formWrite<T>(action: string, ref: FormRef, extra: Record<string, unknown> = {}): Promise<T> {
    const f = parse(ref)
    return write<T>(f.project, `/api/wp/forms/${action}`, { page: f.page, forms: [f.name], ...extra })
  }

  async function* live(q: EventQuery & { project?: string; signal?: AbortSignal } = {}): AsyncGenerator<LiveEvent> {
    const { project, signal, ...filter } = q
    const p = await projectOf(project)
    const t = await where()
    let since = filter.since ?? null
    const stop = new AbortController()
    const onAbort = () => stop.abort()
    signal?.addEventListener('abort', onAbort)
    try {
      while (!stop.signal.aborted) {
        const url = `${p ? await at_(p, '/api/wp/stream') : `${t.origin}/api/wp/stream`}${query({ ...filter, since })}`
        let res: Response
        try {
          res = await fetch(url, { signal: stop.signal })
        } catch {
          if (stop.signal.aborted) return
          await new Promise(r => setTimeout(r, 1000))
          continue
        }
        if (!res.ok || !res.body) throw new WorkpadError(`${url}: ${res.status} ${res.statusText}`, res.status)
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        let buf = ''
        try {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buf += value
            let end
            while ((end = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, end)
              buf = buf.slice(end + 2)
              const data = /^data: (.*)$/m.exec(block)?.[1]
              if (!/^event: event$/m.test(block) || !data) continue
              const e = JSON.parse(data) as LiveEvent
              since = e.id
              yield e
            }
          }
        } catch {
          if (stop.signal.aborted) return
        } finally {
          reader.releaseLock()
        }
        // the connection dropped (a restart): again, from the last event it had
        if (!stop.signal.aborted) await new Promise(r => setTimeout(r, 1000))
      }
    } finally {
      signal?.removeEventListener('abort', onAbort)
      stop.abort()
    }
  }

  return {
    async url() {
      const t = await where()
      return `${t.origin}${t.base ?? ''}`
    },
    projects,
    pages: ({ project, ...q } = {}) => list<PageInfo>('pages', q, project),
    status: ({ project, ...q } = {}) => each<PageStatus>('/api/wp/status', q, project),
    forms: ({ project, ...q } = {}) => list<FormInfo>('forms', q, project),
    async form(ref) {
      const f = parse(ref)
      return (
        (await list<FormInfo>('forms', { page: f.page, name: f.name }, f.project)).find(x => x.page === f.page) ?? null
      )
    },
    chats: ({ project, ...q } = {}) => list<ChatInfo>('chats', q, project),
    async events({ project, ...q } = {}) {
      return (await each<WpEvent>('/api/wp/events', q, project)).map(e => ({ ...e, kind: kindOf(e) }))
    },
    live,
    subscriptions: ({ project, ...q } = {}) => list<SubscriptionInfo>('subscriptions', q, project),
    agents: ({ project } = {}) => list<AgentInfo>('agents', {}, project),
    listeners: ({ project, ...q } = {}) => each<Listener>('/api/wp/listeners', q, project),
    async anchors(page, { project } = {}) {
      const p = await projectOf(project)
      if (!p) throw new Error('name the project the page is in')
      // with the token: a file of the repository (`-/…`) is rendered only for it
      const token = tokenOf(p)
      return request<Anchor[]>(`${await at_(p, '/api/wp/anchors')}${query({ page })}`, {
        headers: token ? { 'x-workpad-token': token } : {},
      })
    },
    writePage: (page, markdown, { project } = {}) => write(project, '/api/wp/page', { page, markdown }),
    hold: (ref, reason) => formWrite<{ event: WpEvent }>('hold', ref, { reason }).then(r => r.event),
    release: ref => formWrite<{ event: WpEvent }>('release', ref).then(r => r.event),
    settle: ref => formWrite('settle', ref),
    async handled(events, { project } = {}) {
      const all = Array.isArray(events) ? events : [events]
      // by project: an event from the stream says whose it is
      const byProject = new Map<string | undefined, string[]>()
      for (const e of all) {
        const key = typeof e === 'string' ? project : (e.project ?? project)
        byProject.set(key, [...(byProject.get(key) ?? []), typeof e === 'string' ? e : e.id])
      }
      const out = { handled: [] as WpEvent[], already: [] as string[] }
      for (const [p, ids] of byProject) {
        const r = await write<{ handled: WpEvent[]; already: string[] }>(p, '/api/wp/handled', { ids })
        out.handled.push(...r.handled)
        out.already.push(...r.already)
      }
      return out
    },
  }
}
