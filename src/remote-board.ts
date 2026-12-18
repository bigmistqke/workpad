/**
 * Shows another machine's board on the shared server's overview, reached through its tunnel.
 *
 * Another machine's board on the shared server's overview: an ssh entry (see entries.ts) kept
 * reachable by its tunnel (tunnel.ts), and its projects as that board's own server lists them, its
 * `/api/wp/index` asked through the tunnel, again whenever its `/api/wp/stream` says something
 * happened, and every 30 s for what no event tells (a page written, a project come). Its projects
 * are a group of their own, `/<entry>/…` as the overview narrows to them; their links go to the
 * tunnel's port, where the browser opens that board's pages straight from its server.
 */
import { openTunnel } from './tunnel.ts'
import { sshRemote, type SshEntry } from './entries.ts'
import type { IndexProject, RemoteState } from './define.ts'

export interface RemoteBoard {
  state(): RemoteState
  /** its projects as the overview lists them: the last index it gave, marked unreachable while it is */
  projects(): IndexProject[]
  close(): void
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

/** Follow the board an ssh entry names; `onChange` when its state or its projects change. */
export function followRemote(
  name: string,
  entry: SshEntry,
  { state: stateDir, env, onChange }: { state: string; env?: NodeJS.ProcessEnv; onChange: () => void },
): RemoteBoard {
  const { host } = sshRemote(entry)
  const url = `http://localhost:${entry.port}`
  const at = `http://127.0.0.1:${entry.port}`
  let closed = false
  let index: IndexProject[] = []
  let indexKey = '[]'
  // why the index couldn't be read, while the tunnel is up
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

  /** Follow its stream while the tunnel is up: each event, its index again. */
  async function follow() {
    stream?.abort()
    const mine = (stream = new AbortController())
    while (!closed && mine === stream && tunnel.state().state === 'up') {
      try {
        const res = await fetch(`${at}/api/wp/stream`, { signal: mine.signal })
        if (!res.ok || !res.body) throw new Error(String(res.status))
        // (again) connected: what happened while it wasn't is in the index
        readSoon()
        const decoder = new TextDecoder()
        for await (const chunk of res.body) if (/^event:/m.test(decoder.decode(chunk, { stream: true }))) readSoon()
      } catch {}
      if (mine.signal.aborted) return
      await new Promise(r => setTimeout(r, 1000).unref())
    }
  }

  const tunnel = openTunnel(name, entry, {
    state: stateDir,
    env,
    onState: s => {
      if (s.state === 'up') {
        void read()
        void follow()
      } else {
        stream?.abort()
        stream = null
      }
      onChange()
    },
  })
  const look = setInterval(() => {
    if (tunnel.state().state === 'up') void read()
  }, 30_000)
  look.unref()

  const state = (): RemoteState => {
    const s = tunnel.state()
    if (s.state === 'down') return { name, url, state: 'down', error: s.error }
    if (s.state === 'up' && failed) return { name, url, state: 'down', error: failed }
    return { name, url, state: s.state }
  }

  return {
    state,
    projects() {
      const now = state()
      return index.map(p => ({
        ...asRemote(p, name, host, url),
        ...(now.state === 'down' && { unreachable: now.error ?? 'unreachable' }),
      }))
    },
    close() {
      closed = true
      clearTimeout(soon)
      clearInterval(look)
      stream?.abort()
      tunnel.close()
    },
  }
}
