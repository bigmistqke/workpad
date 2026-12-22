/**
 * The core's API routes onto the project's state.
 *
 * The API onto the project's state (state.ts, guide/api.md): the lists it answers with, the stream
 * of its log, the page an id names now, and its writes (a page, a move, a form's state, handled
 * events, an event the browser appends), each a route of the core's plugin (core.ts).
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Listener, PagesSource, WpEvent } from '../define.ts'
import {
  appendEvent,
  isEventId,
  readEvents,
  read as readLog,
  follow,
  handle as handleEvent,
  handledIds,
  subscriptions,
  SUBSCRIBE,
} from '../events.ts'
import {
  after,
  agentsOf,
  chatsOf,
  formsOf,
  live,
  matchesQuery,
  pageUrl,
  pagesOf,
  subscriptionsOf,
  type EventQuery,
  type LiveEvent,
  type ProjectInfo,
  type StateSource,
} from '../state.ts'
import { FormStateError, holdForms, releaseForms, settleForms } from '../formstate.ts'
import { MOVED, afterMove, currentId, movedTo } from '../moves.ts'
import { movePage } from '../move.ts'
import { removePage, type Removal } from '../remove.ts'
import { describeRoutes, pluginCommands, usage } from '../plugins.ts'
import { failure } from '../routes.ts'
import { SCROLL, refusal } from '../status.ts'
import { conversationsOf } from '../conversations.ts'
import type { SetUp } from '../document.ts'
import { inside, isRepoId } from '../site.ts'
import type { ApiList } from '../core.ts'
import type { ServerContext } from './context.ts'
import type { createRendering } from './rendering.ts'

/** How many of the browser's latest events the server knows by id, to answer a retried send with the first. */
const APPENDED_KEPT = 1000

export interface ProjectApiDeps {
  /** the entry of a shared server the project is in, and how the project is known in it */
  entry?: string
  label?: string
  /** pages rendered, their questions and status (rendering.ts) */
  rendering: Pick<ReturnType<typeof createRendering>, 'snapshot' | 'questionsOf' | 'status' | 'context'>
  /** the project's pages, the served files the log names among them (site.ts) */
  pages(events: WpEvent[]): PagesSource['pages']
  /** who listens on `page` (null: anywhere), each with its agent's name (listening.ts) */
  listenersFor(page: string | null): Listener[]
  /** the listeners of a page that moved go along (listening.ts) */
  moveListeners(from: string, to: string): void
  /** the plugins of the loaded config, set up (plugins.ts) */
  pluginHooks(): Promise<SetUp[]>
  /** how many tabs show page `id` itself (live.ts) */
  tabsOn(id: string): number
}

export function createProjectApi({ project, base, projectName, config }: ServerContext, deps: ProjectApiDeps) {
  const { rendering } = deps


  /** The pages below `only` (a page and those below it), as listed. */
  const listed = (only: string | null, events: WpEvent[]) =>
    deps.pages(events).filter(p => !only || p.id === only || p.id.startsWith(only + '/'))

  /** What the API's lists are made from, for the pages below `only`. */
  async function stateSource(only: string | null): Promise<StateSource> {
    const events = readEvents(project.eventsFile)
    const pages = listed(only, events)
    const statuses = (await rendering.snapshot(pages, events)).pages
    const { pages: renderer } = await config()
    const kept = (id: string) => {
      const p = pages.find(x => x.id === id)
      return p ? rendering.questionsOf(renderer, p.id, p.file) : null
    }
    return {
      base,
      statuses,
      events,
      details: id => kept(id)?.details ?? [],
      times: id => {
        const p = pages.find(x => x.id === id)
        const born = kept(id)?.born
        return p ? { born: born ?? p.mtime, modified: p.mtime } : null
      },
      listeners: deps.listenersFor(null),
    }
  }

  /** This project, as GET /api/wp/projects lists it. */
  const projectInfo = (): ProjectInfo => ({
    base,
    name: projectName(),
    label: deps.label ?? projectName(),
    dir: project.dir,
    entry: deps.entry ?? null,
  })

  const listOf = (q: Record<string, string>, key: string) => (q[key] ? q[key].split(',').filter(Boolean) : [])

  async function readList(what: ApiList, q: Record<string, string>): Promise<unknown[]> {
    if (what === 'projects') return [projectInfo()]
    const only = q.page || null
    if (what === 'subscriptions' || what === 'agents') {
      const events = readEvents(project.eventsFile)
      const under = (page: string) => !only || page === '' || page === only || page.startsWith(only + '/') || only.startsWith(page + '/')
      if (what === 'subscriptions')
        return subscriptionsOf({ base, events }).filter(x => under(x.page) && (!q.agent || x.agent === q.agent))
      return agentsOf({ base, events, listeners: deps.listenersFor(null) })
    }
    const source = await stateSource(only)
    if (what === 'pages') return pagesOf(source)
    if (what === 'chats') return chatsOf(source).filter(c => !q.chat || c.chat === q.chat)
    const states = listOf(q, 'state')
    const names = listOf(q, 'name')
    return formsOf(source).filter(f => (!states.length || states.includes(f.state)) && (!names.length || names.includes(f.name)))
  }

  function stream(asked: EventQuery, send: (event: LiveEvent) => void): () => void {
    const { events, end } = readLog(project.eventsFile)
    // on the page as it is now, and on along with it when it moves while it streams
    let q = asked.page ? { ...asked, page: nowId(asked.page, events) } : asked
    if (q.since) for (const e of after(events, q.since)) if (matchesQuery(e, q)) send(live(e, base))
    return follow(project.eventsFile, end, e => {
      if (e.type === MOVED && q.page) q = { ...q, page: afterMove(e, q.page) }
      if (matchesQuery(e, q)) send(live(e, base))
    })
  }

  /**
   * The page an id names now (moves.ts, currentId): the page at `id`, else the page that moved
   * away from it, wherever it went. A repository file's id and the server's own are as given.
   */
  function nowId(id: string, events: WpEvent[] = readEvents(project.eventsFile)): string {
    if (isRepoId(id) || id.startsWith('_/')) return id
    return currentId(events, id, x => fs.existsSync(path.join(project.pagesDir, `${x}.md`)))
  }

  /**
   * Where the address of a page that moved away points, while no page is there: the page's new
   * address. Null for any other.
   */
  function movedAddress(id: string): string | null {
    if (isRepoId(id) || id.startsWith('_/')) return null
    const to = movedTo(readEvents(project.eventsFile), id)
    if (!to || !fs.existsSync(path.join(project.pagesDir, `${to}.md`))) return null
    return pageUrl(base, to)
  }

  // The API's writes (core.ts): each needs the project's token, checked before it runs; `by` is
  // who writes (the body's `agent`)

  /** POST /api/wp/move: { from, to, agent? } → { from, to, event, follows }. The page's listeners go along. */
  function moveWrite(body: Record<string, unknown>, by: string | null) {
    const { from, to } = body
    if (typeof from !== 'string' || typeof to !== 'string') throw failure('from and to: the page and the id it moves to', 400)
    let moved: ReturnType<typeof movePage>
    try {
      moved = movePage(project, from, to, by)
    } catch (err) {
      throw failure((err as Error).message, 409)
    }
    deps.moveListeners(from, to)
    return moved
  }

  /**
   * POST /api/wp/archive and /destroy: { page } → { page, how, file, archive, events }, as `workpad
   * archive` and `destroy` do it (remove.ts). The page as it is now, when it moved.
   */
  async function removeWrite(how: Removal, body: Record<string, unknown>) {
    if (typeof body.page !== 'string' || !body.page) throw failure('page: the page to remove', 400)
    // its refusals carry their status (400, 404), as a failure does
    return removePage(project, nowId(body.page), how, async () => (await config()).plugins)
  }

  /** The names of forms in a body: `forms`, a list of names. */
  const formsIn_ = (b: Record<string, unknown>): string[] | null =>
    Array.isArray(b.forms) && b.forms.every(f => typeof f === 'string') ? (b.forms as string[]) : null

  /** POST /api/wp/forms/<hold|release|settle>: { page, forms, reason?, all?, agent? } */
  async function formWrite(action: 'hold' | 'release' | 'settle', body: Record<string, unknown>, by: string | null) {
    if (typeof body.page !== 'string') throw failure('page: the page the forms are on', 400)
    const p = (await rendering.status(body.page)).find(x => x.page === body.page)
    if (!p) throw failure(`no page ${body.page}`, 404)
    const forms = formsIn_(body)
    try {
      if (action === 'settle') {
        if (!forms && body.all !== true) throw failure('forms: the names to settle, or all: true', 400)
        const { event, forms: settled, skipped } = settleForms(project.eventsFile, p, forms ?? 'all', by)
        return { event, forms: settled, skipped }
      }
      if (!forms) throw failure('forms: a list of form names', 400)
      if (action === 'hold') {
        if (typeof body.reason !== 'string') throw failure('reason: why they are held', 400)
        return { event: holdForms(project.eventsFile, p, forms, body.reason, by) }
      }
      return { event: releaseForms(project.eventsFile, p, forms, by) }
    } catch (err) {
      if (err instanceof FormStateError) throw failure(err.message, err.status)
      throw err
    }
  }

  /** POST /api/wp/handled: { ids, agent? } → { handled, already } */
  function handledWrite(body: Record<string, unknown>, by: string | null) {
    const ids = body.ids
    if (!Array.isArray(ids) || !ids.every(i => typeof i === 'string')) throw failure('ids: a list of event ids', 400)
    const events = readEvents(project.eventsFile)
    const done = handledIds(events)
    const missing = ids.filter(id => !events.some(e => e.id === id))
    if (missing.length) throw failure(`no event ${missing.join(', ')} in the log`, 404)
    const handled = ids.filter(id => !done.has(id)).map(id => handleEvent(project.eventsFile, events.find(e => e.id === id)!, by))
    return { handled, already: ids.filter(id => done.has(id)) }
  }

  /** POST /api/wp/page: { page, markdown, agent? } → { page, file, url, created }. A page made is its writer's (subscribed). */
  function pageWrite(body: Record<string, unknown>, by: string | null) {
    const { page: id, markdown } = body
    if (typeof markdown !== 'string') throw failure('markdown: the page as text', 400)
    const name = typeof id === 'string' ? id.replace(/\.md$/, '').replace(/^\/+|\/+$/g, '') : ''
    const file = name && !name.split('/').some(part => !part || part === '.' || part === '..' || part === '-' || part === '_')
      ? inside(project.pagesDir, `${name}.md`, project.dir)
      : null
    if (!file) throw failure('page: a page name like plan or task/plan', 400)
    const created = !fs.existsSync(file)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, markdown)
    if (created && by && !subscriptions(readEvents(project.eventsFile)).some(e => e.page === name && e.by === by))
      appendEvent(project.eventsFile, { page: name, type: SUBSCRIBE, data: { own: true } }, 'cli', by)
    return { page: name, file, url: pageUrl(base, name), created }
  }

  /** How to write pages here, as markdown: the pages' own docs, then each plugin's. */
  async function docs() {
    const { pages, errors } = await config()
    // what each plugin declares: its routes (for an agent that wants to call them) and commands
    const plugins = await Promise.all(
      (await deps.pluginHooks()).map(async h => ({
        name: h.name,
        error: h.error?.message ?? null,
        docs: h.plugin.docs ? await h.plugin.docs() : null,
        // the blocks it brings, and whether any is on the menu: `workpad docs <block>` finds it by them
        blocks: Object.keys(h.plugin.blocks ?? {}),
        menu: Object.values(h.plugin.blocks ?? {}).some(b => b?.menu),
        routes: describeRoutes(h.table),
        commands: pluginCommands(h.plugin).map(c => ({
          name: c.name,
          usage: usage(c.command),
          description: c.command.description,
        })),
        events: Object.entries(h.plugin.events ?? {}).map(([type, spec]) => ({
          type,
          handOut: !!spec?.handOut,
          description: spec?.description ?? '',
        })),
      })),
    )
    return { errors: errors.map(e => (e as Error).message), pages: pages?.docs(rendering.context()) ?? null, plugins }
  }

  /** The status of the pages below `only`, and their chats with messages (src/conversations.ts), from one snapshot. */
  const conversations = async (only: string | null) => {
    const source = await stateSource(only)
    return { statuses: source.statuses, chats: conversationsOf(source) }
  }


  /**
   * what the browser appended lately, by id: a send it retries is answered with what it got. From
   * the log at the start, so a retry that comes after a restart (the first try got in, its answer
   * didn't get out) is no second answer either.
   */
  const appended = new Map<string, WpEvent>(
    readEvents(project.eventsFile)
      .filter(e => !e.from)
      .slice(-APPENDED_KEPT)
      .map(e => [e.id, e]),
  )


  async function append(body: Record<string, unknown>) {
    if (!body.type) throw failure('event type required', 400)
    // the browser sends it again when it heard nothing back: appended once, the same answer twice
    const again = isEventId(body.id) ? appended.get(body.id) : undefined
    if (again) return again
    // an event without the data its type requires shows nowhere (a chat message with no text)
    const refused = refusal(body.type as string, body.data as Record<string, unknown>, (await config()).requires)
    if (refused) throw failure(refused, 400)
    const event = appendEvent(project.eventsFile, body as Parameters<typeof appendEvent>[1])
    appended.set(event.id, event)
    if (appended.size > APPENDED_KEPT) appended.delete(appended.keys().next().value!)
    return event
  }

  /**
   * POST /api/wp/append: { page, type, data, agent, session? } → the event as appended, as `workpad
   * append` writes it: the agent's (`from: cli`, by `agent`), so it reads as the agent's on the page
   * and a wait of the agent's leaves it out. For an agent whose commands don't run on this machine
   * (another machine's shared server relaying its reply, remote-relay.ts). Only on a page that exists.
   */
  async function agentAppend(body: Record<string, unknown>, by: string | null) {
    const { page, type, session } = body
    if (!by) throw failure('agent: who writes it', 400)
    if (typeof page !== 'string' || !page || isRepoId(page) || page.startsWith('_/'))
      throw failure('page: a page id', 400)
    if (typeof type !== 'string' || !type) throw failure('event type required', 400)
    const data = (typeof body.data === 'object' && body.data !== null && !Array.isArray(body.data) ? body.data : {}) as Record<
      string,
      unknown
    >
    const id = nowId(page)
    if (!fs.existsSync(path.join(project.pagesDir, `${id}.md`))) throw failure(`no page ${page}`, 404)
    const refused = refusal(type, data, (await config()).requires)
    if (refused) throw failure(refused, 400)
    return appendEvent(project.eventsFile, { page: id, type, data }, 'cli', by, typeof session === 'string' ? session : null)
  }

  function scroll(id: string, to: string) {
    // in the log, so a tab that isn't connected now (a server restarting, a background tab whose
    // browser holds its timers) still scrolls there once it is back; a page loaded later doesn't
    // (see the runtime)
    appendEvent(project.eventsFile, { page: id, type: SCROLL, data: { to } }, 'cli')
    return { tabs: deps.tabsOn(id) }
  }

  return {
    stateSource,
    conversations,
    readList,
    stream,
    nowId,
    movedAddress,
    moveWrite,
    removeWrite,
    formWrite,
    handledWrite,
    pageWrite,
    docs,
    append,
    agentAppend,
    scroll,
  }
}
