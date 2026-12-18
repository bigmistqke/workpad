/**
 * Finds the projects one shared server serves, from the machine config's include and exclude globs.
 *
 * The machine's entries: the projects one shared server serves, found from include and exclude globs
 * in the machine config (`config.json` in the machine folder, see machineDir).
 *
 *   { "port": 4777,
 *     "entries": { "rg": {
 *       "include": ["~/rg/develop", "~/rg/develop/.claude/worktrees/*", "~/rg/worksite/jobs/*"],
 *       "exclude": ["~/rg/worksite/archive/**"] } } }
 *
 * Every folder an include matches, that no exclude matches and that has a `.workpad/` folder, is
 * a project of that entry. It is served at /<entry>/<path>/: <path> is the include's last literal
 * folder and what its wildcards matched (`develop`, `worktrees/cmux`, `jobs/2026-11-19-x`), with
 * `-2`, `-3` on a collision. Discovery is a pure function of the config and the disk, so the server
 * runs it again to see projects come and go.
 *
 * An entry can be another machine's board instead, reached over ssh: `{ "ssh": "mini", "port": 4779 }`
 * (that machine's shared server) or `{ "ssh": "mini:~/rg/develop", "port": 4780 }` (one project's
 * own server there). The shared server keeps a tunnel to it open at localhost:<port> (tunnel.ts),
 * and its overview lists that board's projects; discovery here leaves such an entry out.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_PORT } from './config.ts'
import { parseRemote, type Remote } from './remote.ts'
import type { FilesConfig } from './files.ts'

/**
 * One entry of the machine config: where its projects come from, told apart by its key: `include`,
 * folders of this disk; `ssh`, another machine's board.
 */
export type EntryConfig = IncludeEntry | SshEntry

/** An entry of this disk's folders: which of them are its projects. */
export interface IncludeEntry {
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
 * An entry that is another machine's board, over ssh: `ssh` is the machine as `ssh` takes it (a
 * host of ~/.ssh/config, or user@host), its shared server; or `host:path` as -C takes it, the
 * server of that one project. `port` is where this machine reaches it, the tunnel's end at
 * localhost, and so the address its pages have in the browser.
 */
export interface SshEntry {
  ssh: string
  port: number
}

export const isSshEntry = (e: EntryConfig): e is SshEntry => 'ssh' in e

/** The entries of this disk's folders, in config order. */
const includeEntries = (config: MachineConfig): [string, IncludeEntry][] =>
  Object.entries(config.entries).filter((x): x is [string, IncludeEntry] => !isSshEntry(x[1]))

/** Where an ssh entry's board is: the machine, and the project's folder there (null: its shared server). */
export function sshRemote(entry: SshEntry): { host: string; path: string | null } {
  const remote: Remote | null = parseRemote(entry.ssh)
  return remote ?? { host: entry.ssh, path: null }
}

/** The machine config: the shared server's port and its entries. */
export interface MachineConfig {
  port?: number
  /** the address the servers listen on (see listenHost) */
  host?: string
  /** the origins besides localhost a page may be at, to open its live channel and use its token */
  origins?: string[]
  /** where the shared server is reached, when not at http://localhost:<port> (see serverUrl) */
  url?: string
  entries: Record<string, EntryConfig>
}

/** A project found for an entry: its folder, and the path it is served under (`/rg/develop`). */
export interface EntryProject {
  entry: string
  /** the include's last plain folder: what kind of checkout it is (`develop`, `worktrees`, `jobs`) */
  group: string
  /** what its wildcards matched (`cmux`); '' for an include without any */
  name: string
  dir: string
  /** the URL path it is served under, without a trailing slash: /<entry>/<path> */
  base: string
  /** its entry's `files`, when the entry sets it */
  files?: boolean | FilesConfig
}

/**
 * The machine folder: the machine config, `config.json`. `$WORKPAD_HOME`, else
 * `$XDG_CONFIG_HOME/workpad`, else `~/.config/workpad`. The shared server only reads it: what
 * runs in the server (any project's plugins) must not change which folders it serves, nor how it is
 * started (see Entries in DESIGN.md).
 */
export function machineDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WORKPAD_HOME) return path.resolve(env.WORKPAD_HOME)
  const xdg = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(xdg, 'workpad')
}

/**
 * The shared server's own folder, which it writes: its record (`server.json`), its log, the lock of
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

// a served path's first part is an entry's name: these are the server's own
const RESERVED = new Set(['api', '_', '-'])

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
    // command would start a server of the project's own beside the shared one that serves it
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
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536))
    throw new Error(`${file}: port must be a port number`)
  const entries: Record<string, EntryConfig> = {}
  // the ports the ssh entries' tunnels take, each the browser's address for one board
  const ports = new Map<number, string>()
  for (const [name, e] of Object.entries((raw.entries ?? {}) as Record<string, any>)) {
    if (!NAME.test(name) || RESERVED.has(name))
      throw new Error(`${file}: entry name ${JSON.stringify(name)}: letters, digits, . _ - only, and not api, _ or -`)
    // one kind per entry, told by its key; `url` is the kind to come (a server over HTTP)
    const kinds = ['include', 'ssh', 'url'].filter(k => e?.[k] != null)
    if (kinds.length > 1)
      throw new Error(`${file}: entries.${name} has ${kinds.join(' and ')}: an entry has one of include, ssh or url`)
    if (kinds[0] === 'url') throw new Error(`${file}: entries.${name}.url: an entry reached over HTTP isn't served yet`)
    if (kinds[0] === 'ssh') {
      const ssh = e.ssh
      const remote = typeof ssh === 'string' ? (parseRemote(ssh) ?? { host: ssh }) : null
      if (!remote || !/^[^\s-][^\s]*$/.test(remote.host))
        throw new Error(`${file}: entries.${name}.ssh must be a machine as ssh takes it, or host:path, such as "mini" or "mini:~/rg/develop"`)
      const extra = Object.keys(e).filter(k => k !== 'ssh' && k !== 'port')
      if (extra.length) throw new Error(`${file}: entries.${name}: an ssh entry has ssh and port only, not ${extra.join(', ')}`)
      const at = Number(e.port)
      if (e.port == null || !(Number.isInteger(at) && at > 0 && at < 65536))
        throw new Error(`${file}: entries.${name}.port must be a port number: where this machine reaches ${ssh}, at localhost`)
      if (at === (port ?? DEFAULT_PORT)) throw new Error(`${file}: entries.${name}.port ${at} is the shared server's own`)
      if (ports.has(at)) throw new Error(`${file}: entries.${name}.port ${at} is entries.${ports.get(at)}'s too`)
      ports.set(at, name)
      entries[name] = { ssh, port: at }
      continue
    }
    const list = (v: unknown, what: string): string[] => {
      if (v == null) return []
      if (!Array.isArray(v) || v.some(x => typeof x !== 'string'))
        throw new Error(`${file}: entries.${name}.${what} must be a list of globs`)
      return v
    }
    const files = e?.files
    if (files != null && typeof files !== 'boolean' && (typeof files !== 'object' || Array.isArray(files)))
      throw new Error(`${file}: entries.${name}.files must be true, false or { "include": [...], "exclude": [...] }`)
    entries[name] = {
      include: list(e?.include, 'include'),
      exclude: list(e?.exclude, 'exclude'),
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
  }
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
    entries,
  }
}

/**
 * The address a server listens on, the shared one and a project's own: `$WORKPAD_HOST`, else the
 * machine config's `host`, else 127.0.0.1, this machine alone. A server in a container listens on
 * 0.0.0.0, for the container's own network to reach it.
 */
export const listenHost = (config: MachineConfig | null, env: NodeJS.ProcessEnv = process.env): string =>
  env.WORKPAD_HOST || config?.host || '127.0.0.1'

/**
 * Where a server is reached, when not at http://localhost:<port>: `$WORKPAD_URL`, else the
 * machine config's `url` (pass the config for the shared server alone: a project's own server has a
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

/**
 * Where a folder an include matched goes in its entry: its group, the include's last plain folder
 * before the first wildcard (`worktrees`), and its name, what the wildcards matched (`cmux`). An
 * include without wildcards is a group of one, named by the folder (`develop`).
 */
function placeOf(include: string, dir: string): { group: string; name: string } {
  const parts = include.split('/')
  const wild = parts.findIndex(isGlobPart)
  if (wild < 0) return { group: path.basename(dir), name: '' }
  const literal = parts.slice(0, wild).join('/')
  return { group: parts[wild - 1] ?? '', name: path.relative(literal, dir).split(path.sep).join('/') }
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
 * Every project of the machine config's entries, in config order: the folders an include matches,
 * no exclude matches, with a `.workpad/` folder. A folder two includes match is one project, the
 * first include's. `home`: what `~` means (for tests).
 */
export function discover(config: MachineConfig, { home = os.homedir() }: { home?: string } = {}): EntryProject[] {
  const out: EntryProject[] = []
  const seen = new Set<string>()
  const taken = new Set<string>()
  for (const [entry, { include, exclude = [], files }] of includeEntries(config)) {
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
        const place = placeOf(glob, posix)
        const wanted = `/${entry}/${[place.group, place.name].filter(Boolean).join('/')}`
        let base = wanted
        let n = 1
        while (taken.has(base)) base = `${wanted}-${++n}`
        taken.add(base)
        // a second one wanting the same path is named apart the same way
        const name = n > 1 ? (place.name ? `${place.name}-${n}` : '') : place.name
        out.push({
          entry,
          group: n > 1 && !place.name ? `${place.group}-${n}` : place.group,
          name,
          dir,
          base,
          ...(files !== undefined && { files }),
        })
      }
    }
  }
  return out
}

/** Does any include of the machine config match this folder, no exclude leaving it out? Cheap: no globbing of the disk. */
export function matchesEntries(config: MachineConfig, dir: string, { home = os.homedir() } = {}): string | null {
  const posix = path.resolve(dir).split(path.sep).join('/')
  for (const [entry, { include, exclude = [] }] of includeEntries(config)) {
    const excludes = exclude.map(g => expandHome(g, home))
    if (include.some(g => path.posix.matchesGlob(posix, expandHome(g, home))) && !excluded(posix, excludes))
      return entry
  }
  return null
}

const isDir = (dir: string) => {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/**
 * The folders whose listing can add or remove a project of the machine config's entries, each with
 * the names in it that matter (globs, as the include has them there). For `~/rg/<x>/worktrees/<y>`,
 * <x> and <y> each a `*`: the home folder (`rg`), `~/rg` (`*`), each `~/rg/<x>` (`worktrees`), each
 * `~/rg/<x>/worktrees` (`*`);
 * and each folder the include matches (`.workpad`: a folder becomes a project, or stops being one).
 * The first folder an include names that is not there is followed through the nearest one above it
 * that is. Folders below a `**` are not followed: any folder could match it (followEntries' slow look
 * finds those). Excluded folders are left out. `home`: what `~` means (for tests).
 */
export function entryWatches(config: MachineConfig, { home = os.homedir() }: { home?: string } = {}) {
  const out = new Map<string, Set<string>>()
  const add = (dir: string, name: string) => {
    if (!out.has(dir)) out.set(dir, new Set())
    out.get(dir)!.add(name)
  }
  for (const [, { include, exclude = [] }] of includeEntries(config)) {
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
 * Follow the entries' projects: `onChange` gets the projects each time the set changes. It looks
 * again when a folder whose listing can add or remove one changes (entryWatches: a watch per folder,
 * not recursive), or one of `files` (the machine config), a moment after, once for several; and at
 * once when told (`rescan`). And every `interval` ms anyway, for a file system whose watches hear
 * nothing (some containers' mounts) and for what the watches don't follow (below a `**`).
 */
export function followEntries(
  read: () => MachineConfig | null,
  onChange: (projects: EntryProject[]) => void,
  { interval = 30_000, home, files = [] }: { interval?: number; home?: string; files?: string[] } = {},
) {
  let last = ''
  let current: EntryProject[] = []
  let stopped = false
  // a watcher per folder followed, and the names in it that matter (see entryWatches)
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
    let projects: EntryProject[] = []
    let config: MachineConfig | null
    try {
      config = read()
      projects = config ? discover(config, { home }) : []
    } catch (err) {
      console.error(`workpad: entries: ${(err as Error).message}`)
      return current
    }
    const wanted = config ? entryWatches(config, { home }) : new Map<string, Set<string>>()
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
 * The folders the entries' projects can be in: each include up to its first wildcard (all of it
 * when it has none), without those inside another. What the shared server must be able to write,
 * whatever folders appear below them later.
 */
export function entryFolders(config: MachineConfig, { home = os.homedir() }: { home?: string } = {}): string[] {
  const roots = includeEntries(config).flatMap(([, e]) =>
    e.include.map(g => {
      const parts = expandHome(g, home).split('/')
      const wild = parts.findIndex(isGlobPart)
      return wild < 0 ? parts.join('/') : parts.slice(0, wild).join('/') || '/'
    }),
  )
  const unique = [...new Set(roots)].toSorted()
  return unique.filter(r => !unique.some(o => o !== r && (r.startsWith(o + '/') || o === '/')))
}

/**
 * What the shared server needs of the disk, for whatever boxes it in (a sandbox wrapper, see
 * `workpad paths`): `write`, the entries' folders and its own state folder; `read`, the machine
 * config and workpad itself, and with an ssh entry `~/.ssh`, where the ssh it runs for the tunnel
 * finds its config, its keys and the hosts it knows.
 */
export function serverPaths(
  config: MachineConfig,
  { home = os.homedir(), packageDir, env = process.env }: { home?: string; packageDir: string; env?: NodeJS.ProcessEnv },
): { write: string[]; read: string[] } {
  const ssh = Object.values(config.entries).some(isSshEntry) ? [path.join(home, '.ssh')] : []
  return { write: [...entryFolders(config, { home }), stateDir(env)], read: [machineDir(env), packageDir, ...ssh] }
}
