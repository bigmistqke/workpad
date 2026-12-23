/**
 * The contract between the core, a project's config and its plugins.
 *
 *   import { defineConfig, definePlugin, html } from '@bigmistqke/workpad'
 *
 * The core stores pages as markdown, renders them, keeps the event log and runs the live channel
 * between them and a browser. Everything else is a plugin: the syntax pages are written in (blocks),
 * behaviour on every page, commands, routes. defineConfig and definePlugin only return their
 * argument; they exist for types.
 */
import type { IncomingMessage } from 'node:http'
import type { Html } from './html.ts'
import type { Workpad } from './api.ts'

// HTML from a template literal, escaped by default: for a block, a plugin's `slots`
export { html, raw, escape, Html } from './html.ts'
export { windowFrame, cssLength, type WindowOptions } from './pages/window.ts'
export { sse, json, route, failure, type Send, type JsonRoute, type JsonRequest } from './routes.ts'
export { upgradeWebSocket, type WorkpadWebSocket, type WorkpadCloseEvent } from './upgrade.ts'
export { anchorTaken, slugText } from './anchors.ts'
export type { FilesConfig } from './files.ts'
export type { RemoteConfig, SshRemote, LocalRemote } from './entries.ts'
import type { FilesConfig } from './files.ts'
import type { Hearing, RoleConfig } from './roles.ts'
import type { RemoteConfig } from './entries.ts'
export type { Hearing, RoleConfig } from './roles.ts'
// migration steps: a plugin's `migrations`, made with step()
export { step, renameAttribute } from './steps.ts'
export type {
  Step,
  StepParts,
  StepVersion,
  EventShapes,
  ShapedEvent,
  EventChange,
  BlockNode,
  BlockChange,
  FileChange,
  MigrationTree,
} from './steps.ts'
import type { Step } from './steps.ts'

// ---- config ------------------------------------------------------------------------------------

export interface Config {
  /** shown in page titles and the overview (default: the folder name) */
  name?: string
  /**
   * Serve the project's other files at /-/<path>, list them, and watch them for changes (default:
   * true). Set it to false for a project whose folder is not a repository, such as your home
   * folder: then only `.workpad/` is served and watched. Or say which: `{ include, exclude }`,
   * globs relative to the project folder (`{ include: ['docs/**', '*.md'], exclude: ['dist'] }`).
   * node_modules, .git and credentials (`.env`, `.env.*`, `.npmrc`, `.pypirc`, `.netrc`, `*.pem`,
   * `*.key`, `id_rsa*`, `id_ed25519*`) are always left out.
   */
  files?: boolean | FilesConfig
  /**
   * Plugins, added to the built-in ones (form, chat, code, comments and the rest); one with a
   * built-in's name replaces it (`code({ themes })`). Such as the terminal drawer
   * (`@bigmistqke/workpad/terminal`).
   */
  plugins?: Plugin[]
  /** a stylesheet linked on every page, after the built-in ones: the project's own look */
  style?: URL | string
  /** what `workpad build` makes: a static site of some pages, without what is only for writing them */
  build?: BuildConfig
  /**
   * Roles, by name, each saying what an agent given it hears: whose answers reach it through its
   * channel, and are its to see to. `hears` is `'*'` (every page, also those made later), a page id,
   * a folder ending in `/` (the pages below it), `'own'` (the pages the agent made, showed or
   * checked), or a list of them; `{name}` is filled from the values the agent was given:
   * `{ coordinator: { hears: '*' }, worker: { hears: ['jobs/{job}/', 'own'] } }`, and `workpad agent
   * ping --role worker --set job=42` (or `WORKPAD_ROLE`, `WORKPAD_SET`). An agent given no role
   * hears every page once its channel is confirmed.
   */
  roles?: Record<string, RoleConfig>
  /**
   * Other machines' servers whose pads this project's agents reach (`workpad listen --pad
   * mini:rg/develop/workpad-dev`), by name, as the machine config's `remotes` has them: `{ mini: {
   * type: 'ssh', host: 'user@mini', localPort: 4781 } }`, kept reachable through an ssh tunnel at
   * localhost:<localPort>. The server that serves the project relays them (src/remote-relay.ts).
   */
  remotes?: Record<string, RemoteConfig>
}

export interface BuildConfig {
  /**
   * Which pads and files, as globs from the project's folder; `!` leaves out: `['docs/**\/*.md', '!docs/notes/**']`.
   * Each lands in `out` at its place below the folder they share (`docs/api/forms.md` →
   * `api/forms.html`); a README.md or index.md is its folder's index.html.
   */
  pads?: string[]
  /** plugins or blocks left out of the site (default: form, chat, comments, draft) */
  skip?: string[]
  /** the folder the site goes to, from the project's folder (default: site) */
  out?: string
}

export const defineConfig = (config: Config): Config => config

// ---- plugins --------------------------------------------------------------------------------

/** What the core reads off a page's markdown for a plugin's end (Plugin.end). */
export interface MarkdownReading {
  /** the chats a page's markdown has: each `::chat`'s name, and each form's whose chat isn't turned off */
  chatNames(source: string): string[]
}

/**
 * What extends workpad: syntax (blocks), behaviour on every page, and commands. `setup` runs
 * once per loaded config, on the server, and returns what the plugin adds to it. Everything is
 * optional but the name.
 *
 * What a plugin adds lives under its name, so two plugins can't collide:
 * - its routes are mounted at `/api/<name>/…`,
 * - its commands are `workpad <name>` and `workpad <name> <sub>`,
 * - its files go in `.workpad/<name>/`, which ignores itself in git and reloads nothing.
 * The core checks a route's token before its code runs (and `json` its arguments), and lists routes
 * and commands in `workpad help` and `workpad docs`.
 *
 * A plugin can be written inline in the config, for a route or a command of the project's own:
 * `plugins: [definePlugin({ name: 'feed', setup: () => ({ routes: { 'GET /': req => … } }) })]`.
 */
export interface Plugin {
  /**
   * letters, digits, - and _; not a folder of the core (`pads`, `pages`, and `plugins` for local plugins),
   * a built-in command, nor a path of the core's API: `workpad`, its own plugin (`/api/wp/…`),
   * and `health`
   */
  name: string
  /**
   * Syntax: the blocks it adds to pages, by name: `:::name`, `::name`, `:name` and ```` ```name ````
   * go to the block of that name. Block names are unique across a project's plugins.
   */
  blocks?: Record<string, Block<any>>
  /**
   * The folder its browser files are served from, and nothing else of it: its client modules,
   * stylesheets, images, fonts (TypeScript there is served with its types stripped). `client` and
   * `style` here and in its blocks name files in it. definePlugin defaults it to `public/` next to
   * the module that calls it; a plain object plugin has the project's `.workpad/public/`.
   */
  public?: URL | string
  /** a stylesheet linked on every page, in its public folder (a block's `style` links only where it is used) */
  style?: URL | string
  /**
   * Text that links somewhere, as written in plain text (`#12` → an issue): the core turns each
   * match into a link when it renders a page, but not inside code, links or inline directives.
   * Called once per project folder (`dir`), so it can read the project (its git remote, say).
   */
  links?(ctx: { dir: string }): TextLink[]
  /**
   * The event types it writes to the log, named `<plugin name>:<what>`, and who they're for.
   * `workpad docs` lists them. Only those with `handOut: true` reach an agent unasked: a `listen`
   * on a page hands them out, `workpad status` counts them, and the channels deliver them.
   * Others stay in the log, for `workpad events` or a `wait --type` that asks for them by name.
   */
  events?: Record<string, EventSpec>
  /**
   * Composes itself around other blocks: a block whose `compose` attribute names this plugin
   * (`::image{src compose=window}`, ```` ```mermaid {compose=window} ````) is put in what this
   * returns, the block's own HTML as `children`, as a component gets what it wraps. The block needs
   * to know nothing of it. Several named (`compose=lightbox,window`) compose in the order written, the
   * first innermost. Not inline blocks, nor a block of this plugin's name (`:::window` is one already).
   * What it reads of the block's attributes (the window's `title`) its docs say.
   */
  compose?(ctx: ComposeContext): string | Html | Promise<string | Html>
  /**
   * What it adds to every block's context, by name: `{ task: (ctx, page, id) => … }` is
   * `ctx.task(page, id)` in any plugin's block, called with that block's context first. So a plugin
   * offers other plugins' blocks what its own blocks draw, without them importing it. A name the
   * core's context has, or another plugin's, fails the config. Its type is the plugin's to declare,
   * by augmenting `DirectiveContext` and `FenceContext`.
   */
  context?: Record<string, (ctx: ServerContext, ...args: any[]) => unknown>
  setup?(ctx: PluginContext): PluginHooks | Promise<PluginHooks>
  /** by subcommand: `''` is `workpad <name>` itself, `stop` is `workpad <name> stop` */
  commands?: Record<string, Command>
  /**
   * Its migration steps, oldest first, each made with step(): how the data it keeps (its events,
   * its blocks in pads, its files) changes shape, version by version. `workpad migrate` runs those a
   * project hasn't had yet, and records the last one's number in `.workpad/versions.json` under
   * the plugin's name. Each plugin numbers its own steps, 1, 2, 3….
   */
  migrations?: Step[]
  /**
   * Markdown for whoever writes pages here, printed by `workpad docs` after how pages are written,
   * under a heading the core adds (`# Plugin: <name>`), so start below it (`##`):
   * what the plugin sends to the page's log, and how to answer it (comments say how to reply)
   */
  docs?(): string | Promise<string>
  /**
   * How its events on a page read once the page is archived (`workpad archive`), which keeps the
   * page as a markdown file with what was answered on it: given all of the page's events, in the
   * order they came, markdown for its own (a section from `##`), or nothing when none are its own.
   */
  archive?(events: WpEvent[]): string | undefined | Promise<string | undefined>
  /**
   * Events gone from the log for good, given all that went at once, in the order they came: by
   * `workpad prune`, `workpad destroy`, and a page written without a block whose answers it drops
   * (`--drop-answers`). Not by `workpad archive`, which keeps the page with what was said on it. For
   * what the plugin keeps beside the log for those events only (the chat's pictures, in its
   * `assetsDir`); an error is said, and the events are gone all the same. A plugin's own command that
   * removes events (`workpad chat prune`) sees to its own.
   */
  removed?(events: WpEvent[], ctx: RemovedContext): void | Promise<void>
  /**
   * Markdown at the end of a page, as if it were written there (the chat at the bottom of every
   * page): it renders with the page, and what is in it counts as the page's (its forms are
   * questions, its chats are on the page). Given the page as written, and what the core reads off
   * markdown (`read.chatNames(page.body)`), so a plugin asks it without loading the markdown stack
   * itself; null adds nothing.
   */
  end?(pad: PadSource, read: MarkdownReading): string | null
  /**
   * What is wrong on a page for this plugin beyond what its blocks report as they render: what a
   * render can't see, since it doesn't read the log (talk left over in the log from a block taken
   * off). `workpad check` asks it of every page it checks, and lists what it says with the page's
   * other problems, one sentence each, saying how to settle it.
   */
  check?(pad: CheckedPad): string[] | Promise<string[]>
  /**
   * The agent session the command line runs in, for a plugin that knows how its agent says so
   * (Claude Code's reads `CLAUDE_CODE_SESSION_ID`); null when it doesn't run in one. `workpad
   * new` subscribes the session to the page it makes, and `workpad status` marks the session's
   * pages. The first plugin that names a session wins; `--agent` and `WORKPAD_AGENT` come before any.
   */
  session?(): string | null | undefined | Promise<string | null | undefined>
  /** What it says of the chats it opens itself (Api.chat with `source`: its name). Experimental. */
  chats?: PluginChats
}

/** A page as `workpad check` hands it to a plugin's `check`. */
export interface CheckedPad {
  /** its id */
  id: string
  /** its HTML as the server renders it */
  html: string
  /** what the render hands the browser with it (PadHandle.data): its islands, by id, each `{ block, props }` */
  data: unknown
  /** its events in the log, in order */
  events: WpEvent[]
}

/**
 * A plugin, with its public folder defaulted to `public/` next to the module that calls this
 * (found from the call stack), when it doesn't say one.
 */
export const definePlugin = (plugin: Plugin): Plugin =>
  plugin.public != null ? plugin : { ...plugin, public: callerPublic() }

/** `public/` next to the module that called definePlugin: the first frame of the stack in another file. */
function callerPublic(): URL | undefined {
  const own = import.meta.url
  for (const line of (new Error().stack ?? '').split('\n').slice(1)) {
    const m = /(file:\/\/[^\s)]+?|\/[^\s():]+?):\d+:\d+/.exec(line)
    if (!m) continue
    const url = m[1].startsWith('file:') ? m[1] : `file://${m[1]}`
    if (url === own) continue
    return new URL('./public/', url)
  }
  return undefined
}

/** A pattern in a page's text that links somewhere (Plugin.links). */
export interface TextLink {
  /** what to find; matched against each run of plain text */
  pattern: RegExp
  /** where a match links to; null leaves it as text */
  href(match: RegExpExecArray): string | null
  /** what the link says on hover */
  title?(match: RegExpExecArray): string
}

/** Where a message for the reader shows (EventSpec.anchor): the id of its element, from its `data` and its event's `id`. */
export type EventAnchor = (data: Record<string, unknown>, event: { id: string }) => string

/** One of a plugin's event types. */
export interface EventSpec {
  /** what it is, and its `data`: for `workpad docs` */
  description?: string
  /** hand it to an agent unasked, like a form's answer (a message for the agent); default false */
  handOut?: boolean
  /**
   * one from the agent is a message for the reader (a reply in a thread, a chat message): it asks
   * for the reader's `seen` flag, and waits for them until it has it, which the page sets once its
   * element (marked `data-wp-message` with the event's id) has been in view; default false
   */
  forReader?: boolean
  /**
   * Where one of its messages for the reader shows on the page: the exact id of the element that is
   * it, or holds it, given its `data` and the event itself (its `id`): `(d, e) => 'message:' + e.id`
   * for a chat's message (a comment thread's too, its chat drawn in the thread while it is closed).
   * Its item's `anchor` in the page's attention list, what a link to it names. The element is
   * on the page whether or not the message shows (a chat folded, a thread closed), so what is counted
   * in a part of the page counts it, and a link to it opens what hides it. Without one,
   * `message:<event id>`.
   */
  anchor?: EventAnchor
  /**
   * the fields of its `data` it can't be without, each a non-empty string (`['chat', 'text']`):
   * `workpad append` and the API refuse one that lacks any, and one in the log that lacks any is
   * no message for the reader, since nothing on the page can show it
   */
  requires?: string[]
  /**
   * The chat a reply to one of these goes in, for an event of the reader's that wants an answer
   * but is no chat message itself (a comment, whose thread is the chat `comment-<id>`): its id and
   * data in, the chat's name out. With it, `workpad handled` refuses the event and says where to
   * reply instead, `workpad status` and the turn-end reminders wait for that reply, and the line a
   * channel brings says the chat. Anything else the reader says that wants an answer is best a
   * `chat:message` in the plugin's own chat (Api.chat), which needs none of this.
   */
  replyIn?: (event: WpEvent) => string
}

/** What a chat's message is about, as the plugin that opened the chat says (PluginChats.context). */
export interface ChatContext {
  /** one short line for an agent (cut at 120 characters): `on consonants 0.57–0.68 s (dry)` */
  say: string
  /**
   * markdown, blocks and all, drawn inside the message's bubble above its text, on the page, in the
   * dock and in the list of chats gone from the page: `:wave-at{start=0.57 end=0.68}`
   */
  show?: string
}

/** The page a chat's message is on, as PluginChats.context gets it. */
export interface ChatPad {
  /** its id */
  id: string
  /** its events in the log, in order */
  events: readonly WpEvent[]
}

/**
 * What a plugin says of the chats it opens (`chat:new` with `source` its name: Api.chat with
 * `source`). Experimental: may change in the next release.
 */
export interface PluginChats {
  /**
   * What a message in one of its chats is about, for a chat born about an event of the plugin's
   * own (Api.chat with `about`: a note, whose `start` and `end` are its data): `about` is that
   * event, `message` the message, which is `about` itself for the chat's opening. A chat message is
   * only its chat and its text; what the plugin knows is in its own event. `say` goes to the agent
   * with the message (the line a channel brings, `workpad thread`, the archive); `show` is drawn in
   * the message, above its text. Null, or none: nothing more than its text.
   */
  context?(about: WpEvent, message: WpEvent, pad: ChatPad): ChatContext | null | undefined
  /**
   * The view params of the page's address a chat of the plugin's needs to be reachable, or none: a
   * task list's chat is drawn only in its window, so `{ dock: 'task:<id>' }`. Asked with a chat's
   * name, for any chat of the page, so it answers for its own and nothing for the rest. Any link to
   * the chat (the overview's line, the bar's pill, `workpad url`) carries these (src/destination.ts).
   */
  view?(chat: string): Record<string, string> | null | undefined
}

export interface Project {
  name: string
  /** the project folder */
  dir: string
  /** its .workpad folder */
  wp: string
}

/** What a plugin's `removed` gets with the events gone from the log. */
export interface RemovedContext {
  project: Project
  /** the folder for the files the plugin keeps, `.workpad/assets/<name>/` (PluginContext.assetsDir) */
  readonly assetsDir: string
}

export interface PluginContext {
  project: Project
  /** the plugin's own folder, `.workpad/<name>/` (made, and ignored in git) */
  dataDir: string
  /**
   * the folder for the files the plugin keeps (a picture, an attachment), `.workpad/assets/<name>/`:
   * made the first time it is read, and ignored in git. Its state goes in `dataDir`.
   */
  readonly assetsDir: string
  /** the project's config as it is written (its `roles`, its `files`): read it, never change it */
  config: Config
  /**
   * The project's state as data, through its server: the client of `@bigmistqke/workpad/api`, as
   * a command's `ctx.wp`, with the project's token, writing as no one in particular.
   */
  wp: Workpad
  /**
   * whether a request carries the project's token: for a check of its own, beyond a route's `auth`.
   * No request (`slots` for a page being built) has none.
   */
  authorized(req: IncomingMessage | null): boolean
  /** hear what the server hears, as it happens (Change); gives the function that stops it. See RouteContext. */
  onChange(fn: (change: Change) => void): () => void
  /** a tab shows a page from now on: see RouteContext. Gives the function that says it no longer does. */
  follow(pad: string, options?: { dir?: boolean }): () => void
}

/**
 * What the project's server heard, as `ctx.onChange` tells it: what the core's own live channel
 * (`/api/wp/live`) tells the tabs, before it picks the tabs each is for.
 *
 * - `change`: pad `pad` changed (made, written, deleted; a repository file `-/<path>` and its
 *   folder `-/<folder>`); without `pad`, every pad may have (the config loaded anew, a page's
 *   markdown source). `pad: ''` is the list of pads at the top (the overview).
 * - `events`: the log grew, or an event in it was edited, on the pads in `pads` (a pad's old
 *   address too, when it moved); without `pads`, on any pad.
 * - `listeners`: an agent started or stopped waiting, named itself, or came to follow a page or stopped.
 * - `style`: a stylesheet changed; `reload`: browser code changed.
 * - `files`: files beside the pages that are no pages changed (a framed .html, what it loads), by
 *   their addresses.
 * - `created`: `workpad new` made pad `pad`, titled `title`.
 * - `elsewhere`: under a server of the root, what waits in another project changed.
 */
export type Change =
  | { type: 'change'; pad?: string }
  | { type: 'events'; pads?: string[] }
  | { type: 'listeners' | 'style' | 'reload' | 'elsewhere' }
  | { type: 'files'; urls: string[] }
  | { type: 'created'; pad: string; title: string }

/**
 * The type of a body or query field, or a command option: `string`, `number`, `boolean` or
 * `string[]`, with `?` when it may be left out.
 */
export type FieldType = 'string' | 'number' | 'boolean' | 'string[]' | 'string?' | 'number?' | 'boolean?' | 'string[]?'

/**
 * The places on a page the core owns, for what a plugin puts there (each plugin its own element in
 * each, in plugin order; see Api.slot): `header`, in the page's header bar before the theme button;
 * `aside`, `bottom` and `overlay`, at the end of <body>, laid out as their content says (a panel
 * beside the text, a drawer, something over the page); `corner`, the column of floating labels at
 * the top right, under the header.
 */
export type SlotName = 'header' | 'aside' | 'bottom' | 'overlay' | 'corner'

/**
 * What a plugin's `slots` gives a page on the server: `head` at the end of <head>, and markup for
 * its element in each slot but `header` (the header bar is the page's own render; a plugin adds to
 * it in the browser).
 */
export type SlotMarkup = { [K in 'head' | Exclude<SlotName, 'header'>]?: string | Html }

export interface PluginHooks {
  /**
   * Its routes, by method and path: `'POST /start'` is `POST /api/<name>/start`, `'GET /'` is
   * `/api/<name>` itself. A path ending in `/*` takes that path and every one below it (`'GET
   * /feed/*'`: `/feed`, `/feed/a/b`); an exact path comes before it, and a longer one before a
   * shorter. The method is GET, POST, PUT, PATCH, DELETE, or `*` for any. See PluginRoute.
   */
  routes?: Record<string, PluginRoute>
  /**
   * Markup for the page's slots (SlotMarkup), on the server: there on the first render, so an
   * element in it can take part in the view transition between two pages. The browser module then
   * mounts on its element in each slot (Api.slot). Called for every page; null adds nothing.
   *
   * Something that covers an edge of the window (a drawer at the bottom) says how much of it, as a
   * length in `--wp-inset-bottom` on :root, registered with `@property` so that it computes to
   * pixels. The page keeps its own fixed elements clear of it and counts what is behind it as out
   * of view.
   *
   * `req` is the browser's request for the page; null for a page `workpad build` writes, which no
   * browser asked for: what is only for the project's own browser (the terminal's drawer, behind
   * `authorized`) has nothing to add there.
   */
  slots?(req: IncomingMessage | null): SlotMarkup | null | Promise<SlotMarkup | null>
  /**
   * A browser module whose default export is an `PluginMount`: on every page, the core imports
   * it once the page has mounted, and hands it the page and its api. For
   * behaviour on the page's own content (its forms, say); markup of the plugin's own can come
   * from `slots` instead. A file in the plugin's public folder: `'client.js'`.
   */
  client?: URL | string
}

/**
 * One of a plugin's routes: a web `Request` in, a `Response` out, like `fetch` turned around. The
 * Request's URL is the whole one the browser asked for (`/api/<plugin>/feed/sub?n=5`): what follows
 * the route's own path is in it. A body streams as it comes: `sse(async send => …)` makes a Response
 * of server-sent events. A page that holds a connection gets a WebSocket: `const { socket, response }
 * = upgradeWebSocket(req)`, as Deno's, and the route returns `response`. For a route that takes and
 * answers JSON, `json({ body, query }, fn)` checks the fields and sends what `fn` returns.
 *
 * Its properties, set with `route({ description, auth }, fn)` (or Object.assign):
 * - `description`: what `workpad docs` says of it;
 * - `auth`: whether it needs the project's token, true unless it says `false`. The core refuses a
 *   request without it before the route runs. A route without it is one any page of the reader's
 *   may ask (a chat's message, a picture pasted into it): never one that runs code. A WebSocket's
 *   origin is checked either way, as a WebSocket has no CORS.
 */
export type PluginRoute = ((req: Request, ctx: RouteContext) => Response | Promise<Response>) & {
  description?: string
  auth?: boolean
  /** a JSON route's fields (`json`), for the docs */
  body?: Record<string, FieldType>
  query?: Record<string, FieldType>
  /** takes a body that isn't JSON (an upload's bytes), and checks its type itself (`json`'s `raw`) */
  raw?: boolean
  /**
   * refused when a page of another site sends it, a GET too: for a GET that changes what the server
   * holds (a listener's line), which any site could send as a link or a picture, since a GET has no CORS
   */
  sameSite?: boolean
}

/**
 * What a route gets besides its Request: what its plugin's `setup` got, and whether this request
 * carries the project's token (from a page of this server's, or the command line).
 */
export interface RouteContext {
  project: Project
  /** the plugin's own folder, `.workpad/<name>/` */
  dataDir: string
  /** the folder for the files the plugin keeps, `.workpad/assets/<name>/` (PluginContext.assetsDir) */
  readonly assetsDir: string
  /** the project's config as it is written: read it, never change it */
  config: Config
  /** the project's state as data, through its server (PluginContext.wp) */
  wp: Workpad
  /** whether this request carries the project's token: for a route without `auth` that does more with it */
  authorized: boolean
  /**
   * Hear what the server hears (Change), from now until the function it gives is called: a page or
   * the log changed, an agent started listening, a stylesheet changed. For a route that pushes to
   * its browser code without polling, a socket at a time: subscribe when it opens, and stop when it
   * closes. A config loaded anew sets the plugin up again; what a socket heard through the context
   * it opened with goes on.
   *
   *   const { socket, response } = upgradeWebSocket(req)
   *   const off = ctx.onChange(change => socket.send(JSON.stringify(change)))
   *   socket.onclose = () => off()
   */
  onChange(fn: (change: Change) => void): () => void
  /**
   * Say a tab shows pad `pad` (with `dir`, the list of pads under it: `''` the overview), until
   * the function it gives is called. The server watches the page's file from then on, so its
   * changes reach `onChange`, and counts the tab: `workpad scroll` says how many tabs it reached,
   * and `workpad new` how many heard of the page it made.
   */
  follow(pad: string, options?: { dir?: boolean }): () => void
}

/** `workpad <plugin> [sub] …` */
export interface Command {
  description: string
  /** the positional arguments, for the help: `[page]` */
  args?: string
  /** `--name`: its type, what it means, and for the help a word for its value (`value: 'id'` shows as `--name <id>`) */
  options?: Record<string, { type: FieldType; description?: string; value?: string; short?: string }>
  /** takes arguments after `--`, passed on untouched (`ctx.rest`); for the help, what they are */
  rest?: string
  /** What it does: it prints what it has to say itself. */
  run(ctx: CommandContext): unknown
}

export interface CommandContext {
  /** the options, parsed and checked by their declaration */
  options: Record<string, unknown>
  positionals: string[]
  /** what followed `--`, untouched (only for a command that declares `rest`) */
  rest: string[]
  project: Project
  /** the project's event log, for `@bigmistqke/workpad/log` (`read(ctx.eventsFile)`, …) */
  eventsFile: string
  /** the plugin's own folder, `.workpad/<name>/` */
  dataDir: string
  /** the folder for the files the plugin keeps, `.workpad/assets/<name>/` (PluginContext.assetsDir) */
  readonly assetsDir: string
  /** the project's token, for the requests the command sends (header `x-workpad-token`) */
  token: string
  /** the base URL of the project's server, started when it isn't running */
  server(): Promise<string>
  /**
   * the project's server if it runs, never started: its base URL and the version it runs; null when
   * it doesn't. One that accepts connections but doesn't answer (stuck) is an error that says so.
   */
  running(): Promise<{ base: string; version: string } | null>
  /** the version of workpad this command runs */
  version: string
  /**
   * who runs it: `--agent`, else `WORKPAD_AGENT`, else the agent session a plugin names; null when
   * none says. The `by` of what the command appends to the log itself.
   */
  agent: string | null
  /**
   * The project's state as data, and what an agent changes of it: the client of
   * `@bigmistqke/workpad/api`, connected to the project's server (started at its first call when
   * it isn't running), writing as whoever runs the command (`--agent`, `WORKPAD_AGENT`, the
   * session a plugin names). `await ctx.wp.forms({ state: 'open' })`, `ctx.wp.hold(form, reason)`.
   */
  wp: Workpad
  /** the id of a pad given as its name or its file (`plan`, `.workpad/pads/plan.md`): `plan` */
  pad(pad: string): string
  /** the path of a pad or file of the project, as the server serves it: `/plan` */
  padPath(pad?: string): string
  /** a link that gives a browser the project's token, then goes to `path` */
  authLink(path: string): Promise<string>
  /** what is open on each pad (or on `pad` and the pads below it), as `workpad status` reports it */
  status(pad?: string): Promise<PadStatus[]>
  /**
   * What the project's agents hear now, by its log and its config's roles (roles.ts): who hears a
   * page, and where a channel catches up from on it (`since`, for handOut's skipReceivedBefore;
   * `fresh`, for its skipBefore)
   */
  hearing(): Promise<Hearing>
  /**
   * Hand the events on `pad` (and below it, unless `exact`) or of `type` to `onEvent`, as `workpad
   * listen` does, for agent `agent`: the reader's and other agents', never its own (nor those of its
   * `aliases`); also those from before, each counted as received (by `agent`) from then on; a reader's
   * answer it received before and not handled again (`again`), another agent's message never twice.
   * With `follow: false` only those there are now. Resolves with how many.
   * For the log's other primitives, import `@bigmistqke/workpad/log`.
   */
  handOut(
    filter: { pad?: string | null; type?: string | null; exact?: boolean },
    onEvent: (event: WpEvent, again: boolean) => void,
    options?: {
      count?: number
      follow?: boolean
      signal?: AbortSignal
      mark?: boolean
      agent?: string | null
      /** the other ids the agent goes by (its sessions before, the session beside WORKPAD_AGENT), read as events come */
      aliases?: ReadonlySet<string>
      /** an event id: of the backlog before it, what someone received is skipped, the reader's aside (Hearing.since) */
      skipReceivedBefore?: string
      /** an event id: the backlog before it is skipped, the reader's too, unless the agent had it (Hearing.fresh) */
      skipBefore?: string
      /** an event id: only the backlog before it the agent hasn't received, nothing followed (catching up once a page is taken up) */
      upTo?: string
      /** a channel's catch-up: of the backlog, the reader's events and no agent's message (agentsMessage) */
      catchUp?: boolean
      /** an event id: the catch-up's backlog ends with it, the log's last when the page was taken up (null: none) */
      catchUpTo?: string | null
    },
  ): Promise<number>
  /**
   * Listen on `pad` at the project's server as `agent`, as `workpad listen` does, for as
   * long as the command runs: the page and `workpad status` show who listens. Any number listen on
   * a page; resolves once the server holds it. `signal` lets go of it (the session moved on).
   */
  listen(pad: string, options?: { agent?: string | null; signal?: AbortSignal }): Promise<void>
  /**
   * Take the pages no one follows (`workpad listen --unfollowed`), as `agent`, until `signal`
   * aborts: listen on each, and hand the reader's answers there that no other agent received to
   * `onEvent`, as handOut does (received by `agent` unless `mark` is false). A page drops out once someone follows it and
   * joins when its last follower goes; new pages join. Under the root's server they are the pages
   * of every project of this one's entry, and `from` says where each answer is (its project's
   * folder, its page's address); else null. Resolves once the server holds it.
   */
  unfollowed(
    onEvent: (event: WpEvent, again: boolean, from: { project: string; url: string } | null) => void,
    options?: { agent?: string | null; mark?: boolean; signal?: AbortSignal },
  ): Promise<void>
  /**
   * Be the channel of agent `session`, a plugin's command that pushes answers into it, for as long
   * as the command runs. Whether its messages reach the agent only the agent can say: `workpad
   * ping` in the session calls `onPing` with a code, which the channel pushes into the session as a
   * pong (`pong()` of src/agents.ts says it); the agent confirms with `workpad agent ping <code>`, and
   * `onConfirmed` is called. Until then a channel listens on nothing (`listen`), so the pages say
   * nobody listens and a wait can take them; once confirmed, its messages count as delivered.
   * `move`: the session changed (a resume); `close`: let go of the line for good (the channel moved
   * to another board, `workpad -C <folder> agent ping`).
   */
  channel(
    session: string,
    handlers: { onPing(code: string): void; onConfirmed(): void },
  ): { move(session: string): void; close(): void }
}

/** What is open on one page. */
export interface PadStatus {
  pad: string
  /**
   * what the reader knows it by: its first heading as text, else its name. A badge in the heading
   * is not in it, another inline directive is its label: `# Deploy :badge[lost]{color=red}` is `Deploy`
   */
  title: string
  /** the badges of its first heading as HTML, as the page draws them (`.wp-badge`); empty without one */
  badges: string
  /** its frontmatter's `labels` (`labels: [design, chat]`), words the writer chose: the core gives them no meaning */
  labels: string[]
  /** the page's file */
  file: string
  /**
   * who hears the page, in the order they came to: subscribed to it (`workpad new`, `show`, `check`,
   * `workpad listen --pad`), or given a role that hears it (src/roles.ts)
   */
  subscribers: string[]
  /** the event types the page waits on the reader for: its named forms */
  asks: string[]
  /** the chats with messages that nothing on the page shows (a block taken off): an error for the agent, never waiting for the reader (status.ts danglingChats) */
  dangling?: string[]
  /** where each of them stands, as the page shows it: open, not-received, received, handled, held, settled or parked */
  questions: { name: string; state: FormState }[]
  /** those waiting for the reader: no answer yet, or a running wait asks for a new one */
  open: string[]
  /**
   * those of `open` in an agent's chat message that the reader passed over: they sent a message in
   * that chat after it. They no longer count as waiting for the reader (the bar, ☰, the overview),
   * but stay in `open`, for the agent to settle
   */
  passed: string[]
  /**
   * those an agent put on hold (`workpad hold`), with why, when and by whom: they wait on
   * something else, not on the reader, so they are not among `open`
   */
  held: { name: string; reason: string; since: string; by: string | null }[]
  /** the open ones no running wait or watch (but the fallback) takes */
  unheard: string[]
  /** the agent's messages on the page the reader hasn't read (see EventSpec.forReader) */
  unread: WpEvent[]
  /**
   * What waits for an agent on the page (see status.ts): the reader's answers no agent received or
   * that one received and hasn't handled, and the chats whose latest message is the reader's. The
   * mirror of `attention`.
   */
  forAgent: AgentItem[]
  /** when an agent last added to the page's log (a message, a question in a chat), or null */
  updated: string | null
  /** the running waits and watches that cover the page */
  listeners: Listener[]
  /**
   * What waits for the reader on the page, each an item asking for a flag they haven't set (see
   * status.ts): its open questions, the agent's messages unread and the blocks changed since the
   * reader saw them.
   */
  attention: AttentionItem[]
}

/**
 * One thing on a page that waits for the reader: an id asking for a flag the reader hasn't set.
 * `answer`: an open question (`form:<name>`), until it is answered, settled or held. `read`: an
 * agent's message (its event id), or a block changed since the reader saw it (`<anchor>@<hash>`),
 * until the reader's `seen` flag names it (`workpad:flag`).
 */
export interface AttentionItem {
  id: string
  kind: 'answer' | 'read'
  /** where it shows: the exact id of its element on the page (`form:logger`, `message:<id>`, `comment:<thread id>`, a heading's slug) */
  anchor: string
  /** since when it waits: a message's time, else when the page was last written */
  since: string
  /**
   * the view params of the page's address that its place needs (`{ dock: 'task:<id>' }`: a task
   * list's chat is only drawn in its window, docked), from `destinationOf` (src/destination.ts);
   * none when its anchor is on the page as it opens
   */
  view?: Record<string, string>
}

/**
 * One thing on a page that waits for an agent, the mirror of AttentionItem: an answer (AgentAnswer)
 * or a chat waiting for a reply (AgentReply).
 */
export type AgentItem = AgentAnswer | AgentReply

/**
 * One of the reader's events handed to an agent (a form's answer, a chat message, a comment, an
 * action's press: a type `forAgent`), until an agent handled it: `not-received` while no wait, watch
 * or channel received it, `unhandled` once one did and it wasn't marked handled or replied to.
 */
export interface AgentAnswer {
  /** the event's id */
  id: string
  kind: 'answer'
  state: 'not-received' | 'unhandled'
  /** the event's type: a form's name, `chat:message`, `comments:new`… */
  type: string
  /** where it shows: its type's anchor (a chat message's own, `message:<id>`), else its form (`form:<name>`), else `message:<id>` */
  anchor: string
  /** the event's time */
  since: string
}

/**
 * A chat whose latest message is the reader's: it waits for the agent's reply. Its id is that
 * message's, its anchor the chat (`chat:<name>`).
 */
export interface AgentReply {
  id: string
  kind: 'reply'
  anchor: string
  /** the message's time */
  since: string
}

// ---- pages ---------------------------------------------------------------------------------------

export interface Rendered {
  /** the page's HTML: a string, or built with `html` (the core turns it into a string once) */
  html: string | Html
  title?: string
  /** extra markup for <head>: stylesheets, meta */
  head?: string | Html
  /** JSON handed to the client with the HTML, e.g. what to mount where */
  data?: unknown
  /**
   * What is wrong on the page, for whoever wrote it, one sentence each: a block nobody brings, a
   * form's input outside any form. Shown above the page, and listed by `workpad check`.
   */
  problems?: string[]
}

/** A render as the browser gets it: the core has turned its HTML into strings. */
export interface RenderedPad extends Rendered {
  html: string
  head?: string
  /** the page's frontmatter (see PadHandle.frontmatter) */
  frontmatter: Record<string, unknown>
}

/** A page as the core stores it: what is in the file, read as is. */
export type StoredPad = PadSource | FileSource | FolderSource | PadsSource

interface StoredBase {
  /** "plan", "task/plan", "-/docs/guide.md" for a repository file, "" for the overview */
  id: string
  /** absolute path on disk */
  file: string
  /** last modified, ms */
  mtime: number | null
}

/** A page: a markdown file in .workpad/pads/, or one in the repository. */
export interface PadSource extends StoredBase {
  kind: 'pad'
  source: string
  /** `source` without its frontmatter: the page's content */
  body: string
  /** the frontmatter's fields, when the file starts with one (`source` keeps it): YAML, as parsed */
  frontmatter: Record<string, unknown>
  /** why the frontmatter couldn't be read (it is then empty), shown on the page */
  frontmatterError?: string | null
}

/** Any other text file in the repository. */
export interface FileSource extends StoredBase {
  kind: 'file'
  source: string
}

/** A folder in the repository. */
export interface FolderSource extends StoredBase {
  kind: 'folder'
  entries: { name: string; dir: boolean }[]
}

/** A page, as the root's server's index gives it (/api/wp/index, the overview). */
export interface FirstAnchors {
  /** the first open question: `form:<name>` */
  question: string | null
  /** the first answer no agent received: its own anchor (`form:<name>`, `message:<id>` and the like) */
  notReceived: string | null
  /** the first message unread, in the log order: its attention item's anchor (`message:<id>`, `comment:<thread id>`) */
  unread: string | null
  /** `question`, else `unread`, else `notReceived` */
  any: string | null
  /** the view params the page's address needs for `unread` and for `any` (AttentionItem.view); none for those without */
  views?: { unread?: Record<string, string>; any?: Record<string, string> }
}

export interface IndexPad {
  pad: string
  /** its title as text (PadStatus.title) */
  title: string
  /** its title's badges as HTML, as the page draws them: the overview shows them after the title */
  badges: string
  /** its labels (PadStatus.labels): a chip each on its card, and the overview's filter and columns by label */
  labels: string[]
  url: string
  /** when its file last changed, in ms */
  mtime: number
  /** when it last changed for the reader, in ms: its file, or an agent's message or question on it */
  updated: number
  /** its questions waiting for the reader */
  open: string[]
  /** the agent's messages on it the reader hasn't read */
  unread: number
  /** the reader's answers no agent received */
  notReceived: number
  /** where its first question and first unread message are, as the anchors the overview's pills link to */
  first: FirstAnchors
  /** the task lists running on it (plugins/task), the one moved last first: a line each on the card */
  tasks?: IndexTaskList[]
}

/** A running task list, as a card on the overview shows it. */
export interface IndexTaskList {
  id: string
  /** its plan's first heading, when it has one (the id stands in for it on the card) */
  title?: string | null
  /** the step it is on, from its plan: the first not ticked */
  step?: string | null
  note: string
  /** how far, out of `total`; null without a count */
  n: number | null
  total: number | null
  /** when it last moved */
  ts: string
  /** no update for long */
  stale: boolean
}

/**
 * A chat with messages, as the overview's conversations list it (src/conversations.ts): on which
 * page, what was said last and when, what the reader hasn't read, and who hears its page.
 */
export interface IndexChat {
  pad: string
  /** its page's title as text (PadStatus.title) */
  title: string
  /** the chat's name (`page`: the page's own chat) */
  chat: string
  /**
   * what the row names it after its page: nothing for the page's own chat, the question for a
   * form's (its text, else its name), the chat's name for any other
   */
  label: string
  /** where it is: its page's address and `#chat:<name>` */
  url: string
  /** the first line of its last message */
  last: string
  /** when its last message came, in ms */
  ts: number
  /** the agent's messages in it the reader hasn't read */
  unread: number
  /** who hears its page (PadStatus.subscribers), each by the name they gave themselves, else their id */
  hears: string[]
}

/** A project, as the root's server's index gives it (/api/wp/index, the overview). */
export interface IndexProject {
  /** which server it is of: `root` (this server's own folders) or a remote's name */
  server: string
  group: string
  name: string
  /** how the reader knows it: `develop`, `worktrees › cmux` */
  label: string
  dir: string
  base: string
  /** its pads, the latest changed first */
  pads: IndexPad[]
  /** when one of its pads was last updated (IndexPad.updated); 0 without pages */
  active: number
  /** its chats with messages, the latest active first: the overview's conversations */
  chats: IndexChat[]
  error?: string
  /** where its overview is, when not at its base here: another machine's board, at its tunnel's port (remote-board.ts) */
  url?: string
  /** why the board it is from (an ssh entry's) can't be reached now: what it shows is the last it gave */
  unreachable?: string
}

/** How an ssh entry's board stands, as the overview says it: its tunnel's state, or why its index can't be read (remote-board.ts). */
export interface RemoteState {
  /** the remote's name */
  name: string
  /** where the browser reaches it: `http://localhost:<port>`; empty for a local remote, which has a server per folder */
  url: string
  /** a local remote: its state is whether any of its servers runs, and it has no link of its own */
  local?: true
  state: 'connecting' | 'up' | 'down'
  error?: string
}

/** The overview, or a folder of pages without an index.md. */
export interface PadsSource extends StoredBase {
  kind: 'pads'
  /** `awaiting`: how many things on the page wait for the reader: open questions, unread messages; `first`: the anchor of the first of them (FirstAnchors.any) */
  pads: { id: string; file: string; mtime: number; lastEvent: string | null; awaiting: number; first: string | null; firstView?: Record<string, string> }[]
  /**
   * The root's server's overview at `/` (see Entries in DESIGN.md): every project of its root and remotes,
   * with its pages, laid out as columns (src/pages/board.ts); `note` is said under them (the
   * server's version).
   */
  projects?: (IndexProject & { files: boolean })[]
  /** how each ssh entry's board stands (remote-board.ts): its group's state on the overview */
  remotes?: RemoteState[]
  /** the server's version, what it is boxed to (none: not boxed) and where its config is: said under the board as labelled parts */
  note?: { version: string; boxed: string[]; config: string }
  /** a folder's own chats with messages, the latest active first: its overview's conversations */
  chats?: IndexChat[]
}

/** What the core offers the pages on the server: how files are served and linked. */
export interface RenderContext {
  /**
   * `files`: whether its own files are served; `shows`: which of them (a path in the project
   * folder, with `/`), as its `files` setting says; `mayHold`: whether a folder can hold one, so a
   * walk looking for them goes into no other
   */
  project: {
    name: string
    dir: string
    files: boolean
    shows?: (rel: string) => boolean
    mayHold?: (rel: string) => boolean
  }
  /**
   * The URL the browser loads a file from: a client module, a stylesheet, an image next to a
   * block. Files are served only once asked for, and are watched from then on:
   * a stylesheet reloads in place, a browser module reloads the page.
   */
  asset(file: string | URL): string
  /**
   * The URL that shows a file or folder on disk (also `file.md` for `file`), or null when it does
   * not exist or nothing serves it. For relative links: resolve them from the page's folder first.
   */
  urlFor(file: string): string | null
  /** false in a build (`workpad build`): the page is a file, with no updates and no events */
  live?: boolean
  /** in a build, the plugins and blocks left out: their blocks render as nothing */
  skip?: ReadonlySet<string>
  /**
   * The path the project is served under: '' for a server of its own, `/develop` under a shared
   * server (see Entries). Every URL the server makes starts with it; `asset` and `urlFor` add it.
   */
  base?: string
  /**
   * The address of one of workpad's own files that a page's HTML links as `@workpad/<name>`
   * (`theme.css`, `base.css`: src/pages/theme.ts). Without it, `<base>/_/<name>`, where the server
   * serves them; a build writes them beside its pages and says where.
   */
  workpadUrl?(name: string): string
  /**
   * The address of a document of pad `pad`'s (BaseContext.sandboxUrl). Without it, the server's
   * `<base>/_/sandbox/<hash>.html` (src/pages/sandbox.ts); a build writes it beside its pages.
   */
  sandboxUrl?(doc: string, pad: string): string
  /** under a server of the root: the server the project is of (IndexProject.server), and how the project is known in it (`worktrees › cmux`) */
  server?: { name: string; label?: string }
}

/**
 * The default export of a plugin's browser module (from `setup`): the page's root, the page, and its
 * api. It runs once per page load, and is never unmounted: going to another page loads a new one.
 */
export type PluginMount = (root: HTMLElement, pad: PadHandle, api: Api) => void | Promise<void>

/** The page, in the browser. */
export interface PadHandle {
  id: string
  kind: StoredPad['kind']
  /**
   * false on a built page (`workpad build`): a file, with no server behind it, so no events, no
   * listeners and no updates; only what is for reading runs.
   */
  live: boolean
  /** what the server render returned with the HTML now in the root; it changes with each live update */
  data: Reactive<unknown>
  /**
   * The page's frontmatter: YAML between `---` lines at its start, as parsed; empty for a page
   * without one, one that doesn't parse, and for the overview, folders and code. It changes with a
   * live update that changed it, once the new page is in place (`onChange` comes before, with the
   * old one still here). The top level is the core's and other tools' (`title`, `tags`); a plugin's
   * own is under `plugins:`, by its name, and is its `settings`.
   */
  frontmatter: Reactive<Record<string, unknown>>
  /**
   * For a plugin's browser module, its own entry in the page's frontmatter, under `plugins:` by its
   * name, as parsed: `plugins: { toc: true }` is `true` for toc, `plugins: { toc: { maxWidth: 240px } }`
   * an object; undefined when the page says nothing for it (and for the page module). It changes
   * when that entry does.
   */
  settings: Reactive<unknown>
  /** called when the stored page changed; returns an unsubscribe */
  onChange(fn: () => void): () => void
  /** the server render, afresh */
  render(): Promise<RenderedPad>
  /** the page as stored, afresh */
  stored(): Promise<StoredPad>
}

// ---- events ------------------------------------------------------------------------------------

/**
 * Where on a page an action was pressed, as the page knew it then: each part there is one of.
 */
export interface ActionPlace {
  /** the `#…` that goes there: the nearest element around it with an id (a tab, a form), else the nearest heading's */
  anchor?: string
  /** the text of the heading it is under: the nearest before it */
  heading?: string
  /** the title of the item it is in (a timeline's step, a grid's card, a tab) */
  item?: string
}

export interface WpEvent {
  id: string
  ts: string
  pad: string
  /** what kind of event: for a submitted form, the form's name */
  type: string
  /** the button that submitted a form; null for other events */
  action: string | null
  data: Record<string, unknown>
  /**
   * where on the page an action was pressed (the action plugin): set on every press of one, and on
   * nothing else, so it also tells an action's event from a form's answer
   */
  at?: ActionPlace
  /** 'cli' for events the command line appended (`workpad append`), such as an agent's reply */
  from?: 'cli'
  /**
   * who appended it, when the command line knows: `--agent`, else `WORKPAD_AGENT`, else the agent
   * session a plugin names. An agent's events reach every listener but this identity.
   */
  by?: string
  /**
   * the agent session it was written in, when the command line knew one and it isn't `by` (the
   * writer was named by `--agent` or `WORKPAD_AGENT`): a listener known by that session doesn't
   * get it either, it is its own
   */
  session?: string
  /** in the browser: a wait or watch handed this event to an agent */
  received?: true
  /**
   * in the browser: who received it first, as the page names them: the name the agent gave itself
   * (`workpad agent name`), else its id (a long one cut short); absent when it gave neither
   */
  receivedBy?: string
  /**
   * in the browser: the name the agent who wrote it (`by`) gave itself (`workpad agent name`), as
   * of now; absent when it gave none
   */
  byName?: string
  /** in the browser: the agent handled this event (acknowledged it, or replied to it) */
  handled?: true
  /**
   * in the browser: appended here and shown at once, but the server hasn't confirmed it yet. Show
   * it as on its way ("sending…"), not as done. Should it fail, it leaves the events again.
   */
  sending?: true
}

/**
 * Someone listening for answers right now: a running `workpad listen`, or a plugin's channel.
 * Any number listen on a page, and each hears everything there.
 */
export interface Listener {
  /** the pad it listens on, with the pads below it; '' for every pad */
  pad: string
  /** only this event type (a form's name), or null for all */
  type: string | null
  /** who listens: the agent's id (`--agent`, `WORKPAD_AGENT`, a plugin's session); null for an unnamed one */
  agent: string | null
  /** the name the agent gave itself (`workpad agent name`), when it did: as the server lists it */
  name?: string
  /**
   * held by `workpad listen --unfollowed` on a page no one else follows: it listens there, but
   * follows nothing, so it never keeps another such listen off the page (listeners.ts, follows)
   */
  unfollowed?: true
}

/**
 * An agent that follows a page (/api/wp/followers): it hears the page's answers, by a subscription
 * (`workpad new`, `show`, `listen --pad`) or its role, whether or not it listens there now.
 */
export interface Follower {
  /** the agent's id (`--agent`, `WORKPAD_AGENT`, a plugin's session) */
  agent: string
  /** the name it gave itself (`workpad agent name`), when it did */
  name?: string
}

/** How a toast looks and acts (Api.toast). */
export interface ToastOptions {
  /**
   * its colour: `info` (the accent, the default), `warn`, or `alert` (as for what is new); or
   * `quiet`, a card in the page's own surface and text colours, for what stays a while without
   * asking anything (a task list), with `meta` and `bar`
   */
  kind?: 'info' | 'warn' | 'alert' | 'quiet'
  /** milliseconds before it goes, 7000 by default; 0: it stays until closed through its `Toast` */
  ms?: number
  /**
   * what a click on it does (go to what it is about), told the click (a shift-click can go the
   * other way); a toast that goes by itself also closes
   */
  onClick?: (click: MouseEvent) => void
  /** what it says on hover: what a click does, say */
  title?: string
  /**
   * what a screen reader calls it, where its text alone doesn't say (an icon and a number:
   * "open questions: 3")
   */
  label?: string
  /** gives it a ✕, which runs this and closes it */
  onDismiss?: () => void
  /** a name to find it by (`data-toast`), for its styles and for tests */
  name?: string
  /** where it is among the toasts: lower first (default 0) */
  order?: number
  /**
   * more about it, for whoever wants to know: the toast stays a short line, with a ▸ that unfolds
   * this under it (and keeps it open while it is read). Keep `text` a few words, and put the why here.
   */
  details?: string
  /**
   * a symbol before its text (`→`, `↑`, `✓`), or an icon's SVG markup (`<svg …>`, src/icons.ts):
   * at the start of its line, before the text. Keep it out
   * of `text`.
   */
  icon?: string
  /** a few muted words at the right of its line: a time (`2 min ago`, `just now`), or parts with a role each (an ETA's label and time, a chip) */
  meta?: string | ToastPart[]
  /**
   * a second line, for a quiet toast: it becomes a small card of two lines, each cut with … on its
   * own. `lead` comes first, small and in its tone (a count: `2/6`), then `text`, muted (the step
   * it is on). `tone` colours the lead and the icon: the accent, `good` (done), `bad` (failed) or `warn` (orange: past its ETA, which also colours the time at the right)
   */
  sub?: ToastSub
  /**
   * a thin bar under its line: how far (0 to 1; null: no count, a stripe that moves), in the
   * accent, or `good` (green), `bad` (red) or `warn` (orange)
   */
  bar?: ToastBar
  /**
   * an element of the caller's that a click on the toast unfolds, drawn in the stack directly above
   * it and going with it (hidden, shown, closed with it): for what has buttons of its own, a list of
   * rows, which can't go inside the toast, a button itself. It folds by its own `hidden`.
   */
  panel?: HTMLElement
}

/**
 * One part of a toast's meta: its text, a `label` before it when it needs one (`ETA`), or a `chip`
 * (a count or a state; `tone: 'warn'` past its time). Parts are laid out with no separator.
 */
export interface ToastPart {
  label?: string
  text: string
  chip?: boolean
  tone?: 'warn'
}

/** A toast's second line (ToastOptions.sub). */
export interface ToastSub {
  lead?: string
  text?: string
  tone?: 'accent' | 'good' | 'bad' | 'warn'
}

/** A toast's bar (ToastOptions.bar). */
export interface ToastBar {
  value: number | null
  tone?: 'accent' | 'good' | 'bad' | 'warn'
}

/** A toast on the screen: change what it says (a count), hide it and show it again, or close it. */
export interface Toast {
  close(): void
  /**
   * its text, and its `kind`, `icon`, `meta`, `sub`, `bar`, `title` and `label` when given (null
   * takes one away)
   */
  update(
    text: string,
    more?: {
      kind?: ToastOptions['kind']
      icon?: string | null
      meta?: string | ToastPart[] | null
      sub?: ToastSub | null
      bar?: ToastBar | null
      title?: string | null
      label?: string | null
    },
  ): void
  hide(): void
  show(): void
}

/**
 * A value that changes: call it for what it is now, and `.on(fn)` to hear each change, with the
 * new value (it returns an unsubscribe). Every changing value of the api is one, so a framework
 * can turn any of them into its own reactive value with one helper (the Solid one does).
 */
export interface Reactive<T> {
  (): T
  on(fn: (value: T) => void): () => void
}

import type { ChatMessage } from './chat-model.ts'
export type { ChatMessage }

/** What a chat is, for Api.chat: who opened it, and what about. */
export interface ChatOptions {
  /**
   * the plugin that opens it, by its name: the chat's birth (`chat:new { chat, source }`) is written
   * once, before its first message (or by `birth()`), so the chat is the plugin's, never gone from
   * its page (`workpad check`). None: a chat the page's markdown draws, which the server gives its birth
   */
  source?: string
  /**
   * the id of the plugin's own event of the reader's the chat is about (a comment, a note): it opens
   * the chat, a reply in the chat handles it, and the plugin's context reads it for every message
   * (PluginChats.context). What the plugin knows (a note's `start` and `end`) is that event's data:
   * a chat message is only its chat and its text
   */
  about?: string
}

/** How a plugin's own textarea works as a chat's box (ChatHandle.bindComposer). */
export interface ComposerOptions {
  /** what it sends, in place of a message in the chat (a plugin's own event): the event appended */
  send?: (text: string) => Promise<WpEvent>
  /** told once the server has it */
  onSent?(event: WpEvent): void
  /** told when it never got there: what was typed, which is back in the box */
  onFailed?(text: string, error: unknown): void
  /** what the toast says when it never got there; default "Couldn't send the message" */
  failed?: string
  /**
   * what its draft is kept under, per page: the chat's name by default, as the chat block keeps
   * its box's (`wp-chat-draft:<path>|<chat>`); false keeps none
   */
  draft?: string | false
}

/**
 * A chat, headless (Api.chat): what a plugin needs to draw a chat of its own, the chat block itself
 * being one. Its messages and what is unread are the page's events, worked out once for every chat
 * (src/chat-model.ts). Experimental: may change in the next release.
 *
 * Unread works only while each unread message's element is on the page with the id
 * `message:<id>` (the page's attention anchors it there) and `data-wp-message="<id>"` on an agent's
 * (read once in view): a skin keeps its messages' elements mounted while hidden (a closed thread),
 * as the comments' popover does.
 */
export interface ChatHandle {
  name: string
  /** its messages, as they show (ChatMessage) */
  messages: Reactive<ChatMessage[]>
  /** those that wait for the reader (the page's attention), in the chat's order */
  unread: Reactive<ChatMessage[]>
  /** where the reader's latest message went, while no answer of an agent's came after it */
  delivery: Reactive<Delivery | undefined>
  /**
   * Append a message `{ chat, text }`, optimistic: it is in `messages` at once, `sending` until the
   * server has it. Its birth first, when it says its `source` and has none yet. Rejects when it
   * never got there (it is gone from `messages` again).
   */
  send(text: string): Promise<WpEvent>
  /** write its birth (`chat:new`) now, if it has a `source` and none yet */
  birth(): Promise<void>
  /** mark these read; default: every unread one */
  markRead(ids?: string[]): void
  /**
   * Make a plugin's own textarea the chat's box: Enter sends (`send`), Shift+Enter
   * starts a new line, ↑ on its first line and ↓ on its last go through what the reader sent in the
   * chat (a shell's history), an input method composing is left alone, the draft is kept (the chat
   * block's key), pictures pasted or dropped on it go with the message (their thumbnails just
   * before it), and a message that never got there goes back in the box with a toast. Returns what
   * unbinds it.
   */
  bindComposer(box: HTMLTextAreaElement, options?: ComposerOptions): () => void
}

/** What the core gives the page and every plugin in the browser. Framework-free: its changing values are Reactive. */
export interface Api {
  /** this pad's id */
  pad: string
  /**
   * A path of the project's server as this page requests it: `url('/api/<plugin>/x')`. Under a shared
   * server the project is served below a path (`/develop`), so a plugin's client asks through this
   * rather than writing `/api/…` itself.
   */
  url(path: string): string
  /** every event recorded for this page, oldest first */
  events: Reactive<WpEvent[]>
  /** the latest event of a type, e.g. the last submit of a form */
  last(type: string): WpEvent | undefined
  /**
   * record an event for this page: it lands in the log, where the agent reads it; `at` for an
   * action's press, where it was pressed (WpEvent.at)
   */
  append(type: string, data?: Record<string, unknown>, action?: string | null, at?: ActionPlace): Promise<WpEvent>
  /** what became of the reader's event: received by an agent, handled by the agent */
  marks: Marks
  /**
   * What waits for the reader on this page (PadStatus.attention): worked out by the server and sent
   * over the live channel, with what the reader did here since (an answer, a flag) taken off at once.
   */
  attention: Reactive<AttentionItem[]>
  /**
   * What of `attention` is in `scope`, an element: the items whose anchor is the element's id, that
   * of an element inside it, or that of the nearest element around it with one (a window drawn
   * inside the element that names it, as a chat's is). How a
   * part of the page counts what waits in it, without knowing what each item is.
   */
  attentionIn(scope: Element): AttentionItem[]
  /**
   * Say which anchors of the attention list the page cannot place (a comment whose passage is gone):
   * they are dangling, an error for the agent to settle, so they wait for the reader nowhere on the
   * page (the bar's pills, ☰, the tab's title). Replaces what was said before; none: nothing is. The
   * server leaves out what it can tell itself (a chat whose block is gone, PadStatus.dangling).
   */
  dangling(anchors: readonly string[]): void
  /**
   * The agent's messages read otherwise than by being seen (a thread closed): those of `ids` still
   * waiting flagged `seen`. An element marked `data-wp-message="<event id>"` reads its message once
   * it has been in view.
   */
  markRead(ids: string[]): void
  /**
   * Set the reader's flag on ids (`seen` by default): sent a moment later as one `workpad:flag`
   * event, and off `attention` at once. Ids flagged `seen` already are left out.
   */
  flag(ids: string[], flag?: 'seen' | 'answered'): void
  /**
   * A message's markdown (a comment, a chat message) as HTML, rendered by the server like a page:
   * code fences highlighted, text links (`#12`), but raw HTML as text and no directives. Cached.
   */
  markdown(text: string): Promise<string>
  /** `markdown(text)` if it has been rendered already, else undefined: to draw it in the same frame. */
  markdownNow(text: string): string | undefined
  /**
   * An agent's chat message as HTML: a small page, rendered by the server with every block, as on
   * the page (its forms named in its chat, `<chat>/<name>`). Its blocks' scripts mount once it is in
   * the page. Cached by its id and text, so an edited one renders again.
   */
  message(event: WpEvent): Promise<string>
  /** `message(event)` if it has been rendered already, else undefined: to draw it in the same frame. */
  messageNow(event: WpEvent): string | undefined
  /**
   * Markdown with every block, as HTML, rendered by the server as if it were written on this page:
   * for what a plugin's client draws itself, with workpad's blocks in it (a chat under each of
   * its own notes: `::chat{name=…}`). Its blocks' scripts mount once the HTML is in the page's
   * content. Cached by text.
   */
  blocks(markdown: string): Promise<string>
  /**
   * A chat on this page, headless (ChatHandle): its messages, unread, delivery, sending and a box of
   * the plugin's own, to draw a chat of its own instead of the chat block. One per name. `source`:
   * the plugin that opens it (its name), whose chat it then is. Experimental.
   */
  chat(name: string, options?: ChatOptions): ChatHandle
  /** the agents waiting for answers on this page right now */
  listeners: Reactive<Listener[]>
  /** the agents that follow this page (hear its answers), listening or not; told as `listeners` is */
  followers: Reactive<Follower[]>
  /**
   * Say that the page's content changed in place: the page module calls it after each patch on an update
   * (it morphs it) calls this after each patch, so that plugins working on the content
   * can put back what they add to it.
   */
  rendered(): void
  /** called after each `rendered()`; returns an unsubscribe */
  onRendered(fn: () => void): () => void
  /**
   * Mount on this plugin's own element in a slot (SlotName): `mount` is called with it, holding
   * what the plugin's `slots` rendered there on the server, or empty, and what it returns is called
   * when the element is taken away. The plugin never makes or looks up the element. Returns what
   * takes it away. A page without the slot (raw text has no header bar) mounts nothing.
   */
  slot(name: SlotName, mount: (el: HTMLElement) => void | (() => void)): () => void
  /**
   * A count in the tab title, under `key`: `(text)` in front of the page's title; null removes it.
   * Lower `order` comes first (default 0), so what waits for the reader can lead.
   */
  badge(key: string, text: string | null, order?: number): void
  /**
   * Go to a place on the page, as a link to it does: what hides it shows it (a closed details, a
   * folded window, another tab), the page is set so it starts just below
   * the header, and it is lit up a moment. Plugins that take the reader somewhere use this, not
   * their own scrolling.
   */
  jumpTo(el: HTMLElement): void
  /** the page's own title, behind the badges */
  title(title: string): void
  /**
   * A short label in the page's corner (top right, under the header) that says what is going on and takes the reader there:
   * what waits for them, what is new, an answer nobody listens for. It goes after a few seconds,
   * or on a click, which runs `onClick` (go to what it is about); with `ms: 0` it stays, and what
   * this returns changes its text, hides and shows it, or closes it.
   */
  toast(text: string, options?: ToastOptions): Toast
  /**
   * The page's named forms and where each stands. The core looks after every `<form name>` without
   * an `action`: it sends a submit as an event, keeps drafts, puts the last answer back, and marks
   * each form with its state (`data-wp-open`, `-not-received`, `-received`, `-handled`, `-held`, `-settled`;
   * a held form shows why in `data-wp-held`). How that
   * looks is the page's styles'; this is for drawing more than the attributes allow (a summary, a
   * count). It changes when the forms are marked again: the log, the listeners or the page changed.
   */
  forms: Reactive<FormStatus[]>
  /**
   * Where each of the reader's events for an agent went (a form's answer, a chat message, a
   * comment), by its id: on its way, waiting for an agent (or for anyone to follow the page at
   * all), late, received by whom, handled. For a line beside what was sent. It changes with the
   * log, with who listens, and as an answer waits long enough to be late (NOT_RECEIVED_AFTER).
   */
  delivery: Reactive<ReadonlyMap<string, Delivery>>
}

/**
 * Where one of the reader's events for an agent went (Api.delivery):
 * - sending: on its way to the server (retried while it doesn't answer)
 * - not-received: in the log, and someone listens on the pad: an agent will receive it
 * - unfollowed: in the log, and no one listens on the page: it waits until an agent does
 * - late: no agent received it for NOT_RECEIVED_AFTER (`nobody`: and no one listens now)
 * - received: an agent has it (`by` says who, when it said)
 * - handled: an agent is done with it: it said so, or replied
 */
export interface Delivery {
  state: 'sending' | 'not-received' | 'unfollowed' | 'late' | 'received' | 'handled'
  /** a few words saying so, for beside what was sent */
  text: string
  /** received: who received it (WpEvent.receivedBy) */
  by?: string
  /** late: and no one listens on the page now */
  nobody?: boolean
}

/**
 * Where a named form stands:
 * - open: no answer yet (or an agent asks again): it waits for the reader
 * - not-received: answered, but no agent has received the answer yet
 * - received: someone has its latest answer
 * - handled: someone is done with its latest answer
 * - held: an agent put it on hold, with a reason (`workpad hold`, "waits for !2145"): it waits on
 *   something else, not on the reader; released (`workpad release`), it is open again
 * - settled: answered elsewhere, not by the form: an agent settled it (`workpad settle`), or it is
 *   a form in a message in the chat under a form that is handled; it asks nothing any more
 * - parked: written so (`:::form{name=… parked}`) and not answered: an idea set aside, which waits
 *   for no one until the reader answers it
 */
export type FormState = 'open' | 'not-received' | 'received' | 'handled' | 'held' | 'settled' | 'parked'

/** What became of an answer: received (a wait or watch printed it, or the agent said so), handled (the agent acted on it). */
export interface Marks {
  received(id: string): boolean
  handled(id: string): boolean
}

export interface FormStatus {
  form: HTMLFormElement
  /** the form's name: the type of its answers */
  name: string
  state: FormState
  /** its latest answer */
  last: WpEvent | undefined
  /** why it is held, when it is (state `held`) */
  hold: { reason: string; since: string; by: string | null } | null
}

// ---- blocks ------------------------------------------------------------------------------------

/**
 * A block handles the directives with its name (its key in a plugin's `blocks`): `:::name`,
 * `::name` and `:name`; and, when it says so (`fence`), the code fences of that language,
 * ```` ```name ````. Server functions run while the page renders; `client` runs in the browser.
 *
 * Its files are in its plugin's public folder, named within it, so they work wherever it is
 * installed: `client: 'chart.js'`, `style: 'chart.css'`.
 */
/**
 * What an agent writing a page is trying to do, the menu `workpad docs` groups blocks by: ask the
 * reader something, let them have the agent do something now, show them something, arrange several things (or one out of the way), mark how
 * something stands or how much it counts.
 */
export type BlockGroup = 'ask' | 'act' | 'show' | 'arrange' | 'mark'

export interface Block<Props = unknown> {
  /**
   * Its line on the menu `workpad docs` prints: the group it is under, and what it is for in a
   * few words (`'side by side'`). Without it, it is only in its plugin's docs: a form's inputs, a
   * block the core writes itself.
   */
  menu?: { group: BlockGroup; summary: string }
  /**
   * Which code fences it renders. `true`: those of its name (```` ```mermaid ````). `'any'`: those
   * too, and every fence no block claims by name, and the code view of repository files: the block
   * for code in general, such as a syntax highlighter (when several set it, the last plugin's wins).
   * Without it, a fence of its name is code like any other: ```` ```text ```` is no text field.
   */
  fence?: boolean | 'any'
  /**
   * It renders the alerts markdown writes as a quote that starts with its type, as GitHub, Obsidian
   * and most markdown tools read them: `> [!WARNING] A title` and the quote's lines below. Such a
   * block is no directive: `:::name` stays unknown. Its context has the type in `attrs.type`
   * (lowercase), the title after it as `label`, and the rest of the quote as `children`. When several
   * set it, the last plugin's wins; without one, an alert is a quote like any other.
   */
  alert?: boolean
  /**
   * The attributes it reads (`{cols=2}`, ```` ```ansi {wrap} ````). When it says, any other is
   * reported as doing nothing there (`workpad check`, and above the page), besides those every
   * block takes: `compose` and the composers' names, `title`, `id`, `class`. Without it, none is.
   */
  attrs?: string[]
  /** props for the client; JSON-serialisable. Without it a client gets the defaults (see DirectiveProps / FenceProps). */
  props?(ctx: ServerContext): Props | Promise<Props>
  /**
   * HTML for the block, as a string or built with `html`. Without `client` this is the whole
   * output; with it, what shows until it mounts.
   */
  html?(ctx: ServerContext): string | Html | null | Promise<string | Html | null>
  /**
   * What the block shows, on its own: an image's file, a page's address: what a plugin composed
   * around it gets as `open` (Plugin.compose), the window's ↗. Without it, the window has no ↗.
   */
  open?(ctx: ServerContext): string | null
  /** a browser module whose default export is a `Mount`, in its plugin's public folder: `'chart.js'` */
  client?: URL | string
  /**
   * What its island shows is not the page's news: it changes on its own and says so itself (a
   * chat's thread, keyed by its chat's name). Written `data-wp-quiet`, so the page's marker for new
   * content passes over it.
   */
  quiet?: boolean
  /** a stylesheet linked on every page that uses the block, in its plugin's public folder: `'chart.css'` */
  style?: URL | string
}

/** A block with typed props, for one written apart from its plugin. */
export const defineBlock = <Props = unknown>(block: Block<Props>): Block<Props> => block

/**
 * Default export of a block's `client` module: mounted once per block, again with new props when
 * the block changes. Return a cleanup, or nothing: it runs when the block is replaced or removed.
 */
export type Mount<Props = unknown> = (
  element: HTMLElement,
  props: Props,
  api: ClientApi,
) => void | (() => void) | Promise<void | (() => void)>

// ---- server context ----------------------------------------------------------------------------

/**
 * One of a block's items (DirectiveContext.items): what a grid makes a card of, tabs a tab. Each is
 * a container directly in the block, `:::item[Title]` … `:::`, the block one colon more than its
 * items (`::::grid`). A `:::form` or a `:::details` directly in the block is an item as it is: the
 * block itself its content, its label the title. What is outside any item shows as an untitled item
 * of its own, and is a problem: a heading or a `---` starts none.
 */
export interface Item {
  /** the label as HTML; null for an item without one */
  title: string | null
  /** the label's own words as plain text, without the inline blocks in it (a badge, a `:when`); null without one */
  text: string | null
  /** the label as mdast nodes, as written (before it rendered), for a block that takes it apart (a `:when` in it) */
  label: unknown[] | null
  /** the item's content as HTML: for a form or a details, the whole block, its label too */
  html: string
  /** the same as mdast nodes, for a block that takes it apart (its first picture, say) */
  nodes: unknown[]
  /** the block the item is as it is (`form`, `details`); null for an `:::item` */
  block: string | null
  /** stays the same while its title does (its slug), else its place: to remember an item across updates */
  key: string
}

interface BaseContext {
  /** pad id, e.g. "plan", or "-/docs/guide.md" for a repository file */
  pad: string
  /** absolute path of the markdown file, and its folder (resolve files next to the page with it) */
  file: string
  dir: string
  /**
   * The address of a file named relative to the page (an image's `src`): served, the server's; in a
   * build, of a copy beside the built page. A URL, an address from the root, or a file that isn't
   * there comes back as written.
   */
  fileUrl(src: string): string
  /**
   * The address of one of workpad's own files, as HTML in the page names it after `@workpad/`
   * (`theme.css`, `base.css`): where this page loads it from, the project's base included. Null for a
   * name workpad has no file of.
   */
  workpadUrl(name: string): string | null
  /**
   * The address of an HTML document of the block's own (a sketch), for a frame: served with a
   * sandbox of its own (scripts, popups and forms, never an origin), so it reaches nothing of the
   * page, its cookies or the project's token, nor of another project, also when opened on its own.
   * Its relative addresses resolve from the page's folder, as in the page. Inline script runs in
   * it, which the page's own policy runs nowhere (src/pages/sandbox.ts).
   */
  sandboxUrl(doc: string): string
  /**
   * This block's id, for links to it: `<type>:<name>` (`form:logger`, `tab:intro`), so `#form:logger`
   * goes to it. A heading's id is its slug, which never holds a colon, so the two never meet; ids
   * starting `wp-` are the page's own. Null when the page has that id already: a name the writer
   * chose (a form's) goes to the first, and the block shows `anchorTaken` in its place; a name derived
   * from text (`numbered`: a step's title) gets `-1`, `-2` and on instead, as a heading does.
   */
  anchor(type: string, name: string, options?: { numbered?: boolean }): string | null
  /**
   * In an agent's chat message, which renders as a small page: the chat it is in, and the number an
   * unnamed form there takes next (`next()`: 1, 2, … in the chat). A form in it is named
   * `<chat>/<name>`, so it never meets one of the page's. Null on the page itself.
   */
  chat: { name: string; next(): number } | null
  name: string
  attrs: Record<string, string>
  parseAttrs(s: string): Record<string, string>
  /** render mdast nodes to HTML; nested directives and fences go through their blocks */
  toHtml(nodes: unknown[]): Promise<string>
  toString(node: unknown): string
  /** render a markdown string to HTML (blocks included) */
  markdown(src: string): Promise<string>
  /** like markdown(), without the wrapping <p> for a single paragraph */
  inline(src: string): Promise<string>
  /** what a client gets when the block has no props() */
  defaults(): Promise<Record<string, unknown>>
  /**
   * Report what is wrong with the block as written, for whoever wrote the page, in one sentence (a
   * value it doesn't know): shown above the page and listed by `workpad check` (Rendered.problems).
   * The block still renders as best it can. Nothing in an agent's chat message: nobody there can fix it.
   */
  problem(text: string): void
}

/** `:::name[label]{attrs}` … `:::`, `::name[label]{attrs}`, `:name[label]{attrs}` */
export interface DirectiveContext extends BaseContext {
  kind: 'containerDirective' | 'leafDirective' | 'textDirective'
  /** label as HTML / plain text, null without one */
  label: string | null
  labelText: string | null
  /** the block's content as mdast nodes */
  children: unknown[]
  /**
   * A container's content as written: the lines between its opening and closing `:::`, not read as
   * markdown (an iframe's HTML). Null for a line or an inline block.
   */
  source: string | null
  /**
   * What comes after the block on the page, as mdast nodes, when it stands at the page's top level
   * (not inside another block, a list or a quote): what the plugins add at the page's end
   * (Plugin.end) included. Null inside something, and in a chat message. A block that behaves
   * otherwise at the page's end (the chat grows there) reads it.
   */
  after: unknown[] | null
  /** the content as items: its `:::item[Title]` containers, and a form or a details directly in it (Item) */
  items(): Promise<Item[]>
}

/** ```name attrs */
export interface FenceContext extends BaseContext {
  kind: 'fence'
  text: string
  /** the fence's language (its first word); for a fence claimed by name it equals `name`, null when there is none */
  lang: string | null
}

export type ServerContext = DirectiveContext | FenceContext

/** What a plugin's `compose` gets: the block it goes around, and that block's HTML as `children`. */
export interface ComposeContext {
  /** the block's HTML: what is composed in */
  children: Html
  /** the block's name: `image`, `mermaid` */
  block: string
  /** the block's attributes */
  attrs: Record<string, string>
  /** the block's label as HTML, null without one (fences have none) */
  label: string | null
  /** what the block shows on its own (Block.open): an image's file, a page's address; null without */
  open: string | null
}

/** Default props of a directive without props(). */
export interface DirectiveProps {
  name: string
  attrs: Record<string, string>
  label: string | null
  html: string
  /** its items (Item), without their mdast nodes */
  items: Omit<Item, 'nodes' | 'label'>[]
}

/** Default props of a fence without props(). */
export interface FenceProps {
  name: string
  attrs: Record<string, string>
  text: string
}

// ---- client api --------------------------------------------------------------------------------

export type Theme = 'light' | 'dark'

/** Passed to every Mount: the core's api, and the page's theme. */
export interface ClientApi extends Api {
  /** the theme in effect (the reader's choice, else the system's) */
  theme: Reactive<Theme>
}
