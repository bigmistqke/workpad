/**
 * The project's config and what is made of it.
 *
 * Node loads it (see load.ts), so it can be TypeScript and import plugins from the project's own
 * node_modules. What the loader makes of it: the plugins (the built-in ones, then the config's), and
 * the pages (how markdown is rendered with their blocks).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileFilter, type FileFilter, type FilesConfig } from './files.ts'
import { fileURLToPath } from 'node:url'
import { importFresh, importOwn } from './load.ts'
import type { Pages } from './pages/index.ts'
import { CORE_API, pluginCommands } from './plugins.ts'
import { inPublic, publicDirOf } from './public.ts'
import { checkRoles, type Roles } from './roles.ts'
import { checkRemotes, type RemoteConfig } from './entries.ts'
import type { BuildConfig, Config, EventAnchor, Plugin } from './define.ts'
import type { Project } from './config.ts'
import { timer } from './timers.ts'
import { registerPlugins } from './chat-hooks.ts'
import { knowSteps } from './write-guard.ts'

/** A config as loaded: what went wrong is in `errors`. */
export interface LoadedConfig {
  /** how pages render, with the plugins' blocks; null when the config failed to load, or for the command line */
  pages: Pages | null
  plugins: Plugin[]
  /** the plugins' event types declared `handOut: true`: those that reach an agent unasked */
  handedOut: Set<string>
  /**
   * the plugins' event types declared `forReader: true`: from the agent, a message for the reader;
   * each with the `data` fields it requires
   */
  forReader: Map<string, string[]>
  /** where a message of each of those types shows on the page (EventSpec.anchor), for those that say */
  anchors: Map<string, EventAnchor>
  /** the plugins' event types that require `data` fields (EventSpec.requires), with those fields */
  requires: Map<string, string[]>
  /** each plugin's public folder, by name: the one place its browser files are served from */
  publicDirs: Map<string, string>
  /** whether it serves the project's own files, and which (src/files.ts) */
  files: boolean
  fileFilter: FileFilter
  /** what `workpad build` makes */
  build: BuildConfig
  /** the config's `roles`, checked: what an agent given one hears (roles.ts) */
  roles: Roles
  /** the config's `remotes`, checked as the machine config's are: the servers its pads reach (remote-relay.ts) */
  remotes: Record<string, RemoteConfig>
  /** the config as written, checked: what a plugin reads of it (PluginContext.config) */
  config: Config
  /**
   * what is not wrong enough to stop the config, but should be fixed: `workpad check` says it once
   * (handOutWarnings)
   */
  warnings: string[]
  errors: unknown[]
}

const NAME = /^[\w-]+$/
/** The command line's own commands: a plugin can't be named like one, since its commands are `workpad <name>`. */
export const BUILTIN_COMMANDS = new Set([
  'serve',
  'init',
  'where',
  'new',
  'agent',
  'show',
  'check',
  'settle',
  'hold',
  'release',
  'url',
  'anchors',
  'get',
  'set',
  'add',
  'remove',
  'move',
  'tick',
  'docs',
  'events',
  'listen',
  'append',
  'handled',
  'thread',
  'status',
  'scroll',
  'trace',
  'mv',
  'archive',
  'destroy',
  'prune',
  'build',
  'edit',
  'skill',
  'paths',
  'help',
  'fetch',
  'migrate',
])
// folders in .workpad/ that are the core's or meant for the project's own plugins (a plugin's own
// folder holds its data, ignored by git; `pages` the file a migrated project keeps where its pads were; `assets` the plugins' files, assets.ts; `backup` the copies
// `workpad migrate` takes), the built-in commands, and `workpad`, the owner of the core's own
// migration steps
const RESERVED = new Set(['pads', 'pages', 'plugins', 'archive', 'assets', 'backup', 'workpad', ...BUILTIN_COMMANDS])

/** A plugin's own folder, `.workpad/<name>/`, made with a .gitignore that ignores all of it. */
export function pluginDir(wp: string, name: string): string {
  const dir = path.join(wp, name)
  fs.mkdirSync(dir, { recursive: true })
  const ignore = path.join(dir, '.gitignore')
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, `# what the ${name} plugin keeps; not for git\n*\n`)
  return dir
}

/** A file reference (URL, file: URL string, or absolute path) → absolute path. */
export function toPath(ref: unknown): string {
  if (ref instanceof URL || (typeof ref === 'string' && ref.startsWith('file:'))) return fileURLToPath(ref)
  return String(ref)
}

/**
 * The built-in plugins, made anew for every load of the config; their code is loaded once per process,
 * and again when it changes (importOwn).
 */
async function builtinPlugins(): Promise<Plugin[]> {
  const { builtins } = await importOwn('plugins')
  return builtins()
}

/** A file's modification time and size, to see that it changed; '' when it isn't there. */
export function fileSignature(file: string): string {
  try {
    const st = fs.statSync(file)
    return `${st.mtimeMs}:${st.size}`
  } catch {
    return ''
  }
}

/** Check a plugin, as the config gives it. */
/** The names a block's context has from the core (BaseContext, DirectiveContext, FenceContext): no plugin adds one. */
const CORE_CONTEXT = new Set(
  'page file dir fileUrl workpadUrl sandboxUrl anchor chat name attrs parseAttrs toHtml toString markdown inline defaults problem kind label labelText children source after items text lang node'.split(
    ' ',
  ),
)

/** What the plugins add to every block's context (Plugin.context), by name; a name taken fails the config. */
function blockContextOf(plugins: Plugin[], where: string | null) {
  const adds = new Map<string, (ctx: any, ...args: any[]) => unknown>()
  const by = new Map<string, string>()
  for (const p of plugins)
    for (const [name, add] of Object.entries(p.context ?? {})) {
      if (typeof add !== 'function') throw new Error(`plugin ${p.name}: context.${name} must be a function`)
      if (CORE_CONTEXT.has(name)) throw new Error(`plugin ${p.name}: context.${name} is the core's, a block's context has it already`)
      if (by.has(name)) throw new Error(`plugin ${p.name}: context.${name} is plugin ${by.get(name)}'s already${where ? ` (${where})` : ''}`)
      by.set(name, p.name)
      adds.set(name, add.bind(p))
    }
  return adds
}

function checkPlugin(e: Plugin, where: string | null) {
  if (typeof e !== 'object' || !NAME.test(e?.name ?? ''))
    throw new Error(`a plugin in ${where} needs a name: letters, digits, - and _`)
  if (RESERVED.has(e.name))
    throw new Error(`plugin name "${e.name}" in ${where} is taken by the core (a folder in .workpad/ or a command)`)
  // its routes would be mounted over the core's own at /api/<name>
  if (CORE_API.has(e.name))
    throw new Error(`plugin name "${e.name}" in ${where} is taken by the core's API (/api/${e.name}): name it otherwise`)
  pluginCommands(e) // checks them
  for (const type of Object.keys(e.events ?? {}))
    if (!type.startsWith(`${e.name}:`) || type.length <= e.name.length + 1)
      throw new Error(`plugin ${e.name}: event type "${type}" must be named after it: ${e.name}:<what>`)
}

/**
 * What a plugin's events get wrong about the reader's messages, one sentence each: an event handed to
 * an agent (`handOut`) that carries what the reader wrote (it requires `text`, or is `forReader`, a
 * message) but doesn't say which chat a reply to it goes in (`replyIn`). An agent handed one has no
 * chat to answer in, and `workpad handled` takes it as an answer. A chat message is the chat's own.
 */
export function handOutWarnings(p: Plugin): string[] {
  return Object.entries(p.events ?? {}).flatMap(([type, spec]) =>
    type !== 'chat:message' && spec?.handOut && !spec.replyIn && (spec.forReader || spec.requires?.includes('text'))
      ? [
          `plugin ${p.name}: event \`${type}\` is handed to agents and carries what the reader wrote, but says no chat to reply in: write it as a \`chat:message\` in the plugin's own chat (api.chat), or give it \`replyIn\``,
        ]
      : [],
  )
}

/**
 * The config, cached until invalidate() (which loads it afresh). Errors are returned, not thrown:
 * a config that fails to load leaves the project without its plugins, so pages show as raw text,
 * and serves no repository files.
 *
 * The project's plugins are the built-in ones, then the config's: one with a built-in's name
 * replaces it. Their blocks make the pages. `pages: false` leaves the pages out, for the command
 * line, which only needs the plugins (their commands, the session, their events).
 */
/**
 * `files`: which of its own files the project serves when its config doesn't say (a machine config's
 * root can say it for all of its projects; see RootConfig).
 */
export function createConfigLoader(
  proj: Project,
  { pages: withPages = true, files: filesDefault = true }: { pages?: boolean; files?: boolean | FilesConfig } = {},
) {
  let cached: Promise<LoadedConfig> | null = null
  let failedAt: number | null = null
  let loaded = new Map<string, string>()

  async function load(): Promise<Omit<LoadedConfig, 'errors'>> {
    // no config file: the defaults, the same as an empty config
    const configFile = proj.configFile
    // what this load is made of, as it was when it was read (see sources())
    const read = new Map<string, string>()
    loaded = read
    if (configFile) read.set(configFile, fileSignature(configFile))
    const imported = new Set<string>()
    const mod = configFile
      ? await importFresh(configFile, imported).finally(() => {
          for (const f of imported) if (!read.has(f)) read.set(f, fileSignature(f))
        })
      : { default: {} }
    // a config can also be a function that returns one
    const exported: Config | (() => Config | Promise<Config>) = mod.default
    const config: Config = typeof exported === 'function' ? await exported() : exported
    const plugins: Plugin[] = await builtinPlugins()
    const builtin = new Set(plugins.map(p => p.name))
    const added = new Set<string>()
    for (const e of [config?.plugins ?? []].flat(Infinity) as Plugin[]) {
      if (!e) continue
      checkPlugin(e, configFile)
      if (added.has(e.name)) throw new Error(`two plugins are named "${e.name}" in ${configFile}`)
      added.add(e.name)
      // one with a built-in's name replaces it, in its place
      if (builtin.has(e.name)) plugins[plugins.findIndex(p => p.name === e.name)] = e
      else plugins.push(e)
    }
    // each plugin's browser files are served from its public folder alone: its files are named in it
    const publicDirs = new Map(plugins.map(p => [p.name, publicDirOf(p, proj.wp)]))
    const blocks = plugins.flatMap(p =>
      Object.entries(p.blocks ?? {}).map(([name, block]) => ({
        name,
        block,
        plugin: p.name,
        public: publicDirs.get(p.name)!,
      })),
    )
    const styles = plugins
      .filter(p => p.style)
      .map(p => ({ plugin: p.name, file: inPublic(publicDirs.get(p.name)!, p.style!, `plugin ${p.name}: style`) }))
    const links = plugins.flatMap(p => (p.links ? [p.links.bind(p)] : []))
    // the plugins that compose themselves around other blocks (Plugin.compose): a block with an
    // attribute of their name
    const composers = new Map(
      plugins.flatMap(p => (typeof p.compose === 'function' ? [[p.name, p.compose.bind(p)] as const] : [])),
    )
    const context = blockContextOf(plugins, configFile)
    const ends = plugins.flatMap(p => (p.end ? [p.end.bind(p)] : []))
    // loaded only for pages: the markdown stack and the renderer, which the command line never needs
    // (DESIGN.md, Load only what's needed)
    const pages = withPages
      ? (await import('./pages/index.ts')).createPages({ blocks, style: config?.style, styles, links, composers, context, ends })
      : null
    const declared = (flag: 'handOut' | 'forReader') =>
      new Set(
        plugins.flatMap(p =>
          Object.entries(p.events ?? {})
            .filter(([, spec]) => spec?.[flag])
            .map(([type]) => type),
        ),
      )
    // what speaks to an agent about the reader's messages reads them from here (chat-hooks.ts)
    registerPlugins(plugins)
    knowSteps(proj.wp, plugins)
    const specs = plugins.flatMap(p => Object.entries(p.events ?? {}))
    const requires = new Map(specs.flatMap(([type, spec]) => (spec?.requires?.length ? [[type, spec.requires] as const] : [])))
    return {
      pages,
      plugins,
      handedOut: declared('handOut'),
      forReader: new Map([...declared('forReader')].map(type => [type, requires.get(type) ?? []])),
      anchors: new Map(
        specs.flatMap(([type, spec]) => (spec?.forReader && typeof spec.anchor === 'function' ? [[type, spec.anchor] as const] : [])),
      ),
      requires,
      publicDirs,
      files: (config?.files ?? filesDefault) !== false,
      fileFilter: fileFilter(config?.files ?? filesDefault),
      build: config?.build ?? {},
      roles: checkRoles(config?.roles, configFile),
      remotes: checkRemotes(config?.remotes, configFile ?? 'the config', null) ?? {},
      config: config ?? {},
      warnings: plugins.flatMap(handOutWarnings),
    }
  }

  function config(): Promise<LoadedConfig> {
    // a failed config is tried again after a while: what failed may lie outside its file (a package
    // installed, a link made), and no change to the file would reload it
    if (failedAt !== null && Date.now() - failedAt > timer('configRetry')) cached = null
    cached ??= load().then(
      value => {
        failedAt = null
        return { ...value, errors: [] }
      },
      error => (
        (failedAt = Date.now()),
        {
        pages: null,
        plugins: [],
        handedOut: new Set<string>(),
        forReader: new Map<string, string[]>(),
        anchors: new Map(),
        requires: new Map<string, string[]>(),
        publicDirs: new Map<string, string>(),
        files: false,
        fileFilter: fileFilter(),
        build: {},
        roles: new Map(),
        remotes: {},
        config: {},
        warnings: [],
        errors: [error],
      }
      ),
    )
    return cached
  }

  return {
    config,
    /**
     * The files the last load read: the config file and the local files it imports, each with its
     * signature (fileSignature) as it was read; for a server to see they changed since.
     */
    sources: (): ReadonlyMap<string, string> => loaded,
    invalidate: () => {
      cached = null
      failedAt = null
    },
  }
}
