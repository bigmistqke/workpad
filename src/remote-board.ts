/**
 * Shows another server's board on the shared server's overview: an ssh remote's through its tunnel, a local one's at its own port.
 *
 * Another machine's board on the shared server's overview: an ssh remote (see entries.ts) kept
 * reachable by its tunnel (tunnel.ts), and its projects as that board's own server lists them, its
 * `/api/wp/index` asked through the tunnel, again whenever its `/api/wp/stream` says something
 * happened, and every 30 s for what no event tells (a page written, a project come). Its projects
 * are a group of their own, `/<entry>/…` as the overview narrows to them; their links go to the
 * tunnel's port, where the browser opens that board's pages straight from its server.
 *
 * An ssh remote's projects' tokens are read over ssh when its tunnel opens (and for a project that
 * comes later), kept in memory only, for the relay (remote-relay.ts): a session's channel follows a
 * page there, and an agent replies on it, through this server.
 *
 * A local remote is the same without the tunnel: each folder its glob matches with a running
 * server (`.workpad/server.json`, answering `/api/wp/health`) is read the same way, its projects
 * named after the folder under the remote's name (`dev: <folder>`), their links at that server's
 * own port. A server not running is not listed, and is when it starts.
 */
import { openTunnel, readTokens } from './tunnel.ts'
import fs from 'node:fs'
import path from 'node:path'
import { expandHome, sshRemote, type LocalRemote, type SshRemote } from './entries.ts'
import { recordedOrigin } from './running.ts'
import type { IndexProject, RemoteState } from './define.ts'
import { tooOld } from './remote-relay.ts'

export interface RemoteBoard {
  /** how it stands: an ssh remote's tunnel, a local one's whether any server runs */
  state(): RemoteState
  /** its projects as the overview lists them: the last index it gave, marked unreachable while it is */
  projects(): IndexProject[]
  /** look again for what the config's glob or the disk may have changed (a local remote's servers) */
  rescan?(): void
  /** what the relay reaches its projects with: an ssh remote's alone (remote-relay.ts) */
  relay?: RelaySource
  close(): void
}

/** What the relay reaches an ssh remote's projects with (remote-relay.ts). */
export interface RelaySource {
  /** where its server answers, through the tunnel: `http://127.0.0.1:<localPort>` */
  at: string
  /** the machine, as ssh takes it */
  host: string
  /** the environment its ssh runs in */
  env?: NodeJS.ProcessEnv
  /** is the tunnel open */
  up(): boolean
  /** its projects as its own server lists them: their base and folder as there */
  projects(): IndexProject[]
  /**
   * the token of its project in folder `dir` (as there), read over ssh since the tunnel was last
   * made: undefined when not read (yet), null when that project has none (an older workpad)
   */
  token(dir: string): string | null | undefined
  /** read the tokens not read yet, now; resolves when done */
  readTokens(): Promise<void>
  /** why the relay may not reach it: its workpad too old, or its version not read yet; null when it may */
  refused(): string | null
}

/**
 * A remote's project as this overview lists it: under the entry's name (`/mini/rg/develop`), known
 * as the entry's name and a colon before its own name, as ssh writes a host (`mini: develop`),
 * its folder as -C names it (`mini:/Users/…`), its links to the tunnel's port.
 */
export function asRemote(p: IndexProject, name: string, host: string, url: string): IndexProject {
  return {
    ...p,
    entry: name,
    label: `${name}: ${p.label}`,
    dir: `${host}:${p.dir}`,
    base: `/${name}${p.base}`,
    url: `${url}${p.base}/`,
    pages: p.pages.map(x => ({ ...x, url: url + x.url })),
    chats: p.chats.map(c => ({ ...c, url: url + c.url })),
  }
}

/** Reads one server's index and follows its stream, so `onChange` hears when either moves. */
function readServer(
  at: string,
  { up, onChange, onConnect }: { up: () => boolean; onChange: () => void; onConnect?: () => void },
) {
  let closed = false
  let index: IndexProject[] = []
  let indexKey = '[]'
  // why the index couldn't be read
  let failed: string | null = null
  let stream: AbortController | null = null
  let soon: ReturnType<typeof setTimeout> | undefined
  let reading = false
  let again = false

  /** Ask for its index now; one asked meanwhile is asked once more after. */
  async function read() {
    if (reading) return void (again = true)
    reading = true
    try {
      const res = await fetch(`${at}/api/wp/index`, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) throw new Error(`its server answered ${res.status} for /api/wp/index`)
      const got = (await res.json()) as IndexProject[]
      if (closed) return
      const key = JSON.stringify(got)
      const was = failed
      failed = null
      if (key !== indexKey || was) {
        indexKey = key
        index = got
        onChange()
      }
    } catch (err) {
      if (closed) return
      const was = failed
      failed = (err as Error).message
      if (failed !== was) onChange()
    } finally {
      reading = false
      if (again && !closed) {
        again = false
        void read()
      }
    }
  }
  const readSoon = () => {
    if (soon || closed) return
    soon = setTimeout(() => {
      soon = undefined
      void read()
    }, 150)
    soon.unref()
  }

  /** Follow its stream while it is up: each event, its index again. */
  async function follow() {
    stream?.abort()
    const mine = (stream = new AbortController())
    while (!closed && mine === stream && up()) {
      try {
        const res = await fetch(`${at}/api/wp/stream`, { signal: mine.signal })
        if (!res.ok || !res.body) throw new Error(String(res.status))
        // (again) connected: what happened while it wasn't is in the index; the server may be another now
        readSoon()
        onConnect?.()
        const decoder = new TextDecoder()
        for await (const chunk of res.body) if (/^event:/m.test(decoder.decode(chunk, { stream: true }))) readSoon()
      } catch {}
      if (mine.signal.aborted) return
      await new Promise(r => setTimeout(r, 1000).unref())
    }
  }
  const look = setInterval(() => {
    if (up()) void read()
  }, 30_000)
  look.unref()

  return {
    index: () => index,
    failed: () => failed,
    read,
    follow,
    stop() {
      stream?.abort()
      stream = null
    },
    close() {
      closed = true
      clearTimeout(soon)
      clearInterval(look)
      stream?.abort()
    },
  }
}

/** Follow the board an ssh remote names; `onChange` when its state or its projects change. */
export function followRemote(
  name: string,
  entry: SshRemote,
  { state: stateDir, env, onChange }: { state: string; env?: NodeJS.ProcessEnv; onChange: () => void },
): RemoteBoard {
  const { host } = sshRemote(entry)
  const url = `http://localhost:${entry.localPort}`
  const at = `http://127.0.0.1:${entry.localPort}`
  // Its projects' tokens, by their folder there, read over ssh when the tunnel opens and for each
  // project that appears later: in memory only, never written or logged, and read again when the
  // tunnel is made again (a token may have changed meanwhile)
  let tokens = new Map<string, string | null>()
  let reading: Promise<void> | null = null
  let readAgain = false
  const up = () => tunnel.state().state === 'up'
  // its workpad's version, from /api/wp/health, read each time its stream connects (a server
  // restarted there may be another version): undefined until read
  let version: unknown = undefined
  async function readVersion() {
    try {
      const res = await fetch(`${at}/api/wp/health`, { signal: AbortSignal.timeout(5000) })
      const was = refused()
      version = ((await res.json()) as { version?: unknown }).version ?? null
      if (refused() !== was) onChange()
    } catch {}
  }
  const refused = () => (version === undefined ? null : tooOld(name, version))
  function readMissing(): Promise<void> {
    if (reading) {
      readAgain = true
      return reading
    }
    const mine = tokens
    reading = (async () => {
      do {
        readAgain = false
        const dirs = [...new Set(reader.index().map(p => p.dir))].filter(d => !mine.has(d))
        if (!dirs.length || !up()) break
        try {
          for (const [dir, token] of await readTokens(host, dirs, env)) if (mine === tokens) mine.set(dir, token)
        } catch (err) {
          // which machine, never what was read
          console.error(`workpad: ${name}: the projects' tokens could not be read over ssh: ${(err as Error).message}`)
          break
        }
      } while (readAgain && mine === tokens)
    })().finally(() => (reading = null))
    return reading
  }
  const reader = readServer(at, {
    up,
    onConnect: () => void readVersion(),
    onChange: () => {
      // a project come: its token too
      void readMissing()
      onChange()
    },
  })
  const tunnel = openTunnel(name, entry, {
    state: stateDir,
    env,
    onState: s => {
      if (s.state === 'up') {
        // made again: what was read before is read again
        tokens = new Map()
        void reader.read().then(readMissing)
        void reader.follow()
      } else reader.stop()
      onChange()
    },
  })

  const state = (): RemoteState => {
    const s = tunnel.state()
    const failed = reader.failed()
    if (s.state === 'down') return { name, url, state: 'down', error: s.error }
    if (s.state === 'up' && failed) return { name, url, state: 'down', error: failed }
    const old = refused()
    if (s.state === 'up' && old) return { name, url, state: 'down', error: old }
    return { name, url, state: s.state }
  }

  return {
    state,
    projects() {
      const now = state()
      return reader.index().map(p => ({
        ...asRemote(p, name, host, url),
        ...(now.state === 'down' && { unreachable: now.error ?? 'unreachable' }),
      }))
    },
    relay: {
      at,
      host,
      env,
      up,
      projects: () => reader.index(),
      token: dir => tokens.get(dir),
      readTokens: readMissing,
      refused: () => (version === undefined ? `${name}'s workpad version is not read yet` : refused()),
    },
    close() {
      tokens = new Map()
      reader.close()
      tunnel.close()
    },
  }
}

/**
 * A local remote's project as this overview lists it: under the remote's name and its folder
 * (`/dev/cmux/…`), known as `dev: cmux`, its links at its own server's origin. `several`: the
 * server lists more than one project, so each keeps its own name after the folder's.
 */
export function asLocal(p: IndexProject, name: string, folder: string, origin: string, several: boolean): IndexProject {
  return {
    ...p,
    entry: name,
    label: `${name}: ${several ? `${folder} › ${p.label}` : folder}`,
    base: `/${name}/${folder}${p.base}`,
    url: `${origin}${p.base}/`,
    pages: p.pages.map(x => ({ ...x, url: origin + x.url })),
    chats: p.chats.map(c => ({ ...c, url: origin + c.url })),
  }
}

/** Does a server answer at this origin? */
async function answers(origin: string): Promise<boolean> {
  try {
    return (await fetch(`${origin}/api/wp/health`, { signal: AbortSignal.timeout(2000) })).ok
  } catch {
    return false
  }
}

/**
 * Follow the servers a local remote's glob finds: the folders it matches with a `.workpad/server.json`
 * whose server answers. `rescan` looks again; it also runs every 30 s and when a server.json
 * appears or changes in a matched folder.
 */
export function followLocal(
  name: string,
  remote: LocalRemote,
  { home, interval = 30_000, onChange }: { home?: string; interval?: number; onChange: () => void },
): RemoteBoard {
  interface Found {
    origin: string
    reader: ReturnType<typeof readServer>
  }
  // by folder
  const found = new Map<string, Found>()
  const watchers = new Map<string, fs.FSWatcher>()
  let closed = false
  let scanning = false
  let again = false

  const folders = (): string[] => {
    const glob = expandHome(remote.path, home)
    try {
      const dirs = /[*?[\]{}!]/.test(glob) ? fs.globSync(glob).map(d => path.resolve(d)) : [path.resolve(glob)]
      return dirs.toSorted().filter(d => fs.existsSync(path.join(d, '.workpad')))
    } catch {
      return []
    }
  }

  async function scan() {
    if (scanning) return void (again = true)
    scanning = true
    try {
      const dirs = folders()
      // a server.json changing in a matched folder is a reason to look again
      for (const dir of dirs)
        if (!watchers.has(dir))
          try {
            const w = fs.watch(path.join(dir, '.workpad'), (_e, f) => {
              if (!f || String(f) === 'server.json') setTimeout(() => void scan(), 100).unref()
            })
            w.on('error', () => {})
            watchers.set(dir, w)
          } catch {}
      for (const [dir, w] of watchers)
        if (!dirs.includes(dir)) {
          w.close()
          watchers.delete(dir)
        }
      let changed = false
      const alive = new Set<string>()
      await Promise.all(
        dirs.map(async dir => {
          const origin = recordedOrigin(path.join(dir, '.workpad', 'server.json'))
          if (!origin || !(await answers(origin))) return
          alive.add(dir)
          if (found.get(dir)?.origin === origin) return
          found.get(dir)?.reader.close()
          const reader = readServer(origin, {
            up: () => !closed && found.get(dir)?.reader === reader,
            // a server that can't be read now may be gone: looked for again
            onChange: () => {
              onChange()
              if (reader.failed()) setTimeout(() => void scan(), 500).unref()
            },
          })
          found.set(dir, { origin, reader })
          changed = true
          void reader.read()
          void reader.follow()
        }),
      )
      for (const [dir, f] of found)
        if (!alive.has(dir)) {
          f.reader.close()
          found.delete(dir)
          changed = true
        }
      if (changed && !closed) onChange()
    } finally {
      scanning = false
      if (again && !closed) {
        again = false
        void scan()
      }
    }
  }
  void scan()
  const timer = setInterval(() => void scan(), interval)
  timer.unref()

  return {
    state: () => ({
      name,
      url: '',
      local: true,
      ...(found.size > 0 ? { state: 'up' as const } : { state: 'down' as const, error: 'no server running' }),
    }),
    projects() {
      const taken = new Set<string>()
      return [...found].toSorted(([a], [b]) => (a < b ? -1 : 1)).flatMap(([dir, f]) => {
        // two folders with one name are told apart
        let folder = path.basename(dir)
        for (let n = 2; taken.has(folder); n++) folder = `${path.basename(dir)}-${n}`
        taken.add(folder)
        const index = f.reader.index()
        return index.map(p => asLocal(p, name, folder, f.origin, index.length > 1))
      })
    },
    rescan: () => void scan(),
    close() {
      closed = true
      clearInterval(timer)
      for (const w of watchers.values()) w.close()
      watchers.clear()
      for (const f of found.values()) f.reader.close()
      found.clear()
    },
  }
}
