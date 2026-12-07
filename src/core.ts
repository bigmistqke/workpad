// The core's own plugin, `workpad`: its routes are at /api/workpad/…, written as any plugin's are,
// (req, ctx) => Response, with what any plugin's route gets (RouteContext). It is loaded apart from
// the project's config (server.ts), so a config that fails to load still has it, and the tabs hear
// the fix.
//
// What a route needs of the running server beyond its context (the project's state, its renders,
// who listens) it asks through `Core`, which the server hands the plugin when it makes it. The
// routes here say what each answers and check what it is asked; the server keeps the state.
//
//   GET  /api/workpad/live                      a page's live channel, a WebSocket (live.ts)
//   GET  /api/workpad/projects | pages | forms | chats | subscriptions | agents   the lists (state.ts)
//   GET  /api/workpad/events                    the log: ?page, type, kind, since; ?cursor for a tab's
//   GET  /api/workpad/status | listeners | attention | channels | stamps | handed-out | docs
//   POST /api/workpad/markdown                  readers' messages as HTML
//   GET  /api/workpad/page | render | anchors   a page as stored, rendered, its anchors (?page=<id>)
//   POST /api/workpad/render                    a source rendered as a page would be: { page, source }
//   POST /api/workpad/blocks | messages         markdown with blocks; the agent's chat messages
//
// Every route here is open (`auth: false`): pages, their events and what waits on them are readable
// without the project's token, as the browser's own writes are.
import type { AttentionItem, Listener, PageStatus, Plugin, PluginRoute, StoredPage, WpEvent } from './define.ts'
import { route, failure } from './routes.ts'
import { live } from './live.ts'
import { handledIds, matches, namesOf, parseLines, read as readLog } from './events.ts'
import { after, matchesQuery } from './state.ts'
import { agentLabel, receivers } from './status.ts'
import { MOVED } from './moves.ts'
import { anchorsOf } from './anchors.ts'
import { isRepoId } from './site.ts'
import crypto from 'node:crypto'

/** The plugin's name, and the prefix of its routes: /api/workpad/… */
export const CORE_PLUGIN = 'workpad'

/** The lists the API answers with, by the path they are at: GET /api/workpad/<what>. */
export const API_LISTS = ['projects', 'pages', 'forms', 'chats', 'subscriptions', 'agents'] as const
export type ApiList = (typeof API_LISTS)[number]

/** What the core's plugin asks of the server beyond a route's context. */
export interface Core {
  /** the project's log */
  eventsFile: string
  /** the page an id names now: the page at `id`, else the one that moved away from it (moves.ts) */
  nowId(id: string, log?: WpEvent[]): string
  /** what waits for the reader on page `id`, as its tabs are sent it */
  attention(id: string): Promise<{ items: AttentionItem[]; upTo: string | null }>
  /** what is open on each page (or on `page` and below) */
  status(page: string | null): Promise<PageStatus[]>
  /** who listens on `page` (null: anywhere), each with the name its agent gave itself */
  listeners(page: string | null): Listener[]
  /** a list of the API (state.ts), filtered by the query */
  read(what: ApiList, query: Record<string, string>): Promise<unknown[]>
  /** the agents' channels open now: whose session, and whether a ping confirmed it */
  channels(): { session: string; confirmed: boolean }[]
  /** the plugins' event types handed to an agent */
  handedOut(): Promise<string[]>
  /** what the browser runs and how it looks, as two stamps */
  stamps(): { code: string; style: string }
  /** how to write pages here: the pages' own docs, then each plugin's */
  docs(): Promise<unknown>
  /** readers' messages (comments, chat) written in markdown, as HTML */
  markdown(texts: string[]): Promise<{ html: string[]; styles: string[] }>
  /** page `id` as stored; a failure (404) when there is none */
  page(id: string): Promise<StoredPage>
  /**
   * Page `id` rendered, with its notices, its file's time and its frontmatter; a failure (404) when
   * there is none. With `source`: that source rendered as the page would be, before its file holds it.
   */
  render(id: string, source?: string): Promise<Record<string, unknown> & { html: unknown }>
  /** markdown a plugin's client puts in what it draws, rendered with every block as on page `id` */
  blocks(id: string, texts: string[]): Promise<unknown>
  /** the agent's chat messages `ids`, each as a small page; '' for an id that is no message of the agent's */
  messages(ids: string[]): Promise<unknown>
}

/** What became of an event, which later events say: who received it, its writer's name, handled. */
type Marks = Pick<WpEvent, 'received' | 'receivedBy' | 'byName' | 'handled'>

/** Each event with its marks as the log `log` says them: received by a wait, handled by the agent (status.ts). */
function marked(log: WpEvent[], names = namesOf(log)) {
  const received = receivers(log)
  const handled = handledIds(log)
  return (e: WpEvent): WpEvent => {
    const by = received.get(e.id)
    return {
      ...e,
      ...(received.has(e.id) && { received: true }),
      // who, as the page says it ("received by …")
      ...(by && { receivedBy: agentLabel(by, names) }),
      // who wrote it, by name: a chat shows each agent as itself (plugins/chat/authors.ts)
      ...(e.by && names.has(e.by) && { byName: names.get(e.by) }),
      ...(handled.has(e.id) && { handled: true }),
    }
  }
}

/** An event's marks alone, always in one order, so two can be compared as JSON. */
const marksOf = (e: WpEvent): Marks => ({
  received: e.received,
  receivedBy: e.receivedBy,
  byName: e.byName,
  handled: e.handled,
})

/** The query of a request, each name once. */
const queryOf = (req: Request): Record<string, string> => Object.fromEntries(new URL(req.url).searchParams)

/**
 * A route of the core's, open without the token, answering JSON: what `fn` returns (a Response as it
 * is), or `{ error }` with the status of what it throws (`failure`), else 500.
 */
function open(description: string, fn: (req: Request, query: Record<string, string>) => unknown): PluginRoute {
  return route({ description, auth: false }, async req => {
    try {
      const out = await fn(req, queryOf(req))
      return out instanceof Response ? out : Response.json(out)
    } catch (err) {
      const e = err as { status?: number; message?: string } | null
      if (!e?.status) console.error(err)
      return Response.json({ error: e?.message ?? String(err) }, { status: e?.status ?? 500 })
    }
  })
}

/** A request's body: a JSON object, or a failure that says what is wrong with it. */
export async function bodyOf(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > 1e6) throw failure('body too large', 413)
  let body: unknown
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    throw failure('the body is not JSON', 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw failure('the body must be a JSON object', 400)
  return body as Record<string, unknown>
}

/**
 * GET /api/workpad/events: the log's events that match the query (`page`, `exact`; `type` and
 * `kind` may be several, comma-separated, state.ts). With `cursor`, a tab's: what came after it.
 */
function events(core: Core, q: Record<string, string>) {
  const { events: log, text } = readLog(core.eventsFile)
  // an old id of a page that moved: the page it is now
  if (q.page) q.page = core.nowId(q.page, log)
  const wanted = (e: WpEvent) => matches(e, { ...q, type: null }) && matchesQuery(e, q)
  if (q.cursor === undefined) {
    // the marks as the events after `since` make them; the names as the whole log gives them
    const all = after(log, q.since)
    return all.filter(wanted).map(marked(all, namesOf(log)))
  }
  // A tab's events (the runtime): `cursor` says how far the log was when it last loaded them
  // ('' at first: none), and what comes back is what came after: the new events, and the marks
  // of the earlier ones that changed meanwhile (the new events made them; see marked). Whole
  // (`full`) when the log up to there is no longer what it was (an event edited or taken out:
  // the cursor holds its length and a hash of it), or a page moved (its earlier events are on
  // another page now).
  const cursorOf = (upTo: string) => `${upTo.length}:${crypto.createHash('sha1').update(upTo).digest('hex').slice(0, 16)}`
  const length = Number(q.cursor.slice(0, q.cursor.indexOf(':')))
  const seen = q.cursor.includes(':') && length <= text.length ? text.slice(0, length) : null
  const at = seen !== null && cursorOf(seen) === q.cursor ? parseLines(seen).length : -1
  const fresh = log.slice(at)
  const cursor = cursorOf(text)
  if (at < 0 || fresh.some(e => e.type === MOVED)) return { full: true, events: log.filter(wanted).map(marked(log)), cursor }
  const before = log.slice(0, at).filter(wanted)
  const [then, now] = [before.map(marked(log.slice(0, at))), before.map(marked(log))]
  const marks: Record<string, Marks> = {}
  for (let i = 0; i < now.length; i++) {
    const m = marksOf(now[i]!)
    if (JSON.stringify(m) !== JSON.stringify(marksOf(then[i]!))) marks[now[i]!.id] = m
  }
  return { events: fresh.filter(wanted).map(marked(log)), marks, cursor }
}

/** The core's plugin, with what it asks of the server. */
export function workpadPlugin(core: Core): Plugin {
  const lists = Object.fromEntries(
    API_LISTS.map(what => [`GET /${what}`, open(`the API's ${what} (state.ts), filtered by the query`, (_, q) => core.read(what, q))]),
  )
  return {
    name: CORE_PLUGIN,
    setup: () => ({
      routes: {
        'GET /live': route(
          {
            description: "a page's live channel: a WebSocket that says what changed (?page=<id>, &dir for a list of pages)",
            // pages and their events are readable without the token; a WebSocket's origin is checked always
            auth: false,
          },
          (req, ctx) => live(req, ctx, core),
        ),
        ...lists,
        'GET /events': open('the log: its events that match ?page, type, kind, since; with ?cursor, what came after it', (_, q) =>
          events(core, q),
        ),
        'GET /status': open('what is open on each page (?page: that page and below)', (_, q) => core.status(q.page || null)),
        'GET /listeners': open('who listens (?page: on that page)', (_, q) => core.listeners(q.page ?? null)),
        // what waits for the reader on a page, as its tabs are sent it (`attention` on the live channel)
        'GET /attention': open('what waits for the reader on ?page, as its tabs are sent it', (_, q) =>
          core.attention(core.nowId(q.page ?? '')),
        ),
        // the channels open now, for `workpad claude doctor`: whose session, and whether a ping confirmed it
        'GET /channels': open("the agents' channels open now: whose session, and whether a ping confirmed it", () => core.channels()),
        'GET /stamps': open('what the browser runs and how it looks, as two stamps (code, style)', () => core.stamps()),
        // the plugins' event types handed to an agent, as this server counts them in its status: a
        // hand-out that runs for long (a channel) takes them from here too (liveForAgent in cli.ts)
        'GET /handed-out': open("the plugins' event types handed to an agent", () => core.handedOut()),
        'GET /docs': open('how to write pages here: the pages\' own docs, then each plugin\'s', () => core.docs()),
        // messages (comments, chat) written in markdown, as HTML: { texts } → { html, styles }
        'POST /markdown': open("readers' messages written in markdown, as HTML: { texts } → { html, styles }", async req => {
          const { texts } = await bodyOf(req)
          if (!Array.isArray(texts)) throw failure('texts: an array of strings', 400)
          return core.markdown(texts.map(t => String(t ?? '')))
        }),
        'GET /page': open('page ?page=<id> as stored', (_, q) => core.page(q.page ?? '')),
        'GET /render': open('page ?page=<id> rendered: its HTML, islands, styles, notices, mtime and frontmatter', (_, q) =>
          core.render(q.page ?? ''),
        ),
        // a page's source rendered as page `page` would be, before its file holds it (`workpad new
        // --file` checks it so): { page, source } → what GET /render answers
        'POST /render': open('a source rendered as page `page` would be, before its file holds it: { page, source }', async req => {
          const { page: id, source } = await bodyOf(req)
          if (typeof id !== 'string' || !id || isRepoId(id) || typeof source !== 'string')
            throw failure('page and source required', 400)
          return core.render(id, source)
        }),
        'GET /anchors': open("the anchors of page ?page=<id>: its headings', forms' and blocks' places", async (_, q) =>
          anchorsOf(String((await core.render(q.page ?? '')).html)),
        ),
        // markdown a plugin's client puts in what it draws (Api.blocks), rendered with every block as
        // on the page: { page, texts } → { html, islands, styles, problems }, `problems` what is wrong
        // in each text, as a page's render says (a command checks markdown with it before it writes)
        'POST /blocks': open('markdown rendered with every block as on page `page`: { page, texts } → { html, islands, styles, problems }', async req => {
          const { page: id, texts } = await bodyOf(req)
          if (typeof id !== 'string' || !Array.isArray(texts)) throw failure('page: a page id; texts: an array of strings', 400)
          return core.blocks(id, texts.map(t => String(t ?? '')))
        }),
        // the agent's chat messages, by id, each as a small page (Pages.agentMessage); '' for an id
        // that is no message of the agent's
        'POST /messages': open("the agent's chat messages, by id, each as a small page: { ids } → { html, islands, styles }", async req => {
          const { ids } = await bodyOf(req)
          if (!Array.isArray(ids)) throw failure('ids: an array of event ids', 400)
          return core.messages(ids.map(String))
        }),
      },
    }),
  }
}
