// The project's config: its plugins, its stylesheet and whether it serves the repository's files.
// Node loads it (see load.ts), so it can be TypeScript and import plugins from the project's own
// node_modules. What the loader makes of it: the plugins (the built-in ones, then the config's), and
// the pages (how markdown is rendered with their blocks).
import fs from 'node:fs'
import path from 'node:path'
import { fileFilter, type FileFilter, type FilesConfig } from './files.ts'
import { fileURLToPath } from 'node:url'
import { importFresh, importOwn } from './load.ts'
import { createPages, type Pages } from './pages/index.ts'
import { pluginCommands } from './plugins.ts'
import { configRoutes, type NamedRoute } from './routes.ts'
import { inPublic, publicDirOf } from './public.ts'
import { checkRoles, type Roles } from './roles.ts'
import type { BuildConfig, Config, Plugin } from './define.ts'
import type { Project } from './config.ts'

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
  /** the plugins' event types that require `data` fields (EventSpec.requires), with those fields */
  requires: Map<string, string[]>
  /** each plugin's public folder, by name: the one place its browser files are served from */
  publicDirs: Map<string, string>
  /** whether it serves the project's own files, and which (src/files.ts) */
  files: boolean
  fileFilter: FileFilter
  /** what `workpad build` makes */
  build: BuildConfig
  /** the config's own routes (`routes`), checked: `/api/routes/<name>`, `workpad fetch <name>` */
  routes: NamedRoute[]
  /** the config's `roles`, checked: what an agent given one hears (roles.ts) */
  roles: Roles
  /** the config as written, checked: what a plugin reads of it (PluginContext.config) */
  config: Config
  errors: unknown[]
}

const NAME = /^[\w-]+$/
/** The command line's own commands: a plugin can't be named like one, since its commands are `workpad <name>`. */
export const BUILTIN_COMMANDS = new Set([
  'serve',
  'init',
  'root',
  'new',
  'agent',
  'show',
  'check',
  'migrate',
  'settle',
  'hold',
  'release',
  'url',
  'anchors',
  'set',
  'docs',
  'events',
  'listen',
  'append',
  'handled',
  'thread',
  'status',
  'scroll',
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
])
// folders in .workpad/ that are the core's or meant for the project's own plugins (a plugin's own
// folder holds its data, ignored by git), the built-in commands, and `routes`, where the config's
// routes are mounted (a plugin's are at /api/<name>/)
const RESERVED = new Set(['pages', 'plugins', 'archive', 'routes', ...BUILTIN_COMMANDS])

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

/** The built-in plugins, afresh with every load of the config, like what a config imports itself. */
async function builtinPlugins(): Promise<Plugin[]> {
  const { builtins } = await importOwn('plugins')
  return builtins()
}

/** Check a plugin, as the config gives it. */
function checkPlugin(e: Plugin, where: string | null) {
  if (typeof e !== 'object' || !NAME.test(e?.name ?? ''))
    throw new Error(`a plugin in ${where} needs a name: letters, digits, - and _`)
  if (RESERVED.has(e.name))
    throw new Error(`plugin name "${e.name}" in ${where} is taken by the core (a folder in .workpad/ or a command)`)
  pluginCommands(e) // checks them
  for (const type of Object.keys(e.events ?? {}))
    if (!type.startsWith(`${e.name}:`) || type.length <= e.name.length + 1)
      throw new Error(`plugin ${e.name}: event type "${type}" must be named after it: ${e.name}:<what>`)
}

/** The config, its `live` checked: `{ workpad: 'read' | 'write' }`. */
function checkLive(config: Config, where: string | null): Config {
  const live = config.live
  if (live === undefined) return config
  if (typeof live !== 'object' || live === null || Array.isArray(live))
    throw new Error(`live in ${where}: an object, { workpad: 'read' } or { workpad: 'write' }`)
  for (const key of Object.keys(live))
    if (key !== 'workpad') throw new Error(`live in ${where}: unknown field ${key} (it has workpad)`)
  if (live.workpad !== undefined && live.workpad !== 'read' && live.workpad !== 'write')
    throw new Error(`live.workpad in ${where}: 'read' or 'write', not ${JSON.stringify(live.workpad)}`)
  return config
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
 * How long a config that failed to load is kept before it is tried again: what failed may lie
 * outside its file (a package installed, a link made), and no change to the file would reload it.
 */
const RETRY_FAILED_MS = 5000

/**
 * `files`: which of its own files the project serves when its config doesn't say (a machine config's
 * entry can say it for all of its projects; see EntryConfig).
 */
export function createConfigLoader(
  proj: Project,
  { pages: withPages = true, files: filesDefault = true }: { pages?: boolean; files?: boolean | FilesConfig } = {},
) {
  let cached: Promise<LoadedConfig> | null = null
  let failedAt: number | null = null

  async function load(): Promise<Omit<LoadedConfig, 'errors'>> {
    // no config file: the defaults, the same as an empty config
    const configFile = proj.configFile
    const mod = configFile ? await importFresh(configFile) : { default: {} }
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
    const ends = plugins.flatMap(p => (p.end ? [p.end.bind(p)] : []))
    const pages = withPages ? createPages({ blocks, style: config?.style, styles, links, composers, ends }) : null
    const declared = (flag: 'handOut' | 'forReader') =>
      new Set(
        plugins.flatMap(p =>
          Object.entries(p.events ?? {})
            .filter(([, spec]) => spec?.[flag])
            .map(([type]) => type),
        ),
      )
    const specs = plugins.flatMap(p => Object.entries(p.events ?? {}))
    const requires = new Map(specs.flatMap(([type, spec]) => (spec?.requires?.length ? [[type, spec.requires] as const] : [])))
    return {
      pages,
      plugins,
      handedOut: declared('handOut'),
      forReader: new Map([...declared('forReader')].map(type => [type, requires.get(type) ?? []])),
      requires,
      publicDirs,
      files: (config?.files ?? filesDefault) !== false,
      fileFilter: fileFilter(config?.files ?? filesDefault),
      build: config?.build ?? {},
      routes: configRoutes(config?.routes, configFile),
      roles: checkRoles(config?.roles, configFile),
      config: checkLive(config ?? {}, configFile),
    }
  }

  function config(): Promise<LoadedConfig> {
    if (failedAt !== null && Date.now() - failedAt > RETRY_FAILED_MS) cached = null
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
        requires: new Map<string, string[]>(),
        publicDirs: new Map<string, string>(),
        files: false,
        fileFilter: fileFilter(),
        build: {},
        routes: [],
        roles: new Map(),
        config: {},
        errors: [error],
      }
      ),
    )
    return cached
  }

  return {
    config,
    invalidate: () => {
      cached = null
      failedAt = null
    },
  }
}
