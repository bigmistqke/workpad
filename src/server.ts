// The server of one project, as a request handler: `createServer(project)` gives one, and
// `start` in serve.ts makes it listen on a port. Nothing happens on import, and a server's state
// (listeners, open pages, watchers) lives in it, so tests can make one for a throwaway project and
// send it requests.
//
//   /                the overview: the project's pages
//   /<page>          a page from .workpad/pages/<page>.md
//   /-/<path>        a file of the project, from the repository (unless the config sets files: false)
//   /_/docs          how to write pages here: markdown, and each plugin's docs
//   /_/file/<path>   a file a plugin asked to serve (its client, a stylesheet)
//   /_/auth          sets the project's token as a cookie (see auth.ts)
//   /api/wp/health  the server's health: which project, its process and version
//   /api/<plugin>/…  a plugin's own routes (see PluginRoute in define.ts), WebSockets too
//   /api/wp/…   the core's own plugin (core.ts): the stored page, its render, events, live
//                    changes; and the API onto the project's state (state.ts, guide/api.md):
//                    its pages, forms, chats, agents, a stream of its events, and what an
//                    agent writes (a page, a form's state)
//
// The core reads pages as they are stored and renders them as markdown, with the blocks the project's
// plugins bring (pages.ts). When the config fails to load, a page shows as its raw
// text.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import type { Project } from './config.ts'
import {
  appendEvent,
  isEventId,
  readEvents,
  read as readLog,
  follow,
  handle as handleEvent,
  handledIds,
  
  namesOf,
  subscriptions,
  SUBSCRIBE,
  
  
  
} from './events.ts'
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
} from './state.ts'
import { FormStateError, holdForms, releaseForms, settleForms } from './formstate.ts'
import { MOVED, afterMove, currentId, movedTo } from './moves.ts'
import { movePage } from './move.ts'
import { checkRole, rolesOf, ROLE, sameRole } from './roles.ts'
import { createConfigLoader, pluginDir, toPath, type LoadedConfig } from './loader.ts'
import { withAssetsDir } from './assets.ts'
import {
  describeRoutes,
  dispatch,
  findRoute,
  needsToken,
  pluginCommands,
  mountRoutes,
  usage,
  type MountedRoute,
} from './plugins.ts'
import { client, probe, type Target, type Workpad } from './api.ts'
import { failure } from './routes.ts'
import { projectServer } from './running.ts'
import { createAuth, ownHost, sameSite } from './auth.ts'
import { refuse } from './ws.ts'
import { upgradeRoute } from './upgrade.ts'
import { VERSION } from './package.ts'
import {
  SCROLL,
  
  
  
  
  
  refusal,
  
} from './status.ts'
import { projectIndex } from './project-index.ts'
import { conversationsOf } from './conversations.ts'
import { type FileFilter, type FilesConfig } from './files.ts'

import { isWorkpadFile, workpadFile } from './pages/theme.ts'
import { SANDBOX_PATH, SANDBOX_POLICY, keptDocument } from './pages/sandbox.ts'
import { createRegistry, follows } from './listeners.ts'
import { inPublic } from './public.ts'
import { build, type BuildResult } from './build.ts'
import { PAGE_CLIENT, RUNTIME, frontmatterOf, pageDocument, pagePolicy, pluginParts, type Render, type SetUp } from './document.ts'
import { inside, isRepoId, pageOf, servedSite, within } from './site.ts'
import type {
  
  IndexChat,
  Listener,
  PageSource,
  PageStatus,
  
  StoredPage,
  PagesSource,
  BuildConfig,
  WpEvent,
  PluginContext,
  RouteContext,
  
  Plugin,
} from './define.ts'
import { workpadPlugin, API_LISTS, type ApiList } from './core.ts'
import { changes, type ServerContext } from './server/context.ts'
import { createRendering } from './server/rendering.ts'
import { createMessages } from './server/messages.ts'
import { createLive } from './server/live.ts'
import { ENGINE_WATCHED, WATCH_BY_FOLDER, createWatching } from './server/watching.ts'

const MIME: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
}
/** How many of the browser's latest events the server knows by id, to answer a retried send with the first. */
const APPENDED_KEPT = 1000

export type { BuildResult }

/** A project's server: its request handler, and what it knows. */
export interface WorkpadServer {
  /** answer one request */
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>
  /** answer one upgrade request (the HTTP server's 'upgrade' event): the page's live channel, or a plugin route's WebSocket */
  upgrade(req: IncomingMessage, conn: Duplex, head: Buffer): void
  /** what is open on each page (or on `page` and below), as /api/wp/status gives it */
  status(page?: string | null): Promise<PageStatus[]>
  /** the same, with the chats with messages on those pages, the latest active first (src/conversations.ts) */
  conversations(page?: string | null): Promise<{ statuses: PageStatus[]; chats: IndexChat[] }>
  /**
   * A list the API answers with (state.ts), as GET /api/wp/<what> gives it: `projects`, `pages`,
   * `forms`, `chats`, `subscriptions` or `agents`, filtered by the query. The shared server asks
   * each project for its own and puts them together.
   */
  read(what: ApiList, query: Record<string, string>): Promise<unknown[]>
  /**
   * Follow the log, as GET /api/wp/stream does: each new event that matches `query` to `send`, with
   * those after `query.since` first when it is given. Returns what stops it.
   */
  stream(query: EventQuery, send: (event: LiveEvent) => void): () => void
  /** the project's config, loaded */
  config(): Promise<LoadedConfig>
  /** a static site of some pages (`workpad build`); options over the config's `build` */
  build(options?: BuildConfig): Promise<BuildResult>
  /**
   * Hold a listener that is not a connection to this server: the shared server's listen over a
   * whole entry, which covers every page of each of its projects. Pages are told, as for any
   * listener. @returns what removes it
   */
  addListener(l: Listener): () => void
  /** call `fn` whenever a listener comes or goes; returns what stops it */
  onListeners(fn: () => void): () => void
  /**
   * Hold `listener` on each page no one follows (`workpad listen --unfollowed`), for as long as it
   * isn't stopped: a page drops out once someone follows it, and joins when its last follower goes,
   * as does a new page. `onPages` is told the pages, at once and whenever they change.
   * @returns what stops it
   */
  unfollowed(listener: Listener, onPages: (pages: string[]) => void): () => void
  /** who listens now: the running listens and channels, and an entry's listens held for it */
  listeners(): Listener[]
  /** whether it serves its files (its config read first) */
  files(): Promise<boolean>
  /** which of its files it serves, by its config's include and exclude (its config read first) */
  filter(): Promise<FileFilter>
  /** tell the open overviews (`/`) that what they list changed */
  touch(): void
  /** tell the open pages that what waits in another project of the shared server changed */
  elsewhere(): void
  /** stop watching and end the live connections; the server answers nothing after */
  close(): void
}

export { API_LISTS, type ApiList }

/** How a server is mounted: on a port of its own (the default), or under a path of a shared server. */
export interface ServerOptions {
  /** the path every URL it makes starts with, without a trailing slash: '' (its own port) or `/rg/develop` */
  base?: string
  /** the entry of a shared server the project is in */
  entry?: string
  /** how the project is known in its entry: `worktrees › cmux` (default: its name) */
  label?: string
  /** what the project is called, over its folder's or config's name (the shared server's own: workpad) */
  name?: string
  /** serve and watch the project's files, over the config's `files` */
  files?: boolean
  /** which of the project's files are served and watched when its config doesn't say (its entry's `files`); default true */
  filesDefault?: boolean | FilesConfig
  /** watch the project's files folder by folder, not recursively (default: by platform, WATCH_BY_FOLDER) */
  watchByFolder?: boolean
  /** the overview at / lists these instead of the project's pages (the shared server's own project) */
  overview?: () => Promise<Pick<PagesSource, 'projects' | 'remotes' | 'note'>>
  /** a page of the project changed, or its log grew: the shared server's overview follows it */
  onChange?: () => void
  /** the origins besides localhost its pages may be at (the machine config's `origins`), asked each time */
  origins?: () => readonly string[]
  /** how long a page's file is gone before its events are archived, in ms (gone.ts; default goneGrace()) */
  goneGrace?: number
}

export function createServer(
  project: Project,
  {
    base = '',
    entry,
    label,
    name,
    files: filesOption,
    filesDefault,
    watchByFolder = WATCH_BY_FOLDER,
    overview,
    onChange,
    origins = () => [],
    goneGrace,
  }: ServerOptions = {},
): WorkpadServer {
  const projectName = () => name ?? project.name
  const loader = createConfigLoader(project, { files: filesDefault })
  const auth = createAuth(project.wp, base, origins)
  // what close() stops, besides the watchers (server/watching.ts): the live connections' pings and responses
  const streams = new Set<() => void>()
  const { hear, tell } = changes()
  const config = async (): Promise<LoadedConfig> => {
    const c = await loader.config()
    watching.setFiles(filesOption ?? c.files, c.fileFilter, watching.sourceFolders())
    publicDirs = [...c.publicDirs.values()]
    return c
  }
  const ctx: ServerContext = { project, base, projectName, config, tell }

  // ---- plugins --------------------------------------------------------------------------------
  // Behaviour on every page: each one's setup runs once per loaded config.

  const setups = new WeakMap<LoadedConfig, Promise<SetUp[]>>()
  // the plugins' own folders in .workpad/: changes in them reload nothing
  const pluginDirs = new Set<string>()

  /** Set up a plugin for a loaded config: its hooks, its routes mounted. `dataDir` makes its own folder. */
  async function setUp(e: Plugin, c: LoadedConfig, dataDir: () => string): Promise<SetUp> {
    try {
      const context: PluginContext = withAssetsDir(
        {
          project: { name: project.name, dir: project.dir, wp: project.wp },
          dataDir: dataDir(),
          authorized: auth.authorized,
          config: c.config,
          wp: self,
          onChange: hear,
          follow: followPage,
        },
        project.wp,
        e.name,
      )
      const hooks = (await e.setup?.(context)) ?? {}
      // what it serves is in its public folder: its client, named in its hooks
      const dir = c.publicDirs.get(e.name)
      const client =
        hooks.client != null && dir ? inPublic(dir, hooks.client, `plugin ${e.name}: client`) : undefined
      return { name: e.name, ...hooks, client, table: mountRoutes(e.name, hooks.routes), plugin: e, context }
    } catch (err) {
      console.error(`plugin ${e.name}:`, err)
      return { name: e.name, table: [], plugin: e, error: err as Error }
    }
  }

  /** The hooks of the loaded config's plugins, set up once per config. */
  async function pluginHooks(): Promise<SetUp[]> {
    const c = await config()
    if (!setups.has(c)) {
      setups.set(
        c,
        Promise.all(
          c.plugins.map(e => {
            pluginDirs.add(e.name)
            return setUp(e, c, () => pluginDir(project.wp, e.name))
          }),
        ),
      )
    }
    return setups.get(c)!
  }

  // The core's own plugin, `workpad` (live.ts): set up apart from the config's plugins, so a config
  // that fails to load, which has none, still has it. Its folder is .workpad/ itself.
  const core = workpadPlugin({
    eventsFile: project.eventsFile,
    nowId: (id, log) => nowId(id, log),
    attention: id => attention(id),
    status: page => status(page),
    listeners: page => listenersFor(page),
    read: (what, q) => readList(what, q),
    channels: () => [...channels.values()].map(c => ({ session: c.session, confirmed: c.confirmed })),
    handedOut: async () => [...(await config()).handedOut],
    stamps: () => stamps(),
    docs: () => docs(),
    markdown: texts => messages.markdown(texts),
    async page(id) {
      const r = await resolve(id, '/')
      if (!('page' in r)) throw failure('notFound' in r ? r.notFound : 'not a page', 404)
      return r.page
    },
    async render(id, source) {
      if (source === undefined) {
        const r = await resolve(id, '/')
        if (!('page' in r)) throw failure('notFound' in r ? r.notFound : 'not a page', 404)
        const { out, notices } = await render(r.page)
        return { ...out, notices, mtime: r.page.mtime, frontmatter: frontmatterOf(r.page) }
      }
      await config()
      const page = pageOf(id, path.join(project.pagesDir, `${id}.md`), source, null)
      const { out, notices } = await render(page)
      return { ...out, notices, mtime: null, frontmatter: frontmatterOf(page) }
    },
    blocks: (id, texts) => rendering.blocks(id, texts),
    messages: ids => messages.messages(ids),
    async append(body) {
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
    },
    scroll(id, to) {
      // in the log, so a tab that isn't connected now (a server restarting, a background tab whose
      // browser holds its timers) still scrolls there once it is back; a page loaded later doesn't
      // (see the runtime)
      appendEvent(project.eventsFile, { page: id, type: SCROLL, data: { to } }, 'cli')
      return { tabs: tabsOn(id) }
    },
    async created(id) {
      const { pages: renderer } = await config()
      const { title } = questionsOf(renderer, id, path.join(project.pagesDir, `${id}.md`))
      tell({ type: 'created', page: id, title })
      return { tabs: liveChanges.tabsNotOn(id) }
    },
    ping: body => ping(body),
    forms: (action, body, by) => formWrite(action, body, by),
    handled: (body, by) => handledWrite(body, by),
    writePage: (body, by) => pageWrite(body, by),
    move: (body, by) => moveWrite(body, by),
    base,
    hold(end) {
      streams.add(end)
      return () => void streams.delete(end)
    },
    stream: (q, send) => stream(q, send),
    // on a page that moved, as the page it is now
    listen: l => registry.add(l.page ? { ...l, page: nowId(l.page) } : l),
    unfollowed: (l, onPages) => unfollowed(l, onPages),
    channel(id, session, confirmed, send) {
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
    },
  })
  const coreSetups = new WeakMap<LoadedConfig, Promise<SetUp>>()
  async function coreHooks(): Promise<SetUp> {
    const c = await config()
    if (!coreSetups.has(c)) coreSetups.set(c, setUp(core, c, () => project.wp))
    return coreSetups.get(c)!
  }

  /** Every plugin whose routes are mounted: the core's, then the config's. */
  const withCore = new WeakMap<SetUp[], SetUp[]>()
  async function routeHooks(): Promise<SetUp[]> {
    const [own, hooks] = await Promise.all([coreHooks(), pluginHooks()])
    let all = withCore.get(hooks)
    if (all?.[0] !== own) withCore.set(hooks, (all = [own, ...hooks]))
    return all
  }

  // every plugin's routes in one table, for the set-up plugins they are of
  const tables = new WeakMap<SetUp[], MountedRoute[]>()
  function routeTable(hooks: SetUp[]): MountedRoute[] {
    let table = tables.get(hooks)
    if (!table) tables.set(hooks, (table = hooks.flatMap(h => h.table)))
    return table
  }

  /** What a plugin's route gets with its Request (RouteContext): what its setup got, and the token's check. */
  function routeContext(hooks: SetUp[], hit: MountedRoute, req: IncomingMessage): RouteContext {
    const { project, dataDir, config, wp, onChange, follow } = hooks.find(h => h.name === hit.plugin)!.context!
    const context = { project, dataDir, config, wp, onChange, follow, authorized: auth.authorized(req) }
    return withAssetsDir(context, project.wp, hit.plugin)
  }

  // ---- the server as a client of itself -------------------------------------------------------
  // What a plugin does with the project's state (PluginContext.wp) goes through the server's own
  // API, as a command's does from outside: the same checks, the same answers. Its address is the one requests come in at, else where it recorded
  // itself.

  let selfAt: Target | null = null
  /** Note where this server is, from a request that came in: the socket's own address, and the project's path. */
  function noteSelf(req: IncomingMessage) {
    if (selfAt) return
    const at = req.socket?.localAddress
    const port = req.socket?.localPort
    if (!at || !port) return
    const host = at.startsWith('::ffff:') ? at.slice(7) : at
    selfAt = { origin: `http://${host.includes(':') ? `[${host}]` : host}:${port}`, base }
  }
  const self: Workpad = client(
    async () => {
      if (selfAt) return selfAt
      const url = await projectServer(project)
      if (!url) throw new Error(`no server serves ${project.dir} yet`)
      return probe(url)
    },
    { token: auth.token, agent: null },
  )

  /**
   * A page as the server serves it: the render with what the plugins add, their failures among its
   * notices; and the Content-Security-Policy it is sent with (pagePolicy).
   */
  async function page(req: IncomingMessage, stored: StoredPage, rendered: Render): Promise<{ body: string; policy: string }> {
    const notices = [...rendered.notices]
    const parts = await pluginParts(await pluginHooks(), req, {
      asset,
      handedOut: [...(await config()).handedOut],
      failed: message => {
        console.error(message)
        notices.push(message)
      },
    })
    const body = pageDocument(stored, { ...rendered, notices }, parts, {
      live: true,
      base,
      asset,
      runtime: `${base}/_/runtime.js`,
      title: projectName(),
      stamps: stamps(),
      project: project.dir,
    })
    return { body, policy: pagePolicy(rendered, parts) }
  }

  // ---- assets: the browser's files ----------------------------------------------------------------
  // Served at /_/file/<absolute path>, and only these: the files the core names (its page module and
  // styles, the project's stylesheet), and what is inside a plugin's public folder (public.ts): its
  // client modules, styles, images, fonts. Nothing else of a plugin, and nothing beside its public
  // folder: not its server code, not the project's token, log or config. TypeScript there is
  // served with its types stripped (Node's own type stripping, as for server code: erasable syntax
  // only, positions kept). The folders of what is served are watched from then on.

  const assets = new Set<string>()
  const assetDirs = new Set<string>()
  const TYPESCRIPT = /\.m?ts$/i
  const typeScriptModule = (file: string): string => stripTypeScriptTypes(fs.readFileSync(file, 'utf8'))
  // the plugins' public folders, as the config last loaded them
  let publicDirs: string[] = []
  const servable = (file: string) => assets.has(file) || publicDirs.some(dir => within(file, dir) && file !== dir)

  function asset(ref: string | URL): string {
    const file = toPath(ref)
    if (!assets.has(file)) {
      assets.add(file)
      const dir = path.dirname(file)
      if (!assetDirs.has(dir)) {
        assetDirs.add(dir)
        // .workpad/ itself is watched already (setFiles), and so are the engine's own files
        if (!within(dir, project.wp) && !ENGINE_WATCHED.some(d => within(dir, d))) {
          watching.watch(dir, {}, name => watching.onSourceChange(path.join(dir, name)))
        }
      }
    }
    return `${base}/_/file${file.split(path.sep).map(encodeURIComponent).join('/')}`
  }

  // ---- stored pages: the site (site.ts) --------------------------------------------------------------
  const site = servedSite(project, { base, files: () => !!watching.files(), filter: () => watching.filter() })
  const stored = site.page
  const pagesIn = site.pagesIn

  // ---- rendering (server/rendering.ts) -----------------------------------------------------------
  const rendering = createRendering(ctx, {
    entry,
    label,
    files: () => watching.files(),
    filter: () => watching.filter(),
    asset: ref => asset(ref),
    site,
    listenersFor: page => listenersFor(page),
  })
  const { context, render, questionsOf, snapshot, attention, status, withStatus } = rendering

  // ---- chat messages, rendered once (server/messages.ts) ------------------------------------------
  const messages = createMessages(ctx, { context, files: () => watching.files(), filter: () => watching.filter() })

  /** The project as its own board shows it: its pages and what waits on each. */
  const ownIndex = async () => ({
    ...(await projectIndex(
      { entry: entry ?? '', group: '', name: projectName(), label: projectName(), dir: project.dir, base },
      () => conversations(null),
      project.eventsFile,
    )),
    // its documents are listed under the board, as under the list it had (render.ts)
    files: false,
  })
  /** The status of the pages below `only`, and their chats with messages (src/conversations.ts), from one snapshot. */
  const conversations = async (only: string | null) => {
    const source = await stateSource(only)
    return { statuses: source.statuses, chats: conversationsOf(source) }
  }

  // ---- the API onto the project's state (state.ts) ----------------------------------------------

  /** The pages below `only` (a page and those below it), as listed. */
  const listed = (only: string | null) =>
    pagesIn(project.pagesDir).filter(p => !only || p.id === only || p.id.startsWith(only + '/'))

  /** What the API's lists are made from, for the pages below `only`. */
  async function stateSource(only: string | null): Promise<StateSource> {
    const pages = listed(only)
    const statuses = (await snapshot(pages)).pages
    const { pages: renderer } = await config()
    const kept = (id: string) => {
      const p = pages.find(x => x.id === id)
      return p ? questionsOf(renderer, p.id, p.file) : null
    }
    return {
      base,
      statuses,
      events: readEvents(project.eventsFile),
      details: id => kept(id)?.details ?? [],
      times: id => {
        const p = pages.find(x => x.id === id)
        const born = kept(id)?.born
        return p ? { born: born ?? p.mtime, modified: p.mtime } : null
      },
      listeners: listenersFor(null),
    }
  }

  /** This project, as GET /api/wp/projects lists it. */
  const projectInfo = (): ProjectInfo => ({
    base,
    name: projectName(),
    label: label ?? projectName(),
    dir: project.dir,
    entry: entry ?? null,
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
      return agentsOf({ base, events, listeners: listenersFor(null) })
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

  // ---- the API's writes (core.ts): each needs the project's token, checked before it runs; `by` is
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
    registry.move(from, to)
    return moved
  }

  /** The names of forms in a body: `forms`, a list of names. */
  const formsIn_ = (b: Record<string, unknown>): string[] | null =>
    Array.isArray(b.forms) && b.forms.every(f => typeof f === 'string') ? (b.forms as string[]) : null

  /** POST /api/wp/forms/<hold|release|settle>: { page, forms, reason?, all?, agent? } */
  async function formWrite(action: 'hold' | 'release' | 'settle', body: Record<string, unknown>, by: string | null) {
    if (typeof body.page !== 'string') throw failure('page: the page the forms are on', 400)
    const p = (await status(body.page)).find(x => x.page === body.page)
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
      (await pluginHooks()).map(async h => ({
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
    return { errors: errors.map(e => (e as Error).message), pages: pages?.docs(context()) ?? null, plugins }
  }

  /**
   * What the browser runs and how it looks, as two stamps: one over its code (the runtime, the page's
   * module, the plugins' scripts), one over its stylesheets (the engine's, the plugins', the
   * project's in .workpad/). A page gets them with its HTML and asks again when its live channel
   * is back: what changed while it was away (a restart, a background tab whose browser held its
   * timers), it would otherwise never hear of. Made from the files themselves, not from what was
   * served since the server started, so a fresh server gives the same stamps for the same files.
   */
  function stamps(): { code: string; style: string } {
    const files: string[] = [RUNTIME]
    const add = (dir: string, deep: boolean) => {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) {
          if (deep) add(full, deep)
        } else files.push(full)
      }
    }
    add(path.dirname(PAGE_CLIENT), false)
    for (const dir of publicDirs) add(dir, true)
    for (const f of fs.readdirSync(project.wp).filter(f => f.endsWith('.css'))) files.push(path.join(project.wp, f))
    const of = (list: string[]) => {
      const hash = crypto.createHash('sha1')
      for (const f of [...new Set(list)].toSorted()) {
        try {
          const st = fs.statSync(f)
          hash.update(`${f}\0${st.mtimeMs}\0${st.size}\n`)
        } catch {
          /* gone */
        }
      }
      return hash.digest('hex').slice(0, 16)
    }
    return { code: of(files.filter(f => !f.endsWith('.css'))), style: of(files.filter(f => f.endsWith('.css'))) }
  }

  // ---- listeners ---------------------------------------------------------------------------------
  // An agent waiting for answers holds a connection to /api/wp/listen (listeners.ts). Pages
  // show what an agent is waiting for from these, so nothing depends on the agent marking it.
  const registry = createRegistry()
  /** The agents' names (`workpad agent name`), as the log says now; told to the pages when they change. */
  let names = namesOf(readEvents(project.eventsFile))
  // each with the name its agent gave itself, for the page's list of who listens
  const listenersFor = (page: string | null): Listener[] =>
    registry.list(page).map(l => (l.agent && names.has(l.agent) ? { ...l, name: names.get(l.agent) } : l))

  // ---- channels ----------------------------------------------------------------------------------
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
      appendEvent(project.eventsFile, { page: '', type: ROLE, data: { role, values: given === null ? {} : values } }, 'cli', agent)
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

  // ---- the unfollowed pages ----------------------------------------------------------------------
  // A listen on the pages no one follows (`workpad listen --unfollowed`, a coordinator's) is held as
  // a listener on each of them, so they say someone listens; that listener follows nothing itself
  // (listeners.ts, follows). The set is looked at again whenever a listener comes or goes and
  // whenever a page changes (made, deleted).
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
      const pages = pagesIn(project.pagesDir)
        .map(p => p.id)
        .filter(id => !registry.list(id).some(l => follows(l, id)))
      for (const u of unfollowing) {
        for (const [page, release] of u.held)
          if (!pages.includes(page)) {
            release()
            u.held.delete(page)
          }
        for (const page of pages)
          if (!u.held.has(page)) u.held.set(page, registry.add({ ...u.listener, page, unfollowed: true }))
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

  // ---- live changes and file watching (server/live.ts, server/watching.ts) ------------------------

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

  // who listens shows on this project's pages, and, under a shared server, on the others' (onChange)
  registry.onChange(() => {
    tell({ type: 'listeners' })
    onChange?.()
  })

  const liveChanges = createLive(ctx, {
    onChange,
    lookAgain,
    watchPage: id => watching.watchPage(id),
    nowId,
    renamed(log) {
      const now = namesOf(log)
      if (JSON.stringify([...now]) === JSON.stringify([...names])) return false
      names = now
      return true
    },
    urlOf: abs => site.urlOf(abs),
    forgetMessages: () => messages.forget(),
  })
  const watching = createWatching(ctx, {
    loader,
    watchByFolder,
    goneGrace,
    onChange,
    pluginDirs,
    isAsset: file => assets.has(file),
    forgetMessages: () => messages.forget(),
    pageChanged: liveChanges.pageChanged,
    logChanged: liveChanges.logChanged,
    servedFileChanged: liveChanges.servedFileChanged,
  })
  const { followPage, tabsOn } = liveChanges


  // ---- http --------------------------------------------------------------------------------------

  function send(res: ServerResponse, status: number, body: string | Buffer, type = 'text/html; charset=utf-8') {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
    res.end(body)
  }
  const sendJson = (res: ServerResponse, status: number, data: unknown) =>
    send(res, status, JSON.stringify(data), 'application/json')
  /** A page, with its policy: scripts only from this server (pagePolicy). */
  function sendPage(res: ServerResponse, status: number, { body, policy }: { body: string; policy: string }) {
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': policy,
    })
    res.end(body)
  }
  const sendFile = (res: ServerResponse, file: string) =>
    send(res, 200, fs.readFileSync(file), MIME[path.extname(file).toLowerCase()] || 'application/octet-stream')

  /** What a page id resolves to, or why it does not: the response to send instead. */
  type Resolved = { page: StoredPage } | { raw: string } | { redirect: string } | { notFound: string }

  async function resolve(id: string, requested: string): Promise<Resolved> {
    await config()
    if (!isRepoId(id) && !id.startsWith('_/')) watching.watchPage(id)
    if (isRepoId(id) && !watching.files())
      return { notFound: 'This project does not serve its files: its config sets files: false.' }
    if (id === '_/docs') {
      // how pages are written, then each plugin's own docs, with their examples rendered live
      const { pages, plugins } = await docs()
      const source = [
        pages ?? '',
        ...plugins.filter(p => p.docs).map(p => `## Plugin: ${p.name}\n\n${p.docs}`),
      ].join('\n\n---\n\n')
      return {
        page: {
          kind: 'page',
          id,
          file: path.join(project.pagesDir, '_docs.md'),
          mtime: null,
          source,
          body: source,
          frontmatter: {},
        },
      }
    }
    const found = stored(id)
    // a page that moved: its old address leads to it, while no page is there
    const moved = found ? null : movedAddress(id)
    if (moved) return { redirect: moved }
    if (!found)
      return {
        notFound: `${isRepoId(id) ? id.slice(2) : id} does not exist${isRepoId(id) ? '' : ' yet. This page loads as soon as it does'}.`,
      }
    if ('raw' in found) return found
    // a folder is served at /dir/, so relative links resolve inside it
    if ((found.kind === 'folder' || (found.kind === 'pages' && id)) && !requested.endsWith('/'))
      return { redirect: `${base}/${id}/` }
    // a list of pages says which await the reader: where their questions stand takes the config
    if (found.kind === 'pages') {
      await withStatus(found.pages)
      if (!found.id && overview) Object.assign(found, await overview())
      // a project's own overview is a board as well, of its own pages: the same columns by state
      else if (!found.id && found.pages.length) Object.assign(found, { projects: [await ownIndex()] })
      // a folder's lists its own chats above its pages
      else if (found.id) found.chats = (await conversations(found.id)).chats
    }
    return { page: found }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // only for the names it is known by: another site's name pointed at this machine is refused (auth.ts)
    if (!ownHost(req, origins())) return send(res, 421, `not served as ${req.headers.host}`, 'text/plain')
    noteSelf(req)
    try {
      // a path like //x would otherwise read as a host
      const url = new URL((req.url ?? '/').replace(/^\/+/, '/'), 'http://localhost')
      const p = decodeURIComponent(url.pathname)
      const q = Object.fromEntries(url.searchParams)

      if (p === '/favicon.ico') {
        res.writeHead(204)
        res.end()
        return
      }
      if (p === '/_/runtime.js') return sendFile(res, RUNTIME)
      // workpad's stylesheets a page's HTML links as @workpad/<name> (a sketch): like pages, no token,
      // since a sandboxed frame asks from no origin and sends no cookie
      if (p.startsWith('/_/') && isWorkpadFile(p.slice(3)))
        return send(res, 200, workpadFile(p.slice(3))!, 'text/css; charset=utf-8')
      // a block's document for a frame (a sketch), sandboxed by its own policy wherever it is opened;
      // no token, as for a page: the frame's request is the page's, its own requests from no origin
      const sandboxed = SANDBOX_PATH.exec(p)
      if (sandboxed) {
        const doc = keptDocument(sandboxed[1]!)
        if (doc == null) return send(res, 404, 'This sketch is no longer kept: reload its page.', 'text/plain')
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': SANDBOX_POLICY,
          'x-content-type-options': 'nosniff',
        })
        return void res.end(doc)
      }
      if (p === '/api/wp/health')
        return sendJson(res, 200, { ok: true, dir: project.dir, pid: process.pid, version: VERSION, base })
      if (auth.handle(req, res, p, q)) return
      if (p.startsWith('/api/')) {
        const hooks = await routeHooks()
        if (await dispatch(routeTable(hooks), req, res, url, auth.authorized, hit => routeContext(hooks, hit, req), origins()))
          return
        // under a plugin's name, but none of its routes
        const owner = hooks.find(h => p.startsWith(`/api/${h.name}/`) || p === `/api/${h.name}`)
        if (owner) return sendJson(res, 404, { error: `plugin ${owner.name} has no route ${req.method} ${p}` })
      }
      if (p.startsWith('/_/file/')) {
        await config()
        const file = path.resolve(p.slice('/_/file'.length))
        if (!servable(file) || !fs.existsSync(file) || !fs.statSync(file).isFile())
          return send(res, 404, 'not found', 'text/plain')
        // watched from now on, so a change to it reloads the pages that use it
        asset(file)
        if (TYPESCRIPT.test(file)) {
          try {
            return send(res, 200, typeScriptModule(file), 'text/javascript; charset=utf-8')
          } catch (err) {
            // syntax only types can't express (an enum, a namespace) or a mistake: the browser says why
            return send(
              res,
              200,
              `throw new SyntaxError(${JSON.stringify(`${path.basename(file)}: ${(err as Error).message}`)})`,
              'text/javascript; charset=utf-8',
            )
          }
        }
        return sendFile(res, file)
      }
      const path_ = p.replace(/^\/+/, '').replace(/\/+$/, '')
      // a page is named without .md; a repository path is the file's own
      const id = isRepoId(path_) ? path_ : path_.replace(/\.md$/, '')
      const r = await resolve(id, p)
      if ('redirect' in r) {
        res.writeHead(302, { location: r.redirect + url.search })
        res.end()
        return
      }
      if ('raw' in r) return sendFile(res, r.raw)
      if ('notFound' in r) {
        // rendered as a page, with the page's styles and the plugins', and live: it becomes the page
        // once the page is there. The message holds the path from the URL: escaped, so it shows as
        // written and makes no markup or block
        const said = r.notFound.replace(/[\\`*_[\]{}()<>#!:|~&-]/g, '\\$&')
        const md = `# Not found\n\n${said}\n`
        const missing: PageSource = { kind: 'page', id, file: '', mtime: null, source: md, body: md, frontmatter: {} }
        return sendPage(res, 404, await page(req, missing, await render(missing)))
      }
      return sendPage(res, 200, await page(req, r.page, await render(r.page)))
    } catch (err) {
      console.error(err)
      send(res, 500, String((err as Error)?.stack || err), 'text/plain')
    }
  }

  /**
   * An upgrade to a WebSocket: a plugin's route under /api/<plugin>/ (see upgrade.ts), the core's
   * live channel (/api/wp/live, live.ts) among them.
   */
  function upgrade(req: IncomingMessage, conn: Duplex, head: Buffer) {
    const url = new URL((req.url ?? '/').replace(/^\/+/, '/'), 'http://localhost')
    void upgradeToRoute(url, req, conn, head).catch(err => {
      console.error(err)
      conn.destroy()
    })
  }

  /**
   * A plugin route's WebSocket: a GET upgrade to a route of the path, checked as its request is (the
   * token, unless it says auth: false) and, always, for its origin.
   */
  async function upgradeToRoute(url: URL, req: IncomingMessage, conn: Duplex, head: Buffer) {
    if (!ownHost(req, origins())) return refuse(conn, 421, 'Misdirected Request')
    // no CORS for a WebSocket: any site could open one to localhost, so the origin is checked here
    if (!sameSite(req, origins())) return refuse(conn, 403, 'Forbidden')
    const hooks = await routeHooks()
    const found = findRoute(routeTable(hooks), url.pathname, 'GET')
    if (!found || 'allow' in found) return refuse(conn, 404, 'Not Found')
    const { hit } = found
    if (needsToken(hit.route) && !auth.authorized(req)) return refuse(conn, 403, 'Forbidden')
    const ctx = routeContext(hooks, hit, req)
    const socket = await upgradeRoute(
      `${hit.plugin} ${hit.key}`,
      request => hit.route(request, ctx),
      req,
      conn,
      head,
      `http://${req.headers.host ?? 'localhost'}`,
    )
    if (!socket) return
    // the server stopping closes it, as it does the live channel
    const stop = () => socket.close(1001, 'the server stops')
    streams.add(stop)
    socket.onClose(() => streams.delete(stop))
  }

  return {
    handle,
    upgrade,
    listeners: () => listenersFor(null),
    async files() {
      await config()
      return !!watching.files()
    },
    async filter() {
      await config()
      return watching.filter()
    },
    touch: () => tell({ type: 'change', page: '' }),
    elsewhere: () => tell({ type: 'elsewhere' }),
    addListener: l => registry.add(l),
    onListeners: fn => registry.onChange(fn),
    unfollowed,
    status: (page = null) => status(page),
    conversations: (page = null) => conversations(page),
    read: readList,
    stream,
    config,
    build: options => build({ project, config, hooks: pluginHooks, files: () => !!watching.files() }, options),
    close() {
      watching.close()
      for (const stop of [...streams]) stop()
    },
  }
}
