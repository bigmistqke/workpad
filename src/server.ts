/**
 * The server of one project, as a request handler.
 *
 * The server of one project, as a request handler: `createServer(project)` gives one, and
 * `start` in serve.ts makes it listen on a port. Nothing happens on import, and a server's state
 * (listeners, open pages, watchers) lives in it, so tests can make one for a throwaway project and
 * send it requests.
 *
 *   /                the overview: the project's pages
 *   /<page>          a page from .workpad/pads/<page>.md
 *   /-/<path>        a file of the project, from the repository (unless the config sets files: false)
 *   /_/docs          how to write pages here: markdown, and each plugin's docs
 *   /_/file/<path>   a file a plugin asked to serve (its client, a stylesheet)
 *   /_/auth          sets the project's token as a cookie (see auth.ts)
 *   /api/wp/health  the server's health: which project, its process and version
 *   /api/<plugin>/…  a plugin's own routes (see PluginRoute in define.ts), WebSockets too
 *   /api/wp/…   the core's own plugin (core.ts): the stored page, its render, events, live
 *                    changes; and the API onto the project's state (state.ts, guide/api.md):
 *                    its pages, forms, chats, agents, a stream of its events, and what an
 *                    agent writes (a page, a form's state)
 *
 * The core reads pages as they are stored and renders them as markdown, with the blocks the project's
 * plugins bring (pages.ts). When the config fails to load, a page shows as its raw
 * text.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import path from 'node:path'
import type { Project } from './config.ts'
import type { EventQuery, LiveEvent } from './state.ts'
import { createConfigLoader, type LoadedConfig } from './loader.ts'
import { createAuth } from './auth.ts'
import type { FileFilter, FilesConfig } from './files.ts'
import { build, type BuildResult } from './build.ts'
import { servedSite } from './site.ts'
import type { IndexChat, Listener, PadStatus, PadsSource, BuildConfig } from './define.ts'
import { API_LISTS, type ApiList } from './core.ts'
import { changes, type ServerContext } from './server/context.ts'
import { createPlugins } from './server/plugins.ts'
import { createBrowserFiles } from './server/browser-files.ts'
import { createRendering } from './server/rendering.ts'
import { createMessages } from './server/messages.ts'
import { createProjectApi } from './server/project-api.ts'
import { createListening } from './server/listening.ts'
import { createLive } from './server/live.ts'
import { WATCH_BY_FOLDER, createWatching } from './server/watching.ts'
import { createHttp } from './server/http.ts'

export type { BuildResult }

/** A project's server: its request handler, and what it knows. */
export interface WorkpadServer {
  /** answer one request */
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>
  /** answer one upgrade request (the HTTP server's 'upgrade' event): the page's live channel, or a plugin route's WebSocket */
  upgrade(req: IncomingMessage, conn: Duplex, head: Buffer): void
  /** what is open on each page (or on `page` and below), as /api/wp/status gives it */
  status(page?: string | null): Promise<PadStatus[]>
  /** the same, with the chats with messages on those pages, the latest active first (src/conversations.ts) */
  conversations(page?: string | null): Promise<{ statuses: PadStatus[]; chats: IndexChat[] }>
  /**
   * A list the API answers with (state.ts), as GET /api/wp/<what> gives it: `projects`, `pads`,
   * `forms`, `chats`, `subscriptions` or `agents`, filtered by the query. The root's server asks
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
   * Hold a listener that is not a connection to this server: the root's server's listen over a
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
  /** tell the open pages that what waits in another project of the root's server changed */
  elsewhere(): void
  /** stop watching and end the live connections; the server answers nothing after */
  close(): void
}

export { API_LISTS, type ApiList }

/** How a server is mounted: on a port of its own (the default), or under a path of a server of the root. */
export interface ServerOptions {
  /** the path every URL it makes starts with, without a trailing slash: '' (its own port) or `/rg/develop` */
  base?: string
  /** the entry of a server of the root the project is in */
  entry?: string
  /** how the project is known in its entry: `worktrees › cmux` (default: its name) */
  label?: string
  /** what the project is called, over its folder's or config's name (the root's server's own: workpad) */
  name?: string
  /** serve and watch the project's files, over the config's `files` */
  files?: boolean
  /** which of the project's files are served and watched when its config doesn't say (its entry's `files`); default true */
  filesDefault?: boolean | FilesConfig
  /** watch the project's files folder by folder, not recursively (default: by platform, WATCH_BY_FOLDER) */
  watchByFolder?: boolean
  /** the overview at / lists these instead of the project's pages (the root's server's own project) */
  overview?: () => Promise<Pick<PadsSource, 'projects' | 'remotes' | 'note'>>
  /** a page of the project changed, or its log grew: the root's server's overview follows it */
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
  // Each part is in src/server/, made here in the order the server's state was always set up in; a
  // part reaches another's through the arrow functions below, called only once all are made.
  const projectName = () => name ?? project.name
  const loader = createConfigLoader(project, { files: filesDefault })
  const auth = createAuth(project.wp, base, origins)
  // what close() stops, besides the watchers (server/watching.ts): the live connections' pings and responses
  const streams = new Set<() => void>()
  const hold = (end: () => void) => {
    streams.add(end)
    return () => void streams.delete(end)
  }
  const { hear, tell } = changes()
  /** The loaded config. Also applies its `files` setting to what is served and watched. */
  const config = async (): Promise<LoadedConfig> => {
    const c = await loader.config()
    watching.setFiles(filesOption ?? c.files, c.fileFilter, watching.sourceFolders())
    browserFiles.setPublicDirs([...c.publicDirs.values()])
    return c
  }
  const ctx: ServerContext = { project, base, projectName, config, tell }

  // the plugins, and what the core's own plugin asks of the server (Core in core.ts)
  const plugins = createPlugins(ctx, {
    auth,
    hear,
    follow: (page, options) => liveChanges.followPage(page, options),
    core: {
      eventsFile: project.eventsFile,
      nowId: (id, log) => api.nowId(id, log),
      attention: id => rendering.attention(id),
      status: page => rendering.status(page),
      listeners: page => listening.listenersFor(page),
      followers: page => listening.followersFor(page),
      read: (what, q) => api.readList(what, q),
      channels: () => listening.channelsOpen(),
      handedOut: async () => [...(await config()).handedOut],
      stamps: () => browserFiles.stamps(),
      docs: () => api.docs(),
      markdown: texts => messages.markdown(texts),
      page: id => http.pageById(id),
      render: (id, source) => http.renderById(id, source),
      blocks: (id, texts) => rendering.blocks(id, texts),
      messages: ids => messages.messages(ids),
      append: body => api.append(body),
      scroll: (id, to) => api.scroll(id, to),
      async created(id) {
        const { pages: renderer } = await config()
        const { title } = rendering.questionsOf(renderer, id, path.join(project.pagesDir, `${id}.md`))
        tell({ type: 'created', pad: id, title })
        return { tabs: liveChanges.tabsNotOn(id) }
      },
      ping: body => listening.ping(body),
      forms: (action, body, by) => api.formWrite(action, body, by),
      handled: (body, by) => api.handledWrite(body, by),
      agentAppend: (body, by) => api.agentAppend(body, by),
      writePage: (body, by) => api.pageWrite(body, by),
      move: (body, by) => api.moveWrite(body, by),
      remove: (how, body) => api.removeWrite(how, body),
      base,
      hold,
      stream: (q, send) => api.stream(q, send),
      // on a page that moved, as the page it is now
      listen: l => listening.registry.add(l.pad ? { ...l, pad: api.nowId(l.pad) } : l),
      unfollowed: (l, onPages) => listening.unfollowed(l, onPages),
      channel: (id, session, confirmed, send) => listening.openChannel(id, session, confirmed, send),
    },
  })

  const browserFiles = createBrowserFiles(ctx, {
    watch: (dir, options, fn) => watching.watch(dir, options, fn),
    onSourceChange: file => watching.onSourceChange(file),
  })

  // the stored pages (site.ts)
  const site = servedSite(project, { base, files: () => !!watching.files(), filter: () => watching.filter() })

  const rendering = createRendering(ctx, {
    entry,
    label,
    files: () => watching.files(),
    filter: () => watching.filter(),
    asset: ref => browserFiles.asset(ref),
    site,
    listenersFor: page => listening.listenersFor(page),
  })

  const messages = createMessages(ctx, {
    context: rendering.context,
    files: () => watching.files(),
    filter: () => watching.filter(),
  })

  const api = createProjectApi(ctx, {
    entry,
    label,
    rendering,
    pages: site.pages,
    listenersFor: page => listening.listenersFor(page),
    moveListeners: (from, to) => listening.registry.move(from, to),
    pluginHooks: () => plugins.pluginHooks(),
    tabsOn: id => liveChanges.tabsOn(id),
  })

  const listening = createListening(ctx, { onChange, pages: site.pages })

  const liveChanges = createLive(ctx, {
    onChange,
    lookAgain: listening.lookAgain,
    watchPage: id => watching.watchPage(id),
    followFile: id => watching.followFile(id),
    nowId: api.nowId,
    whoChanged: listening.whoChanged,
    urlOf: abs => site.urlOf(abs),
    forgetMessages: () => messages.forget(),
  })

  const watching = createWatching(ctx, {
    loader,
    watchByFolder,
    goneGrace,
    onChange,
    pluginDirs: plugins.pluginDirs,
    isAsset: browserFiles.isAsset,
    forgetMessages: () => messages.forget(),
    pageChanged: liveChanges.pageChanged,
    logChanged: liveChanges.logChanged,
    servedFileChanged: liveChanges.servedFileChanged,
  })

  const http = createHttp(ctx, {
    auth,
    origins,
    entry,
    overview,
    plugins,
    browserFiles,
    rendering,
    api,
    site,
    watchPage: id => watching.watchPage(id),
    files: () => watching.files(),
    hold,
  })

  return {
    handle: http.handle,
    upgrade: http.upgrade,
    listeners: () => listening.listenersFor(null),
    async files() {
      await config()
      return !!watching.files()
    },
    async filter() {
      await config()
      return watching.filter()
    },
    touch: () => tell({ type: 'change', pad: '' }),
    elsewhere: () => tell({ type: 'elsewhere' }),
    addListener: l => listening.registry.add(l),
    onListeners: fn => listening.registry.onChange(fn),
    unfollowed: listening.unfollowed,
    status: (page = null) => rendering.status(page),
    conversations: (page = null) => api.conversations(page),
    read: api.readList,
    stream: api.stream,
    config,
    build: options => build({ project, config, hooks: plugins.pluginHooks, files: () => !!watching.files() }, options),
    close() {
      watching.close()
      for (const stop of [...streams]) stop()
    },
  }
}
