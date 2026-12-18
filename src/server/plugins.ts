/**
 * Sets up the plugins once per loaded config, with their routes in one table.
 *
 * The plugins: each one's setup run once per loaded config, the core's own plugin (core.ts) set up
 * apart from them, their routes in one table, and what a route gets with its request. Also the
 * server as a client of itself, which is what a plugin's PluginContext.wp is.
 */
import type { IncomingMessage } from 'node:http'
import type { Plugin, PluginContext, RouteContext } from '../define.ts'
import { pluginDir, type LoadedConfig } from '../loader.ts'
import { withAssetsDir } from '../assets.ts'
import { mountRoutes, type MountedRoute } from '../plugins.ts'
import { client, probe, type Target, type Workpad } from '../api.ts'
import { projectServer } from '../running.ts'
import type { createAuth } from '../auth.ts'
import { inPublic } from '../public.ts'
import type { SetUp } from '../document.ts'
import { workpadPlugin, type Core } from '../core.ts'
import type { ServerContext } from './context.ts'

export interface PluginsDeps {
  auth: ReturnType<typeof createAuth>
  /** what the core's own plugin asks of the server (core.ts) */
  core: Core
  /** hear what the server hears (PluginContext.onChange) */
  hear: PluginContext['onChange']
  /** say a tab shows a page (PluginContext.follow; live.ts) */
  follow: PluginContext['follow']
}

export function createPlugins({ project, base, config }: ServerContext, deps: PluginsDeps) {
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
          authorized: deps.auth.authorized,
          config: c.config,
          wp: self,
          onChange: deps.hear,
          follow: deps.follow,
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
  const core = workpadPlugin(deps.core)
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
    const context = { project, dataDir, config, wp, onChange, follow, authorized: deps.auth.authorized(req) }
    return withAssetsDir(context, project.wp, hit.plugin)
  }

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
    { token: deps.auth.token, agent: null },
  )

  return { pluginDirs, pluginHooks, routeHooks, routeTable, routeContext, noteSelf }
}
