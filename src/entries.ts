/**
 * Finds the projects one server of the root serves, from the machine config.
 *
 * The machine's root: the projects one server of the root serves itself, found from include and exclude globs
 * in the machine config (`config.json` in the machine folder, see machineDir).
 *
 *   { "port": 4777,
 *     "root": {
 *       "include": ["~/rg/develop", "~/rg/develop/.claude/worktrees/*", "~/rg/worksite/jobs/*"],
 *       "exclude": ["~/rg/worksite/archive/**"] } }
 *
 * Every folder an include matches, that no exclude matches and that has a `.workpad/` folder, is
 * a project of the root. It is served at /<folder>/, the folder's own name (`develop`, `cmux`),
 * with `-2`, `-3` when the name is taken: by an earlier folder, by a remote's name or by a name the
 * server keeps (api, _, -). Discovery is a pure function of the config and the disk, so the server
 * runs it again to see projects come and go.
 *
 * Besides the root's folders, the machine config's `remotes` name other servers this one lists in its
 * overview and points at, without serving them: each says what it is with a `type`.
 *
 *   "remotes": {
 *     "mini": { "type": "ssh", "host": "mini", "localPort": 4779 },
 *     "proj": { "type": "ssh", "host": "mini", "localPort": 4780, "path": "~/rg/develop" },
 *     "dev":  { "type": "local", "path": "~/rg/develop/.claude/worktrees/*" } }
 *
 * `ssh` is another machine's board, over a tunnel kept open at localhost:<localPort> (tunnel.ts), its
 * `host` a machine as ssh takes it; with a `path` it is that one project's server there. `local` is a glob
 * of folders on this disk: each match with a `.workpad/server.json` whose server answers is listed
 * as that server's own board, its links at its own port, with no tunnel (remote-board.ts). Discovery
 * here leaves remotes out.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_PORT } from './config.ts'
import type { FilesConfig } from './files.ts'

/** The root of the machine config: this disk's folders, which of them are its projects. */
export interface RootConfig {
  include: string[]
  exclude?: string[]
  /**
   * which of their own files its projects serve and watch, when a project's config doesn't say, as
   * a project's config has it: false none (only `.workpad/` is watched), `{ include, exclude }`
   * some (default: true, all but node_modules and .git)
   */
  files?: boolean | FilesConfig
}

/**
 * Another machine's board, over ssh: `host` is the machine as `ssh` takes it (a name of
 * ~/.ssh/config, or user@host), its root's server; with a `path`, the folder there as -C takes it,
 * the server of that one project. `localPort` is where this machine serves it, the tunnel's local
 * end at localhost, and so the address its pages have in the browser.
 */
export interface SshRemote {
  type: 'ssh'
  host: string
  localPort: number
  path?: string
}

/**
 * Servers on this disk, found by a glob of folders (`~`, `*` and `**` as the includes have them):
 * each match with a `.workpad/server.json` whose server answers is listed, its links at its own port.
 */
export interface LocalRemote {
  type: 'local'
  path: string
}

/** A server this one lists in its overview and doesn't serve: told apart by its `type`. */
export type RemoteConfig = SshRemote | LocalRemote

export const isSshRemote = (r: RemoteConfig): r is SshRemote => r.type === 'ssh'
export const isLocalRemote = (r: RemoteConfig): r is LocalRemote => r.type === 'local'

/** The remotes of the machine config, in config order. */
export const remotesOf = (config: MachineConfig): [string, RemoteConfig][] => Object.entries(config.remotes ?? {})

/** The globs of the local remotes' folders, in config order. */
export const localGlobs = (config: MachineConfig): string[] =>
  remotesOf(config).flatMap(([, r]) => (isLocalRemote(r) ? [r.path] : []))

/** A glob up to its first wildcard (all of it when it has none). */
function literalStart(glob: string, home: string): string {
  const parts = expandHome(glob, home).split('/')
  const wild = parts.findIndex(isGlobPart)
  return wild < 0 ? parts.join('/') : parts.slice(0, wild).join('/') || '/'
}

/** Where an ssh remote's board is: the machine, and the project's folder there (null: its root's server). */
export function sshRemote(remote: SshRemote): { host: string; path: string | null } {
  return { host: remote.host, path: remote.path ?? null }
}

/** The machine config: the root's server's port, its root and its remotes. */
export interface MachineConfig {
  port?: number
  /** the address the servers listen on (see listenHost) */
  host?: string
  /** the origins besides localhost a page may be at, to open its live channel and use its token */
  origins?: string[]
  /** where the root's server is reached, when not at http://localhost:<port> (see serverUrl) */
  url?: string
  /** the folders this server serves itself */
  root: RootConfig
  /** other servers its overview lists (see RemoteConfig) */
  remotes?: Record<string, RemoteConfig>
}

/** The name the root goes by wherever servers are told apart: the `entry` of each project it serves. */
export const ROOT = 'root'

/** A project found for the root: its folder, and the path it is served under (`/develop`). */
export interface RootProject {
  /** always ROOT: which server the project is of */
  entry: typeof ROOT
  /** '': the root has no groups, a project is addressed by its folder alone */
  group: ''
  /** the folder's own name, with `-2`, `-3` when taken (`develop`, `cmux-2`) */
  name: string
  dir: string
  /** the URL path it is served under, without a trailing slash: /<name> */
  base: string
  /** the root's `files`, when it sets it */
  files?: boolean | FilesConfig
}

/**
 * The machine folder: the machine config, `config.json`. `$WORKPAD_HOME`, else
 * `$XDG_CONFIG_HOME/workpad`, else `~/.config/workpad`. The root's server only reads it: what
 * runs in the server (any project's plugins) must not change which folders it serves, nor how it is
 * started (see Entries in DESIGN.md).
 */
export function machineDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WORKPAD_HOME) return path.resolve(env.WORKPAD_HOME)
  const xdg = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(xdg, 'workpad')
}

/**
 * The root's server's own folder, which it writes: its record (`server.json`), its log, the lock of
 * a start, and the overview's project. `$WORKPAD_STATE`, else `state/` in `$WORKPAD_HOME`
 * when that is set (a throwaway machine, in tests), else `$XDG_STATE_HOME/workpad`, else
 * `~/.local/state/workpad`.
 */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WORKPAD_STATE) return path.resolve(env.WORKPAD_STATE)
  if (env.WORKPAD_HOME) return path.join(path.resolve(env.WORKPAD_HOME), 'state')
  const xdg = env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state')
  return path.join(xdg, 'workpad')
}

export const machineConfigFile = (dir = machineDir()) => path.join(dir, 'config.json')
export const machineServerFile = (dir = stateDir()) => path.join(dir, 'server.json')
export const machineLogFile = (dir = stateDir()) => path.join(dir, 'server.log')

const NAME = /^[a-z0-9][a-z0-9._-]*$/i

/** An origin as a browser sends it (a scheme, a host, a port: no path), or null. A trailing / is let pass. */
function asOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const { origin, protocol } = new URL(value)
  return origin !== 'null' && /^https?:$/.test(protocol) && value.replace(/\/$/, '') === origin ? origin : null
}

// a served path's first part is a project's name: these are the server's own
const RESERVED = new Set(['api', '_', '-'])

/**
 * A config's `remotes`, checked, as the machine config and a project's config take them (the same
 * shape in both); undefined when it names none. `file`: the config, for the errors; `ownPort`: the
 * port of the server that reads it, which no tunnel may take (null: not known ahead, a project's).
 */
export function checkRemotes(value: unknown, file: string, ownPort: number | null): Record<string, RemoteConfig> | undefined {
  if (value == null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${file}: remotes must be an object`)
  const remotes: Record<string, RemoteConfig> = {}
  // the ports the ssh remotes' tunnels take, each the browser's address for one board
  const ports = new Map<number, string>()
  for (const [name, r] of Object.entries(value as Record<string, any>)) {
    if (!NAME.test(name) || RESERVED.has(name))
      throw new Error(`${file}: remote name ${JSON.stringify(name)}: letters, digits, . _ - only, and not api, _ or -`)
    if (name === 'root') throw new Error(`${file}: remotes.root: root is the name of this server's own row in the overview`)
    const type = r?.type
    if (type !== 'ssh' && type !== 'local') throw new Error(`${file}: remotes.${name}.type must be "ssh" or "local"`)
    const extra = Object.keys(r).filter(k => !['type', ...(type === 'ssh' ? ['host', 'localPort', 'path'] : ['path'])].includes(k))
    if (extra.length)
      throw new Error(
        `${file}: remotes.${name}: ${type === 'ssh' ? 'an ssh remote has type, host, localPort and path only' : 'a local remote has type and path only'}, not ${extra.join(', ')}`,
      )
    if (type === 'local') {
      if (typeof r.path !== 'string' || !r.path)
        throw new Error(`${file}: remotes.${name}.path must be a glob of folders, such as "~/rg/develop/.claude/worktrees/*"`)
      remotes[name] = { type, path: r.path }
      continue
    }
    const host = r.host
    if (typeof host !== 'string' || !/^[^\s:-][^\s:]*$/.test(host))
      throw new Error(`${file}: remotes.${name}.host must be a machine as ssh takes it, such as "mini" or "user@mini" (a folder there is its own key, path)`)
    if (r.path != null && (typeof r.path !== 'string' || !r.path))
      throw new Error(`${file}: remotes.${name}.path must be a folder on ${host}, such as "~/rg/develop"`)
    const at = Number(r.localPort)
    if (r.localPort == null || !(Number.isInteger(at) && at > 0 && at < 65536))
      throw new Error(`${file}: remotes.${name}.localPort must be a port number: where this machine serves ${host}, at localhost`)
    if (at === ownPort) throw new Error(`${file}: remotes.${name}.localPort ${at} is the server's own`)
    if (ports.has(at)) throw new Error(`${file}: remotes.${name}.localPort ${at} is remotes.${ports.get(at)}'s too`)
    ports.set(at, name)
    remotes[name] = { type, host, localPort: at, ...(r.path != null && { path: r.path }) }
  }
  return remotes
}

/**
 * The machine config, checked; null when there is none. Throws on one that is malformed, and on one
 * that is there but can't be read (a sandbox without a grant for it), rather than taking it for none.
 */
export function readMachineConfig(dir = machineDir()): MachineConfig | null {
  const file = machineConfigFile(dir)
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    // there, but not to be read: most likely a sandbox without a grant for it. Taken for absent, a
    // command would start a server of the project's own beside the root's server that serves it
    if (code === 'EPERM' || code === 'EACCES')
      throw new Error(
        `cannot read ${file} (${code}): if this runs in a sandbox, it needs a read grant for ${dir}. Without it, workpad can't tell which server serves this project`,
      )
    throw err
  }
  let raw: any
  try {
    raw = JSON.parse(text)
  } catch (err) {
    throw new Error(`${file}: ${(err as Error).message}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${file}: must be an object`)
  const port = raw.port == null ? undefined : Number(raw.port)
  // 0: any free port the system gives at each start, recorded in server.json (what the tests use)
  if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port < 65536))
    throw new Error(`${file}: port must be a port number, or 0 for any free one`)
  if (raw.entries != null)
    throw new Error(
      `${file}: entries is gone: the folders this server serves itself are root: { "include": [...], "exclude": [...] }, and the servers it lists are remotes`,
    )
  const checkName = (where: string, name: string) => {
    if (!NAME.test(name) || RESERVED.has(name))
      throw new Error(`${file}: ${where} name ${JSON.stringify(name)}: letters, digits, . _ - only, and not api, _ or -`)
  }
  const list = (v: unknown, what: string): string[] => {
    if (v == null) return []
    if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) throw new Error(`${file}: root.${what} must be a list of globs`)
    return v
  }
  if (raw.root != null && (typeof raw.root !== 'object' || Array.isArray(raw.root)))
    throw new Error(`${file}: root must be { "include": [...], "exclude": [...] }`)
  const files = raw.root?.files
  if (files != null && typeof files !== 'boolean' && (typeof files !== 'object' || Array.isArray(files)))
    throw new Error(`${file}: root.files must be true, false or { "include": [...], "exclude": [...] }`)
  const root: RootConfig = {
    include: list(raw.root?.include, 'include'),
    exclude: list(raw.root?.exclude, 'exclude'),
    ...(files != null && {
      files:
        typeof files === 'boolean'
          ? files
          : {
              ...(files.include != null && { include: list(files.include, 'files.include') }),
              ...(files.exclude != null && { exclude: list(files.exclude, 'files.exclude') }),
            },
    }),
  }
  const remotes = checkRemotes(raw.remotes, file, port ?? DEFAULT_PORT)
  if (raw.host != null && (typeof raw.host !== 'string' || !raw.host))
    throw new Error(`${file}: host must be an address to listen on, such as 0.0.0.0`)
  let origins: string[] | undefined
  if (raw.origins != null) {
    const bad = () => new Error(`${file}: origins must be a list of origins, such as ["https://workpad.local"]`)
    if (!Array.isArray(raw.origins)) throw bad()
    origins = []
    for (const o of raw.origins as unknown[]) {
      const origin = asOrigin(o)
      if (!origin) throw bad()
      origins.push(origin)
    }
  }
  const url = raw.url == null ? undefined : asOrigin(raw.url)
  if (url === null)
    throw new Error(`${file}: url must be an http or https address without a path, such as https://workpad.local`)
  return {
    ...(port !== undefined && { port }),
    ...(raw.host != null && { host: raw.host as string }),
    ...(origins && { origins }),
    ...(url && { url }),
    root,
    ...(remotes && { remotes }),
  }
}

/**
 * The address a server listens on, the root's server and a project's own: `$WORKPAD_HOST`, else the
 * machine config's `host`, else 127.0.0.1, this machine alone. A server in a container listens on
 * 0.0.0.0, for the container's own network to reach it.
 */
export const listenHost = (config: MachineConfig | null, env: NodeJS.ProcessEnv = process.env): string =>
  env.WORKPAD_HOST || config?.host || '127.0.0.1'

/**
 * Where a server is reached, when not at http://localhost:<port>: `$WORKPAD_URL`, else the
 * machine config's `url` (pass the config for the root's server alone: a project's own server has a
 * port of its own, so one URL for all of them can't be). A server in a container, with no port on
 * this machine, is at an address of its own (`https://workpad.local`). The server records it,
 * and the command line reaches it there. Null: at localhost, the default.
 */
export function serverUrl(config: MachineConfig | null, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.WORKPAD_URL) {
    const url = asOrigin(env.WORKPAD_URL)
    if (!url)
      throw new Error(
        `$WORKPAD_URL must be an http or https address without a path, such as https://workpad.local`,
      )
    return url
  }
  return config?.url ?? null
}

/** `~` and `~/…` as the home folder; the rest resolved, with / separators. */
export const expandHome = (p: string, home = os.homedir()): string =>
  path
    .resolve(p.replace(/^~(?=$|[\\/])/, home))
    .split(path.sep)
    .join('/')

const isGlobPart = (part: string) => /[*?[\]{}!]/.test(part)

const hasWorkpad = (dir: string) => {
  try {
    return fs.statSync(path.join(dir, '.workpad')).isDirectory()
  } catch {
    return false
  }
}

/** Is this folder one an exclude glob leaves out (the folder itself, or one it is inside)? */
const excluded = (dir: string, excludes: string[]) =>
  excludes.some(g => {
    for (let d = dir; ; d = path.posix.dirname(d)) {
      if (path.posix.matchesGlob(d, g)) return true
      if (path.posix.dirname(d) === d) return false
    }
  })

/**
 * Every project of the machine config's root, in config order: the folders an include matches, no
 * exclude matches, with a `.workpad/` folder. A folder two includes match is one project, the first
 * include's. Each is at /<folder's name>; a name taken (by a project before it, a remote or a name
 * the server keeps) gets `-2`, `-3`. `home`: what `~` means (for tests).
 */
export function discover(config: MachineConfig, { home = os.homedir() }: { home?: string } = {}): RootProject[] {
  const out: RootProject[] = []
  const seen = new Set<string>()
  const taken = new Set<string>([...RESERVED, ...remotesOf(config).map(([name]) => name)])
  const { include, exclude = [], files } = config.root
  const excludes = exclude.map(g => expandHome(g, home))
  for (const glob of include.map(g => expandHome(g, home))) {
    const dirs = glob.split('/').some(isGlobPart)
      ? fs
          .globSync(glob)
          .map(d => path.resolve(d))
          .toSorted()
      : [glob]
    for (const dir of dirs) {
      const posix = dir.split(path.sep).join('/')
      if (seen.has(dir) || excluded(posix, excludes) || !hasWorkpad(dir)) continue
      seen.add(dir)
      const wanted = path.basename(dir)
      let name = wanted
      for (let n = 2; taken.has(name); n++) name = `${wanted}-${n}`
      taken.add(name)
      out.push({ entry: ROOT, group: '', name, dir, base: `/${name}`, ...(files !== undefined && { files }) })
    }
  }
  return out
}

/** Does the root of the machine config include this folder, no exclude leaving it out? Cheap: no globbing of the disk. */
export function matchesRoot(config: MachineConfig, dir: string, { home = os.homedir() } = {}): typeof ROOT | null {
  const posix = path.resolve(dir).split(path.sep).join('/')
  const { include, exclude = [] } = config.root
  const excludes = exclude.map(g => expandHome(g, home))
  return include.some(g => path.posix.matchesGlob(posix, expandHome(g, home))) && !excluded(posix, excludes) ? ROOT : null
}

const isDir = (dir: string) => {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/**
 * The folders whose listing can add or remove a project of the machine config's root, each with
 * the names in it that matter (globs, as the include has them there). For `~/rg/<x>/worktrees/<y>`,
 * <x> and <y> each a `*`: the home folder (`rg`), `~/rg` (`*`), each `~/rg/<x>` (`worktrees`), each
 * `~/rg/<x>/worktrees` (`*`);
 * and each folder the include matches (`.workpad`: a folder becomes a project, or stops being one).
 * The first folder an include names that is not there is followed through the nearest one above it
 * that is. Folders below a `**` are not followed: any folder could match it (followRoot' slow look
 * finds those). Excluded folders are left out. `home`: what `~` means (for tests).
 */
export function rootWatches(config: MachineConfig, { home = os.homedir() }: { home?: string } = {}) {
  const out = new Map<string, Set<string>>()
  const add = (dir: string, name: string) => {
    if (!out.has(dir)) out.set(dir, new Set())
    out.get(dir)!.add(name)
  }
  // a local remote's folders are followed as an include's are: a server starting there is a change to look at
  const followed = [
    config.root,
    ...localGlobs(config).map((g): RootConfig => ({ include: [g] })),
  ]
  for (const { include, exclude = [] } of followed) {
    const excludes = exclude.map(g => expandHome(g, home))
    for (const glob of include.map(g => expandHome(g, home))) {
      const parts = glob.split('/')
      const first = parts.findIndex(isGlobPart)
      // the include's plain start: watched from the folder above it, or the nearest one there
      const literal = (first < 0 ? parts : parts.slice(0, first)).join('/') || '/'
      let at = literal
      while (!isDir(path.posix.dirname(at)) && path.posix.dirname(at) !== at) at = path.posix.dirname(at)
      if (at !== '/') add(path.posix.dirname(at), path.posix.basename(at))
      if (!isDir(literal)) continue
      // the folders at each level the wildcards walk through, down to the ones the include matches
      let level = [literal]
      for (let i = first < 0 ? parts.length : first; i < parts.length && level.length; i++) {
        const part = parts[i]!
        const next: string[] = []
        for (const dir of level) {
          if (excluded(dir, excludes)) continue
          add(dir, part)
          if (part === '**') continue
          if (!isGlobPart(part)) {
            if (isDir(path.posix.join(dir, part))) next.push(path.posix.join(dir, part))
            continue
          }
          let names: fs.Dirent[]
          try {
            names = fs.readdirSync(dir, { withFileTypes: true })
          } catch {
            continue
          }
          for (const ent of names) {
            const child = path.posix.join(dir, ent.name)
            if (path.posix.matchesGlob(ent.name, part) && (ent.isDirectory() || (ent.isSymbolicLink() && isDir(child))))
              next.push(child)
          }
        }
        level = next
      }
      for (const dir of level) if (!excluded(dir, excludes)) add(dir, '.workpad')
    }
  }
  return out
}

/**
 * Follow the root's projects: `onChange` gets the projects each time the set changes. It looks
 * again when a folder whose listing can add or remove one changes (rootWatches: a watch per folder,
 * not recursive), or one of `files` (the machine config), a moment after, once for several; and at
 * once when told (`rescan`). And every `interval` ms anyway, for a file system whose watches hear
 * nothing (some containers' mounts) and for what the watches don't follow (below a `**`).
 */
export function followRoot(
  read: () => MachineConfig | null,
  onChange: (projects: RootProject[]) => void,
  { interval = 30_000, home, files = [] }: { interval?: number; home?: string; files?: string[] } = {},
) {
  let last = ''
  let current: RootProject[] = []
  let stopped = false
  // a watcher per folder followed, and the names in it that matter (see rootWatches)
  const watchers = new Map<string, { watcher: fs.FSWatcher; names: Set<string> }>()
  let soon: ReturnType<typeof setTimeout> | undefined
  const later = () => {
    if (soon || stopped) return
    soon = setTimeout(() => {
      soon = undefined
      rescan()
    }, 100)
    soon.unref()
  }
  // a watch added can drop what the others hadn't told yet (on macOS a process's watches share one
  // stream of the system's file events, started afresh: see catchUps in server.ts), and hears nothing
  // of what changed just before it began: looked at again a moment after, twice
  let catchUps: ReturnType<typeof setTimeout>[] = []
  const catchUp = () => {
    for (const t of catchUps) clearTimeout(t)
    catchUps = [150, 600].map(ms => {
      const t = setTimeout(rescan, ms)
      t.unref()
      return t
    })
  }
  const unwatch = (dir: string) => {
    watchers.get(dir)?.watcher.close()
    watchers.delete(dir)
  }
  /** Watch these folders (and only these), each for changes to the names given. */
  const follow = (wanted: Map<string, Set<string>>) => {
    let added = false
    for (const dir of [...watchers.keys()]) if (!wanted.has(dir)) unwatch(dir)
    for (const [dir, names] of wanted) {
      const had = watchers.get(dir)
      if (had) {
        had.names = names
        continue
      }
      try {
        const entry = { names, watcher: null as unknown as fs.FSWatcher }
        entry.watcher = fs.watch(dir, { persistent: false }, (_evt, name) => {
          const n = name?.toString()
          if (!n || [...entry.names].some(g => g === '**' || g === n || path.posix.matchesGlob(n, g))) later()
        })
        // a folder that goes: looked at again, which drops its watch
        entry.watcher.on('error', () => {
          unwatch(dir)
          later()
        })
        watchers.set(dir, entry)
        added = true
      } catch {
        /* gone meanwhile: the next look drops it */
      }
    }
    if (added) catchUp()
  }
  const watchFiles = () => {
    const wanted = new Map<string, Set<string>>()
    for (const file of files) {
      const dir = path.dirname(path.resolve(file))
      if (!wanted.has(dir)) wanted.set(dir, new Set())
      wanted.get(dir)!.add(path.basename(file))
    }
    return wanted
  }
  const rescan = () => {
    if (stopped) return current
    let projects: RootProject[] = []
    let config: MachineConfig | null
    try {
      config = read()
      projects = config ? discover(config, { home }) : []
    } catch (err) {
      console.error(`workpad: root: ${(err as Error).message}`)
      return current
    }
    const wanted = config ? rootWatches(config, { home }) : new Map<string, Set<string>>()
    for (const [dir, names] of watchFiles()) wanted.set(dir, new Set([...(wanted.get(dir) ?? []), ...names]))
    follow(wanted)
    const key = JSON.stringify(projects)
    if (key !== last) {
      last = key
      current = projects
      onChange(projects)
    }
    return current
  }
  rescan()
  const timer = setInterval(rescan, interval)
  timer.unref()
  return {
    rescan,
    projects: () => current,
    stop: () => {
      stopped = true
      clearInterval(timer)
      clearTimeout(soon)
      for (const t of catchUps) clearTimeout(t)
      for (const dir of [...watchers.keys()]) unwatch(dir)
    },
  }
}

/**
 * The folders the root's projects can be in: each include up to its first wildcard (all of it
 * when it has none), without those inside another. What the root's server must be able to write,
 * whatever folders appear below them later.
 */
export function rootFolders(config: MachineConfig, { home = os.homedir() }: { home?: string } = {}): string[] {
  const roots = config.root.include.map(g => {
    const parts = expandHome(g, home).split('/')
    const wild = parts.findIndex(isGlobPart)
    return wild < 0 ? parts.join('/') : parts.slice(0, wild).join('/') || '/'
  })
  const unique = [...new Set(roots)].toSorted()
  return unique.filter(r => !unique.some(o => o !== r && (r.startsWith(o + '/') || o === '/')))
}

/**
 * What the root's server needs of the disk, for whatever boxes it in (a sandbox wrapper, see
 * `workpad paths`): `write`, the root's folders and its own state folder; `read`, the machine
 * config and workpad itself, and with an ssh remote `~/.ssh`, where the ssh it runs for the tunnel
 * finds its config, its keys and the hosts it knows.
 */
export function serverPaths(
  config: MachineConfig,
  { home = os.homedir(), packageDir, env = process.env }: { home?: string; packageDir: string; env?: NodeJS.ProcessEnv },
): { write: string[]; read: string[] } {
  const ssh = remotesOf(config).some(([, r]) => isSshRemote(r)) ? [path.join(home, '.ssh')] : []
  // a local remote's folders: their `.workpad/server.json` is read to find its server
  const local = [...new Set(localGlobs(config).map(g => literalStart(g, home)))].toSorted()
  return { write: [...rootFolders(config, { home }), stateDir(env)], read: [machineDir(env), packageDir, ...ssh, ...local] }
}
