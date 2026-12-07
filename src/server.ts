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
//   /api/<plugin>/…  a plugin's own routes (see PluginRoute in define.ts), WebSockets too
//   /api/…           the stored page, its render, events, live changes; and the API onto the
//                    project's state (state.ts, the README's API section): its pages, forms, chats,
//                    agents, a stream of its events, and what an agent writes (a page, a form's state)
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
  parseLines,
  follow,
  handle as handleEvent,
  matches,
  handledIds,
  forAgent,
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
import { anchorsOf } from './anchors.ts'
import { checkRole, rolesOf, ROLE, sameRole } from './roles.ts'
import type { FormDetail } from './pages/markdown.ts'
import { html, raw } from './html.ts'
import { createConfigLoader, pluginDir, toPath, type LoadedConfig } from './loader.ts'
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
import { projectServer } from './running.ts'
import { createAuth, sameSite } from './auth.ts'
import { accept, refuse } from './ws.ts'
import { upgradeRoute } from './upgrade.ts'
import { FROM_SOURCE, PACKAGE_DIR, VERSION } from './package.ts'
import {
  SCROLL,
  agentLabel,
  agentMessagesIn,
  awaiting,
  isAgentMessage,
  projectStatus,
  receivers,
  refusal,
  type ProjectStatus,
} from './status.ts'
import { formsIn, headingTitle, messageForms } from './pages/markdown.ts'
import { projectIndex } from './project-index.ts'
import { conversationsOf } from './conversations.ts'
import { fileFilter, type FileFilter, type FilesConfig } from './files.ts'

/**
 * Watch a project's files folder by folder (each that can hold something shown, at any depth), not
 * a recursive watch per top-level folder: where a recursive watch costs a watch per folder below
 * it, whatever it holds (Linux's inotify). `$WORKPAD_WATCH`: `folders` or `recursive`, else by
 * platform. See setFiles.
 */
const WATCH_BY_FOLDER = process.env.WORKPAD_WATCH
  ? process.env.WORKPAD_WATCH === 'folders'
  : process.platform !== 'darwin' && process.platform !== 'win32'
import { headingIn } from './pages/render.ts'
import { isWorkpadFile, workpadFile } from './pages/theme.ts'
import { createRegistry, follows, holdStream, listenerOf } from './listeners.ts'
import { inPublic } from './public.ts'
import { build, type BuildResult } from './build.ts'
import { PAGE_CLIENT, RUNTIME, frontmatterOf, pageDocument, pluginParts, type Render, type SetUp } from './document.ts'
import { inside, isRepoId, pageOf, pageSource, servedSite, within } from './site.ts'
import type {
  AttentionItem,
  IndexChat,
  Listener,
  PageSource,
  PageStatus,
  Rendered,
  StoredPage,
  PagesSource,
  BuildConfig,
  WpEvent,
  PluginContext,
  RouteContext,
} from './define.ts'

const ENGINE_DIR = PACKAGE_DIR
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

// files in .workpad/ that are the server's own bookkeeping, not content
const OWN_FILES = new Set(['events.ndjson', 'server.json', 'server.log', 'server.lock', 'token'])

/** What became of an event, which later events say (GET /api/events): who received it, its writer's name, handled. */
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

export type { BuildResult }

/** A project's server: its request handler, and what it knows. */
export interface WorkpadServer {
  /** answer one request */
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>
  /** answer one upgrade request (the HTTP server's 'upgrade' event): the page's live channel, or a plugin route's WebSocket */
  upgrade(req: IncomingMessage, conn: Duplex, head: Buffer): void
  /** what is open on each page (or on `page` and below), as /api/status gives it */
  status(page?: string | null): Promise<PageStatus[]>
  /** the same, with the chats with messages on those pages, the latest active first (src/conversations.ts) */
  conversations(page?: string | null): Promise<{ statuses: PageStatus[]; chats: IndexChat[] }>
  /**
   * A list the API answers with (state.ts), as GET /api/<what> gives it: `projects`, `pages`,
   * `forms`, `chats`, `subscriptions` or `agents`, filtered by the query. The shared server asks
   * each project for its own and puts them together.
   */
  read(what: ApiList, query: Record<string, string>): Promise<unknown[]>
  /**
   * Follow the log, as GET /api/stream does: each new event that matches `query` to `send`, with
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
  /** tell the open overviews (`/`) that what they list changed */
  touch(): void
  /** tell the open pages that what waits in another project of the shared server changed */
  elsewhere(): void
  /** stop watching and end the live connections; the server answers nothing after */
  close(): void
}

/** The lists the API answers with, by the path they are at: GET /api/<what>. */
export const API_LISTS = ['projects', 'pages', 'forms', 'chats', 'subscriptions', 'agents'] as const
export type ApiList = (typeof API_LISTS)[number]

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
  overview?: () => Promise<Pick<PagesSource, 'projects' | 'note'>>
  /** a page of the project changed, or its log grew: the shared server's overview follows it */
  onChange?: () => void
  /** the origins besides localhost its pages may be at (the machine config's `origins`), asked each time */
  origins?: () => readonly string[]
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
  }: ServerOptions = {},
): WorkpadServer {
  const projectName = () => name ?? project.name
  const loader = createConfigLoader(project, { files: filesDefault })
  const auth = createAuth(project.wp, base, origins)
  // what close() stops: watchers, and the live connections' pings and responses
  const watchers = new Set<fs.FSWatcher>()
  const streams = new Set<() => void>()
  const watch = (dir: string, options: fs.WatchOptions, fn: (name: string) => void) => {
    try {
      const w = fs.watch(dir, options, (_evt, name) => {
        if (name) fn(String(name))
      })
      // an error later (the folder gone, the system out of watches) ends this watch, not the server
      w.on('error', err => {
        outOfWatches(err)
        w.close()
        watchers.delete(w)
      })
      watchers.add(w)
    } catch (err) {
      outOfWatches(err) /* else gone, or not built */
    }
  }
  // the system out of watches or open files (EMFILE, ENOSPC): said once, and what was asked goes unwatched
  let told = false
  const outOfWatches = (err: unknown) => {
    const code = (err as NodeJS.ErrnoException)?.code
    if (told || (code !== 'EMFILE' && code !== 'ENOSPC')) return
    told = true
    console.error(
      `workpad: ${project.dir}: out of watches (${code}); some of its files won't go live. Narrow the config's files, or raise the limit`,
    )
  }

  // ---- plugins --------------------------------------------------------------------------------
  // Behaviour on every page: each one's setup runs once per loaded config.

  const setups = new WeakMap<LoadedConfig, Promise<SetUp[]>>()
  // the plugins' own folders in .workpad/: changes in them reload nothing
  const pluginDirs = new Set<string>()

  /** The hooks of the loaded config's plugins, set up once per config. */
  async function pluginHooks(): Promise<SetUp[]> {
    const c = await config()
    if (!setups.has(c)) {
      setups.set(
        c,
        Promise.all(
          c.plugins.map(async (e): Promise<SetUp> => {
            try {
              pluginDirs.add(e.name)
              const dataDir = pluginDir(project.wp, e.name)
              // what it serves is in its public folder: its client, named in its hooks
              const dir = c.publicDirs.get(e.name)!
              const context: PluginContext = {
                project: { name: project.name, dir: project.dir, wp: project.wp },
                dataDir,
                authorized: auth.authorized,
                config: c.config,
                wp: self,
              }
              const hooks = (await e.setup?.(context)) ?? {}
              const client = hooks.client != null ? inPublic(dir, hooks.client, `plugin ${e.name}: client`) : undefined
              return { name: e.name, ...hooks, client, table: mountRoutes(e.name, hooks.routes), plugin: e, context }
            } catch (err) {
              console.error(`plugin ${e.name}:`, err)
              return { name: e.name, table: [], plugin: e, error: err as Error }
            }
          }),
        ),
      )
    }
    return setups.get(c)!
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
    const { project, dataDir, config, wp } = hooks.find(h => h.name === hit.plugin)!.context!
    return { project, dataDir, config, wp, authorized: auth.authorized(req) }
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

  /** A page as the server serves it: the render with what the plugins add, their failures among its notices. */
  async function page(req: IncomingMessage, stored: StoredPage, rendered: Render): Promise<string> {
    const notices = [...rendered.notices]
    const parts = await pluginParts(await pluginHooks(), req, {
      asset,
      handedOut: [...(await config()).handedOut],
      failed: message => {
        console.error(message)
        notices.push(message)
      },
    })
    return pageDocument(stored, { ...rendered, notices }, parts, {
      live: true,
      base,
      asset,
      runtime: `${base}/_/runtime.js`,
      title: projectName(),
      stamps: stamps(),
      project: project.dir,
    })
  }

  /** The loaded config. Also applies its `files` setting to what is served and watched. */
  async function config(): Promise<LoadedConfig> {
    const c = await loader.config()
    setFiles(filesOption ?? c.files, c.fileFilter)
    publicDirs = [...c.publicDirs.values()]
    return c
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
          watch(dir, {}, name => onSourceChange(path.join(dir, name)))
        }
      }
    }
    return `${base}/_/file${file.split(path.sep).map(encodeURIComponent).join('/')}`
  }

  // ---- stored pages: the site (site.ts) --------------------------------------------------------------
  const site = servedSite(project, { base, files: () => !!FILES, filter: () => FILTER })
  const stored = site.page
  const pagesIn = site.pagesIn
  const urlFor = site.urlFor

  // ---- rendering ---------------------------------------------------------------------------------

  /** A config that failed to load: the page as stored, as text, under the error. */
  function rawRender(page: StoredPage): Rendered {
    const list = (items: [string, string][]) =>
      html`<ul>
        ${items.map(([href, text]) => html`<li><a href="${href}">${text}</a></li>`)}
      </ul>`
    if (page.kind === 'pages') return { html: list(page.pages.map(p => [`${base}/${p.id}`, p.id])) }
    if (page.kind === 'folder') {
      return {
        html: list(
          page.entries.map(
            e => [encodeURIComponent(e.name) + (e.dir ? '/' : ''), e.name + (e.dir ? '/' : '')] as [string, string],
          ),
        ),
      }
    }
    return { html: html`<pre>${page.source}</pre>` }
  }

  const context = () => ({
    project: {
      name: projectName(),
      dir: project.dir,
      files: !!FILES,
      shows: (rel: string) => FILTER.shows(rel),
      mayHold: (rel: string) => FILTER.mayHold(rel),
    },
    asset,
    urlFor,
    base,
    ...(entry && { entry: { name: entry, label } }),
  })

  /** Render a stored page as markdown, with the plugins' blocks, and anything the reader should be told. */
  async function render(page: StoredPage): Promise<Render> {
    const { pages, errors } = await config()
    const notices = errors.map(e => `config: ${(e as Error).message}`)
    if (page.kind === 'page' && page.frontmatterError) notices.push(`frontmatter: ${page.frontmatterError}`)
    let out: Rendered
    let rendered = !!pages
    try {
      out = pages ? await pages.render(page, context()) : rawRender(page)
    } catch (err) {
      console.error('render:', err)
      notices.push(`the page failed to render: ${(err as Error).message}`)
      out = rawRender(page)
      rendered = false
    }
    // what is wrong on the page (Rendered.problems): told above it, as a config error is
    for (const p of out.problems ?? []) notices.push(p)
    // HTML built with `html`: from here on it is a string, for the shell and for /api/render's JSON alike
    const strings = { ...out, html: String(out.html ?? ''), ...(out.head != null ? { head: String(out.head) } : {}) }
    return { page: rendered, out: strings, notices }
  }

  /**
   * The project's status (status.ts): the pages, below `only` when given, with their questions, the
   * log read once, and who listens. What `workpad status`, the hooks, the page lists and the log's
   * picked-up marks take.
   */
  // Each page's questions and title, kept while its file and the config stay as they are: parsing
  // every page's markdown on each ask was most of what a status cost.
  const asked = new Map<
    string,
    {
      file: string
      mtime: number
      size: number
      renderer: unknown
      title: string
      badges: Promise<string>
      asks: string[]
      chats?: string[]
      details: FormDetail[]
      versions: string[]
      born: number
    }
  >()
  function questionsOf(
    renderer: LoadedConfig['pages'],
    id: string,
    file: string,
  ): {
    title: string
    badges: Promise<string>
    asks: string[]
    chats?: string[]
    details: FormDetail[]
    versions?: string[]
    mtime?: number
    born?: number
  } {
    let stat: fs.Stats
    try {
      stat = fs.statSync(file)
    } catch {
      return { title: path.basename(id), badges: Promise.resolve(''), asks: [], details: [] }
    }
    const kept = asked.get(id)
    if (
      kept &&
      kept.file === file &&
      kept.mtime === stat.mtimeMs &&
      kept.size === stat.size &&
      kept.renderer === renderer
    )
      return kept
    let asks: string[] = []
    // its chats, the forms in whose agent messages are questions too; unknown (no config, or the
    // page failed to parse): none
    let chats: string[] | undefined
    // what each form asks, for the API
    let details: FormDetail[] = []
    // its blocks' versions: what the reader can have seen of it (status.ts)
    let versions: string[] = []
    try {
      const said = renderer?.asks(pageSource(id, file))
      if (said) ({ questions: asks, chats, forms: details, versions } = said)
    } catch (err) {
      console.error('questions:', err)
    }
    // the title as text, and its badges as the page draws them (the overview shows them after it)
    const heading = headingIn(file)
    const badges = (heading && renderer?.titleBadges(heading, { page: id, file })) || Promise.resolve('')
    const now = {
      file,
      mtime: stat.mtimeMs,
      size: stat.size,
      renderer,
      title: (heading && headingTitle(heading).text) || path.basename(id),
      badges: badges.catch(err => {
        console.error('title badges:', err)
        return ''
      }),
      asks,
      chats,
      details,
      versions,
      // when the page was made: a file system without it says the change before
      born: stat.birthtimeMs || stat.mtimeMs,
    }
    asked.set(id, now)
    return now
  }

  async function snapshot(listed: PagesSource['pages'], events = readEvents(project.eventsFile)): Promise<ProjectStatus> {
    const { pages: renderer, handedOut, forReader, anchors, roles } = await config()
    // each page's messages, the log gone through once instead of once for every chat of every page
    const messages = new Map<string, WpEvent[]>()
    for (const e of events) {
      if (!isAgentMessage(e)) continue
      const own = messages.get(e.page)
      if (own) own.push(e)
      else messages.set(e.page, [e])
    }
    const pages = await Promise.all(
      listed.map(async p => {
        const { badges, ...said } = questionsOf(renderer, p.id, p.file)
        const page = { id: p.id, file: p.file, ...said, badges: await badges }
        // the forms in the agent's messages in the page's chats are its questions too
        const forms = messageForms(messages.get(p.id) ?? [], p.id, page.chats ?? [])
        const parked = page.details.filter(d => d.parked).map(d => d.name)
        return { ...page, asks: [...page.asks, ...forms], parked }
      }),
    )
    return projectStatus({
      pages,
      events,
      listeners: listenersFor,
      forAgent: forAgent(handedOut),
      forReader,
      anchors,
      roles,
    })
  }

  /**
   * What waits for the reader on page `id` (PageStatus.attention), and the last of the page's events
   * it was worked out from (`upTo`): a tab takes off what it did since itself (the runtime).
   */
  async function attention(id: string): Promise<{ items: AttentionItem[]; upTo: string | null }> {
    const events = readEvents(project.eventsFile)
    const listed = pagesIn(project.pagesDir).filter(p => p.id === id || p.id === `${id}/index`)
    const p = listed.find(x => x.id === id) ?? listed[0]
    if (!p) return { items: [], upTo: null }
    const items = (await snapshot([p], events)).pages[0]?.attention ?? []
    return { items, upTo: events.findLast(e => e.page === p.id)?.id ?? null }
  }

  /** Per page, below `only` when given: what `workpad status` and the hooks report (see snapshot). */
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
  const status = async (only: string | null): Promise<PageStatus[]> =>
    (await snapshot(pagesIn(project.pagesDir).filter(p => !only || p.id === only || p.id.startsWith(only + '/')))).pages

  /** The status of the pages below `only`, and their chats with messages (src/conversations.ts), from one snapshot. */
  const conversations = async (only: string | null) => {
    const source = await stateSource(only)
    return { statuses: source.statuses, chats: conversationsOf(source) }
  }

  /** A list of pages, with when each was last answered and how much waits on it, from one status. */
  async function withStatus(pages: PagesSource['pages']): Promise<PagesSource['pages']> {
    const s = await snapshot(pages)
    pages.forEach((p, i) => {
      p.awaiting = awaiting(s.pages[i]!)
      p.lastEvent = s.lastAnswered(p.id)
    })
    return pages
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

  /** This project, as GET /api/projects lists it. */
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

  /** POST /api/move: { from, to, agent? } → { from, to, event, follows }. The page's listeners go along. */
  async function moveWrite(req: IncomingMessage, res: ServerResponse) {
    const w = await writeOf(req, res)
    if (!w) return
    const { from, to } = w.body
    if (typeof from !== 'string' || typeof to !== 'string')
      return sendJson(res, 400, { error: 'from and to: the page and the id it moves to' })
    let moved: ReturnType<typeof movePage>
    try {
      moved = movePage(project, from, to, w.by)
    } catch (err) {
      return sendJson(res, 409, { error: (err as Error).message })
    }
    registry.move(from, to)
    return sendJson(res, 200, moved)
  }

  /** A write of the API: it needs the project's token; its JSON body; and who writes it (`agent`). */
  async function writeOf(req: IncomingMessage, res: ServerResponse): Promise<{ body: Record<string, unknown>; by: string | null } | null> {
    if (!auth.authorized(req)) {
      sendJson(res, 403, { error: "this needs the project's token: send it as the header x-workpad-token (.workpad/token)" })
      return null
    }
    let body: unknown
    try {
      body = JSON.parse((await readBody(req)) || '{}')
    } catch {
      sendJson(res, 400, { error: 'the body is not JSON' })
      return null
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, { error: 'the body must be a JSON object' })
      return null
    }
    const b = body as Record<string, unknown>
    return { body: b, by: typeof b.agent === 'string' && b.agent ? b.agent : null }
  }

  /** The names of forms in a body: `forms`, a list of names. */
  const formsIn_ = (b: Record<string, unknown>): string[] | null =>
    Array.isArray(b.forms) && b.forms.every(f => typeof f === 'string') ? (b.forms as string[]) : null

  /** POST /api/forms/<hold|release|settle>: { page, forms, reason?, all?, agent? } */
  async function formWrite(action: string, req: IncomingMessage, res: ServerResponse) {
    const w = await writeOf(req, res)
    if (!w) return
    const { body, by } = w
    if (typeof body.page !== 'string') return sendJson(res, 400, { error: 'page: the page the forms are on' })
    const p = (await status(body.page)).find(x => x.page === body.page)
    if (!p) return sendJson(res, 404, { error: `no page ${body.page}` })
    const forms = formsIn_(body)
    try {
      if (action === 'settle') {
        if (!forms && body.all !== true) return sendJson(res, 400, { error: 'forms: the names to settle, or all: true' })
        const { event, forms: settled, skipped } = settleForms(project.eventsFile, p, forms ?? 'all', by)
        return sendJson(res, 200, { event, forms: settled, skipped })
      }
      if (!forms) return sendJson(res, 400, { error: 'forms: a list of form names' })
      if (action === 'hold') {
        if (typeof body.reason !== 'string') return sendJson(res, 400, { error: 'reason: why they are held' })
        return sendJson(res, 200, { event: holdForms(project.eventsFile, p, forms, body.reason, by) })
      }
      return sendJson(res, 200, { event: releaseForms(project.eventsFile, p, forms, by) })
    } catch (err) {
      if (err instanceof FormStateError) return sendJson(res, err.status, { error: err.message })
      throw err
    }
  }

  /** POST /api/handled: { ids, agent? } → { handled, already } */
  async function handledWrite(req: IncomingMessage, res: ServerResponse) {
    const w = await writeOf(req, res)
    if (!w) return
    const ids = w.body.ids
    if (!Array.isArray(ids) || !ids.every(i => typeof i === 'string')) return sendJson(res, 400, { error: 'ids: a list of event ids' })
    const events = readEvents(project.eventsFile)
    const done = handledIds(events)
    const missing = ids.filter(id => !events.some(e => e.id === id))
    if (missing.length) return sendJson(res, 404, { error: `no event ${missing.join(', ')} in the log` })
    const handled = ids.filter(id => !done.has(id)).map(id => handleEvent(project.eventsFile, events.find(e => e.id === id)!, w.by))
    return sendJson(res, 200, { handled, already: ids.filter(id => done.has(id)) })
  }

  /** POST /api/page: { page, markdown, agent? } → { page, file, url, created }. A page made is its writer's (subscribed). */
  async function pageWrite(req: IncomingMessage, res: ServerResponse) {
    const w = await writeOf(req, res)
    if (!w) return
    const { page: id, markdown } = w.body
    if (typeof markdown !== 'string') return sendJson(res, 400, { error: 'markdown: the page as text' })
    const name = typeof id === 'string' ? id.replace(/\.md$/, '').replace(/^\/+|\/+$/g, '') : ''
    const file = name && !name.split('/').some(part => !part || part === '.' || part === '..' || part === '-' || part === '_')
      ? inside(project.pagesDir, `${name}.md`)
      : null
    if (!file) return sendJson(res, 400, { error: 'page: a page name like plan or task/plan' })
    const created = !fs.existsSync(file)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, markdown)
    if (created && w.by && !subscriptions(readEvents(project.eventsFile)).some(e => e.page === name && e.by === w.by))
      appendEvent(project.eventsFile, { page: name, type: SUBSCRIBE, data: { own: true } }, 'cli', w.by)
    return sendJson(res, 200, { page: name, file, url: pageUrl(base, name), created })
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
  // An agent waiting for answers holds a connection to /api/listen (listeners.ts). Pages show what an
  // agent is waiting for from these, so nothing depends on the agent marking it.
  const registry = createRegistry()
  /** The agents' names (`workpad agent name`), as the log says now; told to the pages when they change. */
  let names = namesOf(readEvents(project.eventsFile))
  // each with the name its agent gave itself, for the page's list of who listens
  const listenersFor = (page: string | null): Listener[] =>
    registry.list(page).map(l => (l.agent && names.has(l.agent) ? { ...l, name: names.get(l.agent) } : l))

  // ---- channels ----------------------------------------------------------------------------------
  // A plugin that pushes answers into an agent session (a channel) holds a line to /api/channel for
  // it. Whether its messages reach the agent only the agent can say: `workpad agent ping` sends the
  // session's channels a ping with a code each (/api/ping { session }), the channel pushes it into
  // the session as a pong, and the agent confirms with the code (/api/ping { code }). Until then a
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

  // ---- live changes ------------------------------------------------------------------------------
  // The browser listens on a WebSocket at /api/live, each message `{ event, data }`. `change`: its
  // page changed; `events`: the log grew by an event of its page (or of a page it lists); `status`:
  // the log grew by another page's events only, which changes what waits elsewhere (its inbox), not
  // the page; `listeners`: an agent started or stopped waiting; `style`:
  // a stylesheet changed; `files`: files beside the pages that are no pages changed ({ urls }, their
  // addresses); `reload`: browser code changed; `scroll`: an agent shows the reader a place
  // on the page ({ to }); `elsewhere`: under a shared server, what waits in another project changed;
  // `attention`: what waits for the reader on the page, `{ items, upTo }` (PageStatus.attention),
  // after a change, events or listeners, when it is not what the tab was sent last.
  // /api/watch says the same as server-sent events, for a tab opened before
  // /api/live: it tells it to reload first, so it moves to the WebSocket (see ws.ts for why).

  /** A browser following its page; `pending`: what it will be told in a moment. */
  interface WatchClient {
    send(event: string, data?: unknown): void
    page: string
    isDir: boolean
    pending?: Set<string>
  }

  const clients = new Set<WatchClient>()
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
  function notify(client: WatchClient, kind: string) {
    client.pending ??= new Set()
    if (client.pending.size === 0)
      setTimeout(() => {
        const kinds = [...client.pending!]
        client.pending!.clear()
        for (const k of kinds) client.send(k)
        if (kinds.some(k => ATTENTION_AFTER.has(k))) void sendAttention(client)
      }, 60)
    client.pending.add(kind)
  }

  // what makes the attention list: the page, its events, who listens (a wait asking for a question
  // by name opens it again)
  const ATTENTION_AFTER = new Set(['change', 'events', 'listeners'])
  // the list each tab was sent last, as JSON: sent again only when it changed
  const attentionSent = new WeakMap<WatchClient, string>()
  async function sendAttention(client: WatchClient) {
    if (client.isDir || isRepoId(client.page) || client.page.startsWith('_/')) return
    let now: Awaited<ReturnType<typeof attention>>
    try {
      now = await attention(client.page)
    } catch (err) {
      console.error('attention:', err)
      return
    }
    const text = JSON.stringify(now)
    if (attentionSent.get(client) === text || !clients.has(client)) return
    attentionSent.set(client, text)
    client.send('attention', now)
  }
  const notifyAll = (kind: string) => {
    for (const c of clients) notify(c, kind)
  }
  // who listens shows on this project's pages, and, under a shared server, on the others' (onChange)
  registry.onChange(() => {
    notifyAll('listeners')
    onChange?.()
  })

  /** Does a tab show page `id`: it is that page, or a list of pages that holds it (the overview, a folder)? */
  const shows = (c: WatchClient, id: string) =>
    c.isDir ? !c.page || id.startsWith(c.page + '/') : c.page === id || c.page + '/index' === id || c.page === id + '/index'

  function pageChanged(id: string) {
    onChange?.()
    lookAgain()
    for (const c of clients) if (shows(c, id)) notify(c, 'change')
  }

  // The log's lines as last read for the tabs: what changed since (lines added, an agent's event
  // edited in place) is told to the tabs of the pages those events are on (`events`), and to the
  // others only that something changed elsewhere (`status`).
  const logLines = () => {
    let text: string
    try {
      text = fs.readFileSync(project.eventsFile, 'utf8')
    } catch {
      return []
    }
    // a line still being written is told once it is whole
    return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').slice(0, -1)
  }
  let logSeen = logLines()
  function logChanged() {
    const log = readEvents(project.eventsFile)
    // an agent named itself: the pages' lists of who listens say so
    const now = namesOf(log)
    if (JSON.stringify([...now]) !== JSON.stringify([...names])) {
      names = now
      notifyAll('listeners')
    }
    const before = logSeen
    const lines = (logSeen = logLines())
    // shorter: written anew (events taken out), every tab
    if (lines.length < before.length) return notifyAll('events')
    const changed: WpEvent[] = []
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === before[i] || !lines[i]!.trim()) continue
      try {
        changed.push(JSON.parse(lines[i]!))
      } catch {
        return notifyAll('events')
      }
    }
    if (!changed.length) return
    const concerned = new Set<string>()
    for (const e of changed) {
      // an event of no page (an agent's name, a role): every page may show it
      if (!e.page) return notifyAll('events')
      concerned.add(e.page)
      concerned.add(nowId(e.page, log))
      // a page that moved: its tabs at the old address hear it too
      if (e.type === MOVED && typeof e.data?.from === 'string') concerned.add(e.data.from)
    }
    for (const c of clients) notify(c, [...concerned].some(id => shows(c, id)) ? 'events' : 'status')
  }

  // A file beside the pages that is no page changed (a framed .html, the .css or .js it loads): the
  // open pages hear its address, `files` { urls }, and a frame that shows it loads again (the iframe
  // plugin's client.ts). A burst of writes (an agent's, an editor's save) is told once.
  const changedFiles = new Set<string>()
  let filesTimer: ReturnType<typeof setTimeout> | undefined
  function servedFileChanged(abs: string) {
    const url = site.urlOf(abs)
    if (!url) return
    // a message may show it (an image, a framed page): rendered anew
    forgetMessages()
    changedFiles.add(url)
    clearTimeout(filesTimer)
    filesTimer = setTimeout(() => {
      const urls = [...changedFiles]
      changedFiles.clear()
      for (const c of clients) c.send('files', { urls })
    }, 100)
  }

  /** A file in the project changed; `f` is its path relative to the project folder, with / separators. */
  function fileChanged(f: string) {
    if (!f.startsWith('.workpad/') && !FILTER.shows(f)) return
    if (f.startsWith('.workpad/')) {
      const inner = f.slice('.workpad/'.length)
      if (inner === 'events.ndjson') {
        onChange?.()
        return logChanged()
      }
      if (inner.startsWith('pages/')) {
        if (inner.endsWith('.md')) pageChanged(inner.slice('pages/'.length).replace(/\.md$/, ''))
        else servedFileChanged(path.join(project.dir, f))
        return
      }
      if (OWN_FILES.has(inner) || pluginDirs.has(inner.split('/')[0]!)) return
      // the config, or something it imports
      return onSourceChange(path.join(project.dir, f))
    }
    if (!FILES) return
    // a repository file; its folder's listing shows it too
    pageChanged(`-/${f}`)
    const parent = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''
    pageChanged(`-${parent ? '/' + parent : ''}`)
  }

  // With files on, the whole project folder is watched (repository views stay live); with files off,
  // only .workpad/, so a project in a large folder such as the home folder stays cheap. A folder
  // that holds nothing shown (node_modules, .git, what the config's `files` leaves out: src/files.ts)
  // is never watched: an install or a checkout changes thousands of files there that nothing shows.
  // How, by platform (watchByFolder): on Linux a recursive watch is one inotify watch per folder
  // below it, node_modules and nested checkouts' dependencies too (10 checkouts: 113,899 watches,
  // the first request blocked for minutes while they were set up), so each folder that can hold
  // something shown is watched on its own, at any depth, found without blocking, and one made later
  // too. On macOS a recursive watch is a single FSEvents stream, cheap however deep, and a watch
  // per folder would rebuild it at every one added: the project folder is watched without
  // recursing, each folder in it that can hold something shown recursively, and what is left out
  // deeper down (a package's own node_modules) is passed over (fileChanged), cheaply.
  let FILES: boolean | null = null
  // which of the project's files are shown (the config's `files`, src/files.ts)
  let FILTER: FileFilter = fileFilter()
  // a watcher per folder watched, by its path in the project folder ('' the project folder itself)
  let projectWatchers = new Map<string, fs.FSWatcher>()
  // counts each setFiles: a walk still finding folders for an earlier one stops
  let watchRound = 0
  function setFiles(files: boolean, filter: FileFilter = fileFilter()) {
    if (files === FILES && filter.key === FILTER.key) return
    FILES = files
    FILTER = filter
    const round = ++watchRound
    for (const w of projectWatchers.values()) {
      w.close()
      watchers.delete(w)
    }
    projectWatchers = new Map()
    const drop = (key: string) => {
      for (const [k, w] of projectWatchers)
        if (k === key || k.startsWith(key + '/')) {
          w.close()
          watchers.delete(w)
          projectWatchers.delete(k)
        }
    }
    const add = (key: string, dir: string, recursive: boolean, prefix: string) => {
      try {
        const w = fs.watch(dir, { recursive }, (evt, filename) => {
          if (!filename) return
          const name = filename.toString().replace(/\\/g, '/')
          fileChanged(prefix + name)
          // a folder made, removed or made again in a folder watched on its own: watched afresh, if it is there
          if (!recursive && evt === 'rename') {
            const child = prefix + name
            drop(child)
            watchFolder(child)
          }
        })
        // a folder that goes: its watcher with it
        w.on('error', err => {
          outOfWatches(err)
          drop(key)
        })
        projectWatchers.set(key, w)
        watchers.add(w)
      } catch (err) {
        outOfWatches(err) /* else gone meanwhile */
      }
    }
    const isDir = (dir: string) => {
      try {
        return fs.statSync(dir).isDirectory()
      } catch {
        return false
      }
    }
    // a folder in the project folder (`src`, `src/lib` by folder): watched, if it can hold something shown
    const watchFolder = (rel: string) => {
      if (round !== watchRound || projectWatchers.has(rel)) return
      if (rel !== '.workpad' && !FILTER.mayHold(rel)) return
      const top = !rel.includes('/')
      if (!top && !watchByFolder) return
      const dir = path.join(project.dir, rel)
      if (!isDir(dir)) return
      // .workpad recursively, everywhere: it is small, and its pages' folders come and go
      if (rel === '.workpad' || !watchByFolder) return add(rel, dir, true, rel + '/')
      add(rel, dir, false, rel + '/')
      void walk(rel)
    }
    // the folders in a folder watched on its own, each watched in turn; read off the event loop
    const walk = async (rel: string) => {
      let ents: fs.Dirent[]
      try {
        ents = await fs.promises.readdir(path.join(project.dir, rel), { withFileTypes: true })
      } catch {
        return
      }
      for (const ent of ents) if (ent.isDirectory()) watchFolder(rel ? `${rel}/${ent.name}` : ent.name)
    }
    if (!files) return add('.workpad', project.wp, true, '.workpad/')
    add('', project.dir, false, '')
    // the folders in the project folder at once, as it starts; deeper ones as they are found
    for (const ent of fs.readdirSync(project.dir, { withFileTypes: true })) if (ent.isDirectory()) watchFolder(ent.name)
  }

  // A served page's folder is watched on its own too, once the page is served (opened, or followed
  // over its live channel), besides the watch over .workpad/ as a whole: on some file systems (a
  // container's mount, as OrbStack's) that watch hears nothing of a folder made and written into at
  // once, so a page there would never go live. A folder not there yet is watched through the nearest
  // one above it in the pages folder, and itself once it is made, its pages then told they changed
  // (what was written before its watch began). Twice told is once: notify gathers what it tells.
  const pageFolders = new Map<string, fs.FSWatcher>()
  // a folder watched → the folders below it that served pages wait for
  const awaitedIn = new Map<string, Set<string>>()
  const isFolder = (dir: string) => {
    try {
      return fs.statSync(dir).isDirectory()
    } catch {
      return false
    }
  }
  /** Watch the folder of page `id` (and the folder `id` names, when it is one). */
  function watchPage(id: string) {
    const target = inside(project.pagesDir, id)
    if (!target) return
    watchPageFolder(target === project.pagesDir ? target : path.dirname(target))
    if (target !== project.pagesDir && isFolder(target)) watchPageFolder(target)
  }
  function watchPageFolder(folder: string, made = false) {
    let at = folder
    while (at !== project.pagesDir && within(at, project.pagesDir) && !isFolder(at)) at = path.dirname(at)
    if (!within(at, project.pagesDir)) return
    if (at !== folder) {
      if (!awaitedIn.has(at)) awaitedIn.set(at, new Set())
      awaitedIn.get(at)!.add(folder)
    }
    if (pageFolders.has(at)) return
    const rel = (name: string) => path.relative(project.dir, path.join(at, name)).split(path.sep).join('/')
    let w: fs.FSWatcher
    try {
      w = fs.watch(at, {}, (_evt, name) => {
        if (name) fileChanged(rel(String(name)))
        // gone: watched again once a page in it is served
        if (!isFolder(at)) return drop()
        // a folder a served page waits for may be there now
        const awaited = awaitedIn.get(at)
        if (awaited) {
          awaitedIn.delete(at)
          for (const f of awaited) watchPageFolder(f, true)
        }
      })
    } catch {
      return
    }
    const drop = () => {
      w.close()
      watchers.delete(w)
      if (pageFolders.get(at) === w) pageFolders.delete(at)
    }
    w.on('error', drop)
    pageFolders.set(at, w)
    watchers.add(w)
    // made a moment ago: what was written in it before its watch began
    if (made)
      for (const name of fs.readdirSync(at)) if (name.endsWith('.md')) fileChanged(rel(name))
  }

  // What a plugin or the config is made of changed. A stylesheet reloads in place; a browser module
  // reloads the pages; anything else loads the config afresh and re-renders open pages.
  let reloadTimer: ReturnType<typeof setTimeout> | undefined
  async function onSourceChange(file: string) {
    if (within(file, project.pagesDir)) return
    if (path.dirname(file) === project.wp && OWN_FILES.has(path.basename(file))) return
    if ([...pluginDirs].some(name => within(file, path.join(project.wp, name)))) return
    forgetMessages()
    if (file.endsWith('.css')) return notifyAll('style')
    if (file.endsWith('.md')) return notifyAll('change')
    if (file === RUNTIME || assets.has(file)) return notifyAll('reload')
    // a build writes several files at once: load the config once they are all there
    clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      loader.invalidate()
      config().then(() => notifyAll('change'))
    }, 80)
  }

  // The engine's own files, when it runs from source: what a config loads from it runs from source
  // too (the plugins), and the browser code from its build (npm run dev). A change to
  // either reloads what it is made of, like a project's own files.
  const ENGINE_BUILD = path.join(ENGINE_DIR, 'dist')
  const ENGINE_WATCHED = !FROM_SOURCE ? [] : [ENGINE_BUILD, ...['plugins'].map(d => path.join(ENGINE_DIR, d))]
  for (const dir of ENGINE_WATCHED) watch(dir, { recursive: true }, name => onSourceChange(path.join(dir, name)))

  // ---- http --------------------------------------------------------------------------------------

  function send(res: ServerResponse, status: number, body: string | Buffer, type = 'text/html; charset=utf-8') {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
    res.end(body)
  }
  const sendJson = (res: ServerResponse, status: number, data: unknown) =>
    send(res, status, JSON.stringify(data), 'application/json')
  const sendFile = (res: ServerResponse, file: string) =>
    send(res, 200, fs.readFileSync(file), MIME[path.extname(file).toLowerCase()] || 'application/octet-stream')

  function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > 1e6) {
          reject(new Error('body too large'))
          req.destroy()
        } else chunks.push(c)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', reject)
    })
  }

  /** What a page id resolves to, or why it does not: the response to send instead. */
  type Resolved = { page: StoredPage } | { raw: string } | { redirect: string } | { notFound: string }

  async function resolve(id: string, requested: string): Promise<Resolved> {
    await config()
    if (!isRepoId(id) && !id.startsWith('_/')) watchPage(id)
    if (isRepoId(id) && !FILES)
      return { notFound: 'This project does not serve its files: its config sets files: false.' }
    if (id === '_/docs') {
      // how pages are written, then each plugin's own docs, with their examples rendered live
      const { pages, plugins } = await docs()
      const source = [
        pages ?? '',
        ...plugins.filter(p => p.docs).map(p => `<a id="plugin-${p.name}"></a>\n\n${p.docs}`),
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

  // ---- chat messages, rendered once ---------------------------------------------------------------
  // A chat message renders the same as long as what it is rendered from stays: its text, where it is
  // (its page and chat, and for an agent's, the number its unnamed forms start from), the config
  // (each load renders anew) and which of the project's files are shown. Each is kept by its event's
  // id (a reader's by its text, which is all it is rendered from), so a page with a long chat
  // renders only what is new or edited; a message replaced by another goes once it is seen to be.
  // What a message's blocks read besides (a file beside the pages, the config's imports) changing
  // forgets them all (servedFileChanged, onSourceChange).
  type MessageRender = Awaited<ReturnType<NonNullable<LoadedConfig['pages']>['agentMessage']>>
  type ReaderRender = Awaited<ReturnType<NonNullable<LoadedConfig['pages']>['message']>>
  const MESSAGES_KEPT = 5000
  let messagesBy: unknown = null
  const agentRenders = new Map<string, { key: string; got: Promise<MessageRender> }>()
  const readerRenders = new Map<string, Promise<ReaderRender>>()
  function forgetMessages() {
    agentRenders.clear()
    readerRenders.clear()
  }
  /** The kept renders, for `pages`: none kept from another config. */
  function messagesOf(pages: NonNullable<LoadedConfig['pages']>) {
    if (pages !== messagesBy) {
      forgetMessages()
      messagesBy = pages
    }
  }
  /** Keep `got` under `id`, the oldest let go past the limit; forgotten again if it fails. */
  function keep<T>(map: Map<string, T>, id: string, value: T, got: Promise<unknown>) {
    map.delete(id)
    if (map.size >= MESSAGES_KEPT) map.delete(map.keys().next().value!)
    map.set(id, value)
    got.catch(() => {
      if (map.get(id) === value) map.delete(id)
    })
  }

  /** A reader's message (a comment, a chat message) as HTML, rendered once per text. */
  function readerMessage(pages: NonNullable<LoadedConfig['pages']>, text: string): Promise<ReaderRender> {
    messagesOf(pages)
    let got = readerRenders.get(text)
    if (!got) keep(readerRenders, text, (got = pages.message(text, context())), got)
    return got
  }

  /**
   * The agent's chat messages `ids`, each as a small page (Pages.agentMessage), from the log
   * `events`; null for an id that is no message of the agent's.
   */
  function agentMessages(pages: NonNullable<LoadedConfig['pages']>, events: WpEvent[], ids: string[]) {
    messagesOf(pages)
    const byId = new Map(events.map(e => [e.id, e]))
    // each chat's messages shown, and the number each one's unnamed forms start from: once per chat
    const chats = new Map<string, { firsts: Map<string, number>; next: number }>()
    const firstOf = (e: WpEvent) => {
      const chat = String(e.data.chat)
      const at = `${e.page}\0${chat}`
      let numbered = chats.get(at)
      if (!numbered) {
        const firsts = new Map<string, number>()
        let next = 1
        for (const x of agentMessagesIn(events, e.page, chat)) {
          firsts.set(x.id, next)
          next += formsIn(String(x.data.text ?? '')).filter(f => !f.name).length
        }
        // the messages another replaced are no longer asked for
        for (const x of events)
          if (x.page === e.page && isAgentMessage(x) && x.data.chat === chat && !firsts.has(x.id)) agentRenders.delete(x.id)
        chats.set(at, (numbered = { firsts, next }))
      }
      // a replaced message asked for all the same: numbered after the chat's others
      return numbered.firsts.get(e.id) ?? numbered.next
    }
    return ids.map(id => {
      const e = byId.get(id)
      if (!e || !isAgentMessage(e)) return null
      const chat = String(e.data.chat)
      const text = String(e.data.text ?? '')
      const first = firstOf(e)
      const key = JSON.stringify([text, e.page, chat, first, FILES, FILTER.key])
      const kept = agentRenders.get(e.id)
      if (kept?.key === key) return kept.got
      const file = e.page.startsWith('-/')
        ? path.join(project.dir, e.page.slice(2))
        : path.join(project.pagesDir, `${e.page}.md`)
      const got = pages.agentMessage(text, context(), { page: e.page, file, chat, first, prefix: `m${e.id}-` })
      keep(agentRenders, e.id, { key, got }, got)
      return got
    })
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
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
      if (auth.handle(req, res, p, q)) return
      if (p.startsWith('/api/')) {
        const hooks = await pluginHooks()
        if (await dispatch(routeTable(hooks), req, res, url, auth.authorized, hit => routeContext(hooks, hit, req))) return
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
      if (p === '/api/health')
        return sendJson(res, 200, { ok: true, dir: project.dir, pid: process.pid, version: VERSION, base })
      if (p === '/api/events' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req))
        if (!body.type) return sendJson(res, 400, { error: 'event type required' })
        // the browser sends it again when it heard nothing back: appended once, the same answer twice
        const again = isEventId(body.id) ? appended.get(body.id) : undefined
        if (again) return sendJson(res, 200, again)
        // an event without the data its type requires shows nowhere (a chat message with no text)
        const refused = refusal(body.type, body.data, (await config()).requires)
        if (refused) return sendJson(res, 400, { error: refused })
        const event = appendEvent(project.eventsFile, body)
        appended.set(event.id, event)
        if (appended.size > APPENDED_KEPT) appended.delete(appended.keys().next().value!)
        return sendJson(res, 200, event)
      }
      // an agent shows the reader a place on a page: every tab with it open scrolls there
      // ({ page, to }: a heading's text, a form's name or any text) → { tabs }
      if (p === '/api/scroll' && req.method === 'POST') {
        const { page: id, to } = JSON.parse(await readBody(req)) as { page?: unknown; to?: unknown }
        if (typeof id !== 'string' || typeof to !== 'string' || !to.trim())
          return sendJson(res, 400, { error: 'page and to required' })
        // in the log, so a tab that isn't connected now (a server restarting, a background tab
        // whose browser holds its timers) still scrolls there once it is back; a page loaded later
        // doesn't (see the runtime)
        appendEvent(project.eventsFile, { page: id, type: SCROLL, data: { to } }, 'cli')
        let tabs = 0
        for (const c of clients) if (!c.isDir && (c.page === id || c.page + '/index' === id)) tabs++
        return sendJson(res, 200, { tabs })
      }
      // messages (comments, chat) written in markdown, as HTML: { texts } → { html, styles }
      if (p === '/api/markdown' && req.method === 'POST') {
        const { texts } = JSON.parse(await readBody(req)) as { texts?: unknown }
        if (!Array.isArray(texts)) return sendJson(res, 400, { error: 'texts: an array of strings' })
        const { pages } = await config()
        const out = await Promise.all(
          texts.map(t =>
            pages
              ? readerMessage(pages, String(t ?? ''))
              : Promise.resolve({ html: String(html`${String(t ?? '')}`), styles: [] }),
          ),
        )
        return sendJson(res, 200, { html: out.map(o => o.html), styles: [...new Set(out.flatMap(o => o.styles))] })
      }
      // markdown a plugin's client puts in what it draws (Api.blocks), rendered with every block as
      // on the page: { page, texts } → { html, islands, styles, problems }, `problems` what is wrong
      // in each text, as a page's render says (a command checks markdown with it before it writes)
      if (p === '/api/blocks' && req.method === 'POST') {
        const { page: id, texts } = JSON.parse(await readBody(req)) as { page?: unknown; texts?: unknown }
        if (typeof id !== 'string' || !Array.isArray(texts))
          return sendJson(res, 400, { error: 'page: a page id; texts: an array of strings' })
        const { pages } = await config()
        if (!pages)
          return sendJson(res, 200, { html: texts.map(() => ''), islands: {}, styles: [], problems: texts.map(() => []) })
        // the page's file, which relative files resolve from: never one outside the project
        const file = id.startsWith('-/') ? inside(project.dir, id.slice(2)) : inside(project.pagesDir, `${id}.md`)
        if (!file) return sendJson(res, 400, { error: `no page ${id}` })
        const out = await Promise.all(
          texts.map(t => {
            const text = String(t ?? '')
            // islands keyed by the text, so the same text asked again mounts the same way
            const prefix = `b${crypto.createHash('sha1').update(text).digest('hex').slice(0, 10)}-`
            return pages.blocks(text, context(), { page: id, file, prefix })
          }),
        )
        return sendJson(res, 200, {
          html: out.map(o => o.html),
          islands: Object.assign({}, ...out.map(o => o.islands)),
          styles: [...new Set(out.flatMap(o => o.styles))],
          problems: out.map(o => o.problems),
        })
      }
      if (p === '/api/messages' && req.method === 'POST') {
        // the agent's chat messages, by id, each as a small page (Pages.agentMessage); '' for an id
        // that is no message of the agent's
        const { ids } = JSON.parse(await readBody(req)) as { ids?: unknown }
        if (!Array.isArray(ids)) return sendJson(res, 400, { error: 'ids: an array of event ids' })
        const { pages } = await config()
        // its unnamed forms are numbered after those of the agent's earlier messages in the chat
        const out = pages
          ? await Promise.all(agentMessages(pages, readEvents(project.eventsFile), ids.map(String)))
          : ids.map(() => null)
        return sendJson(res, 200, {
          html: out.map(o => o?.html ?? ''),
          islands: Object.assign({}, ...out.map(o => o?.islands ?? {})),
          styles: [...new Set(out.flatMap(o => o?.styles ?? []))],
        })
      }
      // the API's lists (state.ts): projects, pages, forms, chats, subscriptions, agents
      const list = /^\/api\/(\w+)$/.exec(p)?.[1]
      if (req.method === 'GET' && list && (API_LISTS as readonly string[]).includes(list))
        return sendJson(res, 200, await readList(list as ApiList, q))
      if (req.method === 'POST' && /^\/api\/forms\/(hold|release|settle)$/.test(p))
        return formWrite(p.slice('/api/forms/'.length), req, res)
      if (p === '/api/handled' && req.method === 'POST') return handledWrite(req, res)
      if (p === '/api/page' && req.method === 'POST') return pageWrite(req, res)
      if (p === '/api/move' && req.method === 'POST') return moveWrite(req, res)
      if (p === '/api/anchors') {
        const r = await resolve(q.page ?? '', '/')
        if (!('page' in r)) return sendJson(res, 404, { error: 'notFound' in r ? r.notFound : 'not a page' })
        return sendJson(res, 200, anchorsOf(String((await render(r.page)).out.html)))
      }
      // the log as it grows, as server-sent events (`event: event`, its data a LiveEvent)
      if (p === '/api/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
        res.write(': streaming\n\n')
        const stop = stream(q, e => res.write(`event: event\nid: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`))
        const ping = setInterval(() => res.write(': ping\n\n'), 25000)
        const end = () => {
          stop()
          clearInterval(ping)
          streams.delete(close)
        }
        const close = () => {
          end()
          res.end()
        }
        streams.add(close)
        req.on('close', end)
        return
      }
      if (p === '/api/events') {
        const { events: log, text } = readLog(project.eventsFile)
        // an old id of a page that moved: the page it is now
        if (q.page) q.page = nowId(q.page, log)
        // `type` and `kind` may be several, comma-separated (state.ts); `page` and `exact` as ever
        const wanted = (e: WpEvent) => matches(e, { ...q, type: null }) && matchesQuery(e, q)
        if (q.cursor === undefined) {
          // the marks as the events after `since` make them; the names as the whole log gives them
          const all = after(log, q.since)
          return sendJson(res, 200, all.filter(wanted).map(marked(all, namesOf(log))))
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
          return sendJson(res, 200, { full: true, events: log.filter(wanted).map(marked(log)), cursor })
        const before = log.slice(0, at).filter(wanted)
        const [then, now] = [before.map(marked(log.slice(0, at))), before.map(marked(log))]
        const marks: Record<string, Marks> = {}
        for (let i = 0; i < now.length; i++) {
          const m = marksOf(now[i]!)
          if (JSON.stringify(m) !== JSON.stringify(marksOf(then[i]!))) marks[now[i]!.id] = m
        }
        return sendJson(res, 200, { events: fresh.filter(wanted).map(marked(log)), marks, cursor })
      }
      if (p === '/api/docs') return sendJson(res, 200, await docs())
      if (p === '/api/status') return sendJson(res, 200, await status(q.page || null))
      if (p === '/api/listeners') return sendJson(res, 200, listenersFor(q.page ?? null))
      // what waits for the reader on a page, as its tabs are sent it (`attention` on the live channel)
      if (p === '/api/attention') return sendJson(res, 200, await attention(nowId(q.page ?? '')))
      if (p === '/api/stamps') return sendJson(res, 200, stamps())
      // the plugins' event types handed to an agent, as this server counts them in its status: a
      // hand-out that runs for long (a channel) takes them from here too (liveForAgent in bin/workpad.ts)
      if (p === '/api/handed-out') return sendJson(res, 200, [...(await config()).handedOut])
      if (p === '/api/listen' && url.searchParams.has('unfollowed')) {
        // on the pages no one follows, told which they are as they change
        const stop = unfollowed(listenerOf(url.searchParams), pages =>
          stream.send('pages', { projects: pages.length ? [{ dir: project.dir, base, pages }] : [] }),
        )
        const stream = holdStream(req, res, () => {
          stop()
          streams.delete(stream.end)
        })
        streams.add(stream.end)
        return
      }
      if (p === '/api/listen') {
        // any number listen on a page; each is a listener for as long as its connection is open
        // on a page that moved, as the page it is now
        const l = listenerOf(url.searchParams)
        const remove = registry.add(l.page ? { ...l, page: nowId(l.page) } : l)
        const stream = holdStream(req, res, () => {
          remove()
          streams.delete(stream.end)
        })
        streams.add(stream.end)
        return
      }
      // the channels open now, for `workpad claude doctor`: whose session, and whether a ping confirmed it
      if (p === '/api/channels')
        return sendJson(
          res,
          200,
          [...channels.values()].map(c => ({ session: c.session, confirmed: c.confirmed })),
        )
      if (p === '/api/channel') {
        const id = q.id
        if (!id || !q.session) return sendJson(res, 400, { error: 'id and session required' })
        const stream = holdStream(req, res, () => {
          if (channels.get(id) === channel) channels.delete(id)
          streams.delete(stream.end)
        })
        // one that was confirmed before (this server restarted) says so
        const channel: Channel = { session: q.session, confirmed: 'confirmed' in q, send: stream.send }
        channels.set(id, channel)
        streams.add(stream.end)
        return
      }
      // { session }: ping its channels → { sent } or { confirmed } (one is already); { code }: the
      // agent got the pong → { confirmed }. With { role, values }: the agent's role from now on
      // (roles.ts), checked against the config's; a confirmed channel without one, none: every page
      if (p === '/api/ping' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req)) as { session?: unknown; code?: unknown; role?: unknown; values?: unknown }
        const given = typeof body.role === 'string' ? body.role : null
        const values = (typeof body.values === 'object' && body.values !== null ? body.values : {}) as Record<string, string>
        if (given !== null) {
          try {
            checkRole((await config()).roles, given, values)
          } catch (err) {
            return sendJson(res, 400, { error: (err as Error).message })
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
          if (!channel) return sendJson(res, 404, { error: `no ping with code ${body.code} waits` })
          for (const [code, to] of pings) if (to === id) pings.delete(code)
          channel.confirmed = true
          channel.send('confirmed', {})
          keepRole(channel.session, true)
          return sendJson(res, 200, { confirmed: true, agent: channel.session })
        }
        if (typeof body.session !== 'string') return sendJson(res, 400, { error: 'session or code required' })
        keepRole(body.session, false)
        const theirs = [...channels].filter(([, c]) => c.session === body.session)
        if (theirs.some(([, c]) => c.confirmed)) {
          keepRole(body.session, true)
          return sendJson(res, 200, { confirmed: true, agent: body.session })
        }
        for (const [id, c] of theirs) {
          const code = pingCode()
          pings.set(code, id)
          c.send('ping', { code })
        }
        return sendJson(res, 200, { sent: theirs.length, agent: body.session })
      }
      // a page's source rendered as page `page` would be, before its file holds it (`workpad new
      // --file` checks it so): { page, source } → what GET /api/render answers
      if (p === '/api/render' && req.method === 'POST') {
        const { page: id, source } = JSON.parse(await readBody(req)) as { page?: unknown; source?: unknown }
        if (typeof id !== 'string' || !id || isRepoId(id) || typeof source !== 'string')
          return sendJson(res, 400, { error: 'page and source required' })
        await config()
        const page = pageOf(id, path.join(project.pagesDir, `${id}.md`), source, null)
        const { out, notices } = await render(page)
        return sendJson(res, 200, { ...out, notices, mtime: null, frontmatter: frontmatterOf(page) })
      }
      // a page was made (`workpad new`): the tabs open on other pages say so, with its title. A
      // message to the open tabs, not kept. { page } → { tabs }
      if (p === '/api/created' && req.method === 'POST') {
        const { page: id } = JSON.parse(await readBody(req)) as { page?: unknown }
        if (typeof id !== 'string' || !id || isRepoId(id)) return sendJson(res, 400, { error: 'page required' })
        const { pages: renderer } = await config()
        const { title } = questionsOf(renderer, id, path.join(project.pagesDir, `${id}.md`))
        let tabs = 0
        for (const c of clients)
          if (c.isDir || (c.page !== id && c.page + '/index' !== id)) {
            c.send('created', { page: id, title })
            tabs++
          }
        return sendJson(res, 200, { tabs })
      }
      if (p === '/api/page' || p === '/api/render') {
        const r = await resolve(q.page ?? '', '/')
        if (!('page' in r)) return sendJson(res, 404, { error: 'notFound' in r ? r.notFound : 'not a page' })
        if (p === '/api/page') return sendJson(res, 200, r.page)
        const { out, notices } = await render(r.page)
        return sendJson(res, 200, { ...out, notices, mtime: r.page.mtime, frontmatter: frontmatterOf(r.page) })
      }
      if (p === '/api/watch') {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
          connection: 'keep-alive',
        })
        res.write(': connected\n\n')
        const client: WatchClient = {
          send: (event, data = {}) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          page: q.page || '',
          isDir: 'dir' in q,
        }
        clients.add(client)
        // a tab from before /api/live: onto the WebSocket, which leaves its connection free
        client.send('reload')
        const ping = setInterval(() => res.write(': ping\n\n'), 25000)
        const end = () => {
          clearInterval(ping)
          clients.delete(client)
          streams.delete(end)
        }
        streams.add(() => {
          end()
          res.end()
        })
        req.on('close', end)
        return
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
        return send(res, 404, await page(req, missing, await render(missing)))
      }
      return send(res, 200, await page(req, r.page, await render(r.page)))
    } catch (err) {
      console.error(err)
      send(res, 500, String((err as Error)?.stack || err), 'text/plain')
    }
  }

  /**
   * An upgrade to a WebSocket: the live channel, /api/live, from a page of this server's (see
   * ws.ts), or a plugin's route under /api/<plugin>/ (see upgrade.ts).
   */
  function upgrade(req: IncomingMessage, conn: Duplex, head: Buffer) {
    const url = new URL((req.url ?? '/').replace(/^\/+/, '/'), 'http://localhost')
    const p = decodeURIComponent(url.pathname)
    if (p !== '/api/live')
      return void upgradeToRoute(url, req, conn, head).catch(err => {
        console.error(err)
        conn.destroy()
      })
    // no CORS for a WebSocket: any site could open one to localhost, so the origin is checked here
    if (!sameSite(req, origins())) return refuse(conn, 403, 'Forbidden')
    const socket = accept(req, conn)
    if (!socket) return
    const client: WatchClient = {
      send: (event, data = {}) => socket.send(JSON.stringify({ event, data })),
      page: url.searchParams.get('page') ?? '',
      isDir: url.searchParams.has('dir'),
    }
    if (!isRepoId(client.page) && !client.page.startsWith('_/')) watchPage(client.page)
    clients.add(client)
    const stop = () => socket.close()
    streams.add(stop)
    socket.onClose(() => {
      clients.delete(client)
      streams.delete(stop)
    })
  }

  /**
   * A plugin route's WebSocket: a GET upgrade to a route of the path, checked as its request is (the
   * token, unless it says auth: false) and, always, for its origin.
   */
  async function upgradeToRoute(url: URL, req: IncomingMessage, conn: Duplex, head: Buffer) {
    // no CORS for a WebSocket: any site could open one to localhost, so the origin is checked here
    if (!sameSite(req, origins())) return refuse(conn, 403, 'Forbidden')
    const hooks = await pluginHooks()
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
      return !!FILES
    },
    touch() {
      for (const c of clients) if (c.isDir && !c.page) notify(c, 'change')
    },
    elsewhere: () => notifyAll('elsewhere'),
    addListener: l => registry.add(l),
    onListeners: fn => registry.onChange(fn),
    unfollowed,
    status: (page = null) => status(page),
    conversations: (page = null) => conversations(page),
    read: readList,
    stream,
    config,
    build: options => build({ project, config, hooks: pluginHooks, files: () => !!FILES }, options),
    close() {
      for (const w of watchers) w.close()
      watchers.clear()
      for (const stop of [...streams]) stop()
      clearTimeout(reloadTimer)
    },
  }
}
