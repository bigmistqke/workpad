/**
 * The core's own plugin: its routes, written as any plugin's are.
 *
 * The core's own plugin, `wp`: its routes are at /api/wp/…, written as any plugin's are,
 * (req, ctx) => Response, with what any plugin's route gets (RouteContext). It is loaded apart from
 * the project's config (server.ts), so a config that fails to load still has it, and the tabs hear
 * the fix.
 *
 * What a route needs of the running server beyond its context (the project's state, its renders,
 * who listens) it asks through `Core`, which the server hands the plugin when it makes it. The
 * routes here say what each answers and check what it is asked; the server keeps the state.
 *
 *   GET  /api/wp/live                      a page's live channel, a WebSocket (live.ts)
 *   GET  /api/wp/projects | pads | forms | chats | subscriptions | agents   the lists (state.ts)
 *   GET  /api/wp/events                    the log: ?pad, type, kind, since; ?cursor for a tab's
 *   GET  /api/wp/status | listeners | followers | attention | channels | stamps | handed-out | docs
 *   POST /api/wp/markdown                  readers' messages as HTML
 *   GET  /api/wp/pad | render | anchors    a page as stored, rendered, its anchors (?pad=<id>)
 *   POST /api/wp/render                    a source rendered as a pad would be: { pad, source }
 *   POST /api/wp/blocks | messages         markdown with blocks; the agent's chat messages
 *   POST /api/wp/events | scroll | created  the browser's events, what tabs are told
 *   POST /api/wp/trace                     a tab's scroll moves, for `workpad trace` (trace.ts)
 *   POST /api/wp/forms/hold | release | settle, handled, append, pad, move, archive, destroy, ping   the writes (the token)
 *   GET  /api/wp/stream | listen | channel  held connections, as server-sent events: the log as
 *                                               it grows, a listener, an agent's channel (the token)
 *
 * The writes need the project's token, and so do an agent's channel and its pings: a channel
 * confirmed hears the reader's answers. Every other route is open (`auth: false`): pages, their
 * events and what waits on them are readable without it, as the browser's own events are written.
 * A held listener or channel is never another site's (`sameSite`), though it is a GET.
 */
import type {
  AttentionItem,
  Follower,
  Listener,
  PadStatus,
  Plugin,
  PluginRoute,
  RouteContext,
  StoredPad,
  WpEvent,
} from './define.ts'
import { bodyText, route, failure } from './routes.ts'
import { live } from './live.ts'
import { handledIds, matches, namesOf, parseLines, read as readLog } from './events.ts'
import { after, matchesQuery, type EventQuery, type LiveEvent } from './state.ts'
import { heldStream, listenerOf } from './listeners.ts'
import { agentLabel, receivers } from './status.ts'
import { MOVED } from './moves.ts'
import { anchorsOf } from './anchors.ts'
import { isRepoId } from './site.ts'
import { REPO_TOKEN_NEEDED } from './plugins.ts'
import crypto from 'node:crypto'
import { appendTrace } from './trace.ts'

/** The plugin's name, and the prefix of its routes: /api/wp/… */
export const CORE_PLUGIN = 'wp'

/** The lists the API answers with, by the path they are at: GET /api/wp/<what>. */
export const API_LISTS = ['projects', 'pads', 'forms', 'chats', 'subscriptions', 'agents'] as const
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
  status(page: string | null): Promise<PadStatus[]>
  /** who listens on `page` (null: anywhere), each with the name its agent gave itself */
  listeners(page: string | null): Listener[]
  /** the agents that follow `page` (hear its answers), each with the name it gave itself */
  followers(page: string): Promise<Follower[]>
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
  page(id: string): Promise<StoredPad>
  /**
   * Page `id` rendered, with its notices, its file's time and its frontmatter; a failure (404) when
   * there is none. With `source`: that source rendered as the page would be, before its file holds it.
   */
  render(id: string, source?: string): Promise<Record<string, unknown> & { html: unknown }>
  /** markdown a plugin's client puts in what it draws, rendered with every block as on page `id` */
  blocks(id: string, texts: string[]): Promise<unknown>
  /** the agent's chat messages `ids`, each as a small page; '' for an id that is no message of the agent's */
  messages(ids: string[]): Promise<unknown>
  /** append the browser's event (`id`: its own, so a send it retries is appended once) */
  append(body: Record<string, unknown>): Promise<WpEvent>
  /** have the tabs on page `id` scroll to `to`: how many show it */
  scroll(id: string, to: string): { tabs: number }
  /** tell the tabs on other pages that page `id` was made: how many were told */
  created(id: string): Promise<{ tabs: number }>
  /** an agent's channels pinged ({ session }), or a ping confirmed ({ code }); its role ({ role, values }) */
  ping(body: Record<string, unknown>): Promise<unknown>
  /** the API's writes, by who writes (`by`, the body's `agent`); each throws a failure with why */
  forms(action: 'hold' | 'release' | 'settle', body: Record<string, unknown>, by: string | null): Promise<unknown>
  handled(body: Record<string, unknown>, by: string | null): unknown
  /** an agent's event, as `workpad append` writes it: { pad, type, data, session? } */
  agentAppend(body: Record<string, unknown>, by: string | null): Promise<WpEvent>
  writePage(body: Record<string, unknown>, by: string | null): unknown
  move(body: Record<string, unknown>, by: string | null): unknown
  /** archive or destroy a page, as `workpad archive` and `destroy` do (remove.ts) */
  remove(how: 'archive' | 'destroy', body: Record<string, unknown>): Promise<unknown>
  /** the path the project is served under: '' on its own port, `/rg/develop` under the shared server */
  base: string
  /** keep a held connection's `end` until the function it gives is called: the server stopping ends it */
  hold(end: () => void): () => void
  /** follow the log: each new event that matches `query` to `send`, those after `query.since` first */
  stream(query: EventQuery, send: (event: LiveEvent) => void): () => void
  /** hold a listener (`workpad listen`) until the function it gives is called */
  listen(listener: Listener): () => void
  /** hold `listener` on each page no one follows; `onPages` told them as they change */
  unfollowed(listener: Listener, onPages: (pages: string[]) => void): () => void
  /** an agent's channel, `id`, of `session`, open until the function it gives is called */
  channel(id: string, session: string, confirmed: boolean, send: (event: string, data?: unknown) => void): () => void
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

/**
 * A page id that names one of the project's own files (`-/…`): refused without the token, which the
 * repository asks as its address (/-/) does. A page needs none.
 */
const readable = (id: string | undefined, ctx: RouteContext): string => {
  if (id && isRepoId(id) && !ctx.authorized) throw failure(REPO_TOKEN_NEEDED, 403)
  return id ?? ''
}

/** The query of a request, each name once. */
const queryOf = (req: Request): Record<string, string> => Object.fromEntries(new URL(req.url).searchParams)

/**
 * A route of the core's, open without the token, answering JSON: what `fn` returns (a Response as it
 * is), or `{ error }` with the status of what it throws (`failure`), else 500.
 */
function open(
  description: string,
  fn: (req: Request, query: Record<string, string>, ctx: RouteContext) => unknown,
): PluginRoute {
  return route({ description, auth: false }, async (req, ctx) => {
    try {
      const out = await fn(req, queryOf(req), ctx)
      return out instanceof Response ? out : Response.json(out)
    } catch (err) {
      const e = err as { status?: number; message?: string } | null
      if (!e?.status) console.error(err)
      return Response.json({ error: e?.message ?? String(err) }, { status: e?.status ?? 500 })
    }
  })
}

/**
 * A write of the API: it needs the project's token (checked before it runs, as every plugin route's
 * is); `fn` gets its JSON body and who writes it (the body's `agent`).
 */
function write(description: string, fn: (body: Record<string, unknown>, by: string | null) => unknown): PluginRoute {
  const answer = open(description, async req => {
    const body = await bodyOf(req)
    return fn(body, typeof body.agent === 'string' && body.agent ? body.agent : null)
  })
  return Object.assign(answer, { auth: true })
}

/** A request's body: a JSON object, or a failure that says what is wrong with it. */
export async function bodyOf(req: Request): Promise<Record<string, unknown>> {
  const text = await bodyText(req)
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
 * GET /api/wp/events: the log's events that match the query (`pad`, `exact`; `type` and
 * `kind` may be several, comma-separated, state.ts). With `cursor`, a tab's: what came after it.
 */
function events(core: Core, q: Record<string, string>) {
  const { events: log, text } = readLog(core.eventsFile)
  // an old id of a page that moved: the page it is now
  if (q.pad) q.pad = core.nowId(q.pad, log)
  const wanted = (e: WpEvent) => matches(e, { page: q.pad, exact: Boolean(q.exact) }) && matchesQuery(e, q)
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
  const cursorOf = (upTo: string) =>
    `${upTo.length}:${crypto.createHash('sha1').update(upTo).digest('hex').slice(0, 16)}`
  const length = Number(q.cursor.slice(0, q.cursor.indexOf(':')))
  const seen = q.cursor.includes(':') && length <= text.length ? text.slice(0, length) : null
  const at = seen !== null && cursorOf(seen) === q.cursor ? parseLines(seen).length : -1
  const fresh = log.slice(at)
  const cursor = cursorOf(text)
  if (at < 0 || fresh.some(e => e.type === MOVED))
    return { full: true, events: log.filter(wanted).map(marked(log)), cursor }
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
    API_LISTS.map(what => [
      `GET /${what}`,
      open(`the API's ${what} (state.ts), filtered by the query`, (_, q) => core.read(what, q)),
    ]),
  )
  return {
    name: CORE_PLUGIN,
    setup: () => ({
      routes: {
        'GET /live': route(
          {
            description:
              "a pad's live channel: a WebSocket that says what changed (?pad=<id>, &dir for a list of pads)",
            // pages and their events are readable without the token; a WebSocket's origin is checked always
            auth: false,
          },
          (req, ctx) => live(req, ctx, core),
        ),
        ...lists,
        'GET /events': open(
          'the log: its events that match ?pad, type, kind, since; with ?cursor, what came after it',
          (_, q) => events(core, q),
        ),
        'GET /status': open('what is open on each pad (?pad: that pad and below)', (_, q) =>
          core.status(q.pad || null),
        ),
        'GET /listeners': open('who listens (?pad: on that pad)', (_, q) => core.listeners(q.pad ?? null)),
        'GET /followers': open('the agents that follow ?pad (hear its answers), listening or not', (_, q) =>
          core.followers(core.nowId(q.pad ?? '')),
        ),
        // what waits for the reader on a page, as its tabs are sent it (`attention` on the live channel)
        'GET /attention': open('what waits for the reader on ?pad, as its tabs are sent it', (_, q) =>
          core.attention(core.nowId(q.pad ?? '')),
        ),
        // the channels open now, for `workpad claude doctor`: whose session, and whether a ping confirmed it
        'GET /channels': open("the agents' channels open now: whose session, and whether a ping confirmed it", () =>
          core.channels(),
        ),
        'GET /stamps': open('what the browser runs and how it looks, as two stamps (code, style)', () => core.stamps()),
        // the plugins' event types handed to an agent, as this server counts them in its status: a
        // hand-out that runs for long (a channel) takes them from here too (liveForAgent in cli.ts)
        'GET /handed-out': open("the plugins' event types handed to an agent", () => core.handedOut()),
        'GET /docs': open("how to write pads here: the pads' own docs, then each plugin's", () => core.docs()),
        // messages (comments, chat) written in markdown, as HTML: { texts } → { html, styles }
        'POST /markdown': open(
          "readers' messages written in markdown, as HTML: { texts } → { html, styles }",
          async req => {
            const { texts } = await bodyOf(req)
            if (!Array.isArray(texts)) throw failure('texts: an array of strings', 400)
            return core.markdown(texts.map(t => String(t ?? '')))
          },
        ),
        'GET /pad': open('pad ?pad=<id> as stored', (_, q, ctx) => core.page(readable(q.pad, ctx))),
        'GET /render': open(
          'pad ?pad=<id> rendered: its HTML, islands, styles, notices, mtime and frontmatter',
          (_, q, ctx) => core.render(readable(q.pad, ctx)),
        ),
        // a page's source rendered as page `page` would be, before its file holds it (`workpad new
        // --file` checks it so): { pad, source } → what GET /render answers
        'POST /render': open(
          'a source rendered as pad `pad` would be, before its file holds it: { pad, source }',
          async req => {
            const { pad: id, source } = await bodyOf(req)
            if (typeof id !== 'string' || !id || isRepoId(id) || typeof source !== 'string')
              throw failure('pad and source required', 400)
            return core.render(id, source)
          },
        ),
        'GET /anchors': open("the anchors of pad ?pad=<id>: its headings', forms' and blocks' places", async (_, q, ctx) =>
          anchorsOf(String((await core.render(readable(q.pad, ctx))).html)),
        ),
        // markdown a plugin's client puts in what it draws (Api.blocks), rendered with every block as
        // on the page: { pad, texts } → { html, islands, styles, problems }, `problems` what is wrong
        // in each text, as a page's render says (a command checks markdown with it before it writes)
        'POST /blocks': open(
          'markdown rendered with every block as on pad `pad`: { pad, texts } → { html, islands, styles, problems }',
          async req => {
            const { pad: id, texts } = await bodyOf(req)
            if (typeof id !== 'string' || !Array.isArray(texts))
              throw failure('pad: a pad id; texts: an array of strings', 400)
            return core.blocks(
              id,
              texts.map(t => String(t ?? '')),
            )
          },
        ),
        // the agent's chat messages, by id, each as a small page (Pages.agentMessage); '' for an id
        // that is no message of the agent's
        'POST /messages': open(
          "the agent's chat messages, by id, each as a small pad: { ids } → { html, islands, styles }",
          async req => {
            const { ids } = await bodyOf(req)
            if (!Array.isArray(ids)) throw failure('ids: an array of event ids', 400)
            return core.messages(ids.map(String))
          },
        ),
        // what the browser writes, open as the pages are: an event appended once, though sent again
        'POST /events': open('append an event: { type, pad, data, id? } → the event as appended', async req =>
          core.append(await bodyOf(req)),
        ),
        // an agent shows the reader a place on a page: every tab with it open scrolls there
        // ({ pad, to }: a heading's text, a form's name or any text) → { tabs }
        // a tab's scroll moves, as it recorded them (src/client/trace.ts), kept per pad for `workpad
        // trace`: open as the browser's events are, and sent by sendBeacon as the tab goes
        'POST /trace': open("a tab's scroll moves, kept for `workpad trace`: { pad, tab, ua, records } → { kept }", async (req, _, ctx) => ({
          kept: appendTrace(ctx.project.wp, await bodyOf(req)),
        })),
        'POST /scroll': open('the tabs on pad `pad` scroll to `to`: { pad, to } → { tabs }', async req => {
          const { pad: id, to } = await bodyOf(req)
          if (typeof id !== 'string' || typeof to !== 'string' || !to.trim()) throw failure('pad and to required', 400)
          return core.scroll(id, to)
        }),
        // a page was made (`workpad new`): the tabs open on other pages say so, with its title. A
        // message to the open tabs, not kept. { pad } → { tabs }
        'POST /created': open(
          'pad `pad` was made: the tabs on other pads say so: { pad } → { tabs }',
          async req => {
            const { pad: id } = await bodyOf(req)
            if (typeof id !== 'string' || !id || isRepoId(id)) throw failure('pad required', 400)
            return core.created(id)
          },
        ),
        // the project's token: a confirmed channel hears the reader's answers, so no other process
        // of the machine pings or confirms one
        'POST /ping': Object.assign(
          open(
            "ping a session's channels ({ session }), or confirm a ping ({ code }); { role, values } sets the agent's role",
            async req => core.ping(await bodyOf(req)),
          ),
          { auth: true },
        ),
        // the API's writes: the project's token
        ...Object.fromEntries(
          (['hold', 'release', 'settle'] as const).map(action => [
            `POST /forms/${action}`,
            write(`${action} forms: { pad, forms, reason?, all?, agent? }`, (body, by) =>
              core.forms(action, body, by),
            ),
          ]),
        ),
        'POST /handled': write('mark events handled: { ids, agent? } → { handled, already }', (body, by) =>
          core.handled(body, by),
        ),
        // what `workpad append` writes, for an agent whose commands run on another machine (its
        // shared server relays the reply): the agent's own, by `agent`
        'POST /append': write(
          "append an agent's event, as `workpad append` does: { pad, type, data, agent, session? } → the event",
          (body, by) => core.agentAppend(body, by),
        ),
        'POST /pad': write('write a pad: { pad, markdown, agent? } → { pad, file, url, created }', (body, by) =>
          core.writePage(body, by),
        ),
        // the log as it grows, as server-sent events (`event: event`, its data a LiveEvent)
        'GET /stream': open('the log as it grows, as server-sent events: ?pad, type, kind, since', (_, q) =>
          heldStream(
            'streaming',
            send => core.stream(q, e => send('event', e, e.id)),
            end => core.hold(end),
          ),
        ),
        // a listener for as long as its connection is open: any number listen on a page. With
        // ?unfollowed, on the pages no one follows, told which they are as they change
        'GET /listen': Object.assign(
          open('listen for as long as the connection is open: ?pad, type, agent; ?unfollowed', (req, _, ctx) => {
            const params = new URL(req.url).searchParams
            const listener = listenerOf(params)
            return heldStream(
              'listening',
              send =>
                params.has('unfollowed')
                  ? core.unfollowed(listener, pages =>
                      send('pads', {
                        projects: pages.length ? [{ dir: ctx.project.dir, base: core.base, pads: pages }] : [],
                      }),
                    )
                  : core.listen(listener),
              end => core.hold(end),
            )
          }),
          // another site's page never holds one (a listener says who waits for the reader)
          { sameSite: true },
        ),
        // an agent's channel holds its line here, and hears its pings (`event: ping`) on it. The
        // project's token: a line says it was confirmed (`confirmed`) and then hears the reader's answers
        'GET /channel': Object.assign(
          open("an agent's channel's line: ?id, session, confirmed", (_, q) => {
            const id = q.id
            const session = q.session
            if (!id || !session) throw failure('id and session required', 400)
            // one that was confirmed before (this server restarted) says so
            return heldStream(
              'listening',
              send => core.channel(id, session, 'confirmed' in q, (event, data = {}) => send(event, data)),
              end => core.hold(end),
            )
          }),
          { auth: true, sameSite: true },
        ),
        'POST /move': write('move a pad: { from, to, agent? } → { from, to, event, follows }', (body, by) =>
          core.move(body, by),
        ),
        // a page off the live pages, as `workpad archive` and `destroy` (the overview's ⋯ on a card)
        'POST /archive': write('archive a pad, kept in .workpad/archive/: { pad } → { pad, how, file, archive, events }', body =>
          core.remove('archive', body),
        ),
        'POST /destroy': write('destroy a pad and its events, nothing kept: { pad } → { pad, how, file, archive, events }', body =>
          core.remove('destroy', body),
        ),
      },
    }),
  }
}
