/**
 * The command's side of listening (`workpad listen`): holding a listener at a server.
 *
 * A listen registers at its project's server first and only then reads the log, so from its first
 * answer on the server knows it listens. A listen without a page in a project of the machine's
 * entries covers the whole entry: the root's server names its projects (listeners.ts), at once and
 * on every change, and the listen hands out from each project's log.
 */
import http from 'node:http'
import https from 'node:https'
import type { Followed, Snapshot, Unfollowed } from './listeners.ts'
import type { WpEvent } from './define.ts'
import { lookup } from './lookup.ts'

/**
 * A held GET to the server, over http or https as its address says: a server reached at an https
 * URL (a container behind a proxy, see serverUrl) is held the same way, its certificate checked as
 * Node checks any (a private CA: NODE_EXTRA_CA_CERTS). The server's name as the process looked it
 * up (lookup.ts).
 */
const get = (
  url: string,
  onResponse: (res: http.IncomingMessage) => void,
  headers: Record<string, string> = {},
): http.ClientRequest => (url.startsWith('https:') ? https : http).get(url, { lookup, headers }, onResponse)

export interface ListenOptions {
  /** the server's base URL; null (or a throw) while none runs, tried again */
  at: () => Promise<string | null>
  /** what to ask /api/wp/listen for: pad, type, agent, or `server` */
  query: Record<string, string>
  /** a listen over a whole entry: the projects it covers, at once and on every change */
  onSnapshot?: (snapshot: Snapshot) => void
  /** a listen on the unfollowed pages (`unfollowed` in the query): which they are, at once and on every change */
  onPages?: (unfollowed: Unfollowed) => void
  /** let go of the server, and don't connect again */
  signal?: AbortSignal
}

/**
 * Hold a listener at a server for as long as the process runs, and again after the server restarts.
 * Resolves once the server holds it; with `orNone`, also after a first try that found no server
 * running (a listen reads the log all the same, and registers once one appears).
 */
export function listen(
  { at, query, onSnapshot, onPages, signal }: ListenOptions,
  { orNone = false } = {},
): Promise<void> {
  return new Promise(settled => {
    let current: http.ClientRequest | null = null
    signal?.addEventListener('abort', () => current?.destroy())
    const connect = async () => {
      if (signal?.aborted) return settled()
      let base: string | null = null
      try {
        base = await at()
      } catch {
        /* none runs */
      }
      if (signal?.aborted) return settled()
      if (!base) {
        if (orNone) settled()
        return setTimeout(connect, 2000).unref()
      }
      let again = false
      const retry = (ms: number) => {
        if (!again) {
          again = true
          setTimeout(connect, ms).unref()
        }
      }
      const req = (current = get(`${base}/api/wp/listen?${new URLSearchParams(query)}`, res => {
        res.setEncoding('utf8')
        settled()
        // held: the connection alone does not keep the command running. Not before: until the
        // server answers, nothing else may keep it alive, and it would exit mid-connect
        res.socket.unref()
        let buf = ''
        res.on('data', (chunk: string) => {
          buf += chunk
          // an event ends at a blank line: `event: projects` and its data
          let end
          while ((end = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, end)
            buf = buf.slice(end + 2)
            const event = /^event: (.*)$/m.exec(block)?.[1]
            const data = /^data: (.*)$/m.exec(block)?.[1]
            if (event === 'projects' && data && onSnapshot) onSnapshot(JSON.parse(data) as Snapshot)
            if (event === 'pads' && data && onPages) onPages(JSON.parse(data) as Unfollowed)
          }
        })
        res.on('close', () => retry(1000))
      }))
      req.on('error', () => retry(2000))
    }
    void connect()
  })
}

/**
 * A listen over the projects a server names: `start` is called once for each project as it appears,
 * to hand out from its log; a project no longer named is stopped (`signal`).
 * @returns what takes each snapshot the server sends
 */
export function everyProject(start: (project: Followed, signal: AbortSignal) => void): (snapshot: Snapshot) => void {
  const followed = new Map<string, AbortController>()
  return ({ projects }) => {
    for (const p of projects) {
      if (followed.has(p.dir)) continue
      const stop = new AbortController()
      followed.set(p.dir, stop)
      start(p, stop.signal)
    }
    for (const [dir, stop] of followed)
      if (!projects.some(p => p.dir === dir)) {
        stop.abort()
        followed.delete(dir)
      }
  }
}

/** A page of a project a listen on the unfollowed pages takes. */
export interface PageOf extends Followed {
  page: string
}

/**
 * A listen on the unfollowed pages: `start` is called once for each page as it joins, to hand out
 * from its project's log; a page that drops out (someone follows it now) is stopped (`signal`).
 * @returns what takes each list of pages the server sends
 */
export function everyPage(start: (page: PageOf, signal: AbortSignal) => void): (unfollowed: Unfollowed) => void {
  const taken = new Map<string, AbortController>()
  return ({ projects }) => {
    const now = new Set<string>()
    for (const p of projects)
      for (const page of p.pads) {
        const key = `${p.dir}\n${page}`
        now.add(key)
        if (taken.has(key)) continue
        const stop = new AbortController()
        taken.set(key, stop)
        start({ dir: p.dir, base: p.base, page }, stop.signal)
      }
    for (const [key, stop] of taken)
      if (!now.has(key)) {
        stop.abort()
        taken.delete(key)
      }
  }
}

/** What a channel's line does with what the server sends it (`CommandContext.channel`). */
export interface ChannelHandlers {
  /** `workpad agent ping` in the session: push the pong, with this code, into it */
  onPing(code: string): void
  /** the agent confirmed a pong: its messages reach it */
  onConfirmed(): void
}

/**
 * Hold an agent channel's line at the server (/api/wp/channel) for as long as the process runs, and
 * again after the server restarts, then saying it was confirmed: the server forgets that. `move`:
 * the session it serves changed (a resume); it was confirmed for the process, not the session, so
 * that stays. `close`: let go of the line for good (the channel moved to another board). `token`:
 * the project's, which the server asks of a channel's line (a confirmed one hears the reader's answers).
 */
export function holdChannel(
  at: () => Promise<string | null>,
  first: string,
  { onPing, onConfirmed }: ChannelHandlers,
  token: string,
): { move(session: string): void; close(): void } {
  const id = Math.random().toString(36).slice(2) + Date.now().toString(36)
  let session = first
  let confirmed = false
  let current: http.ClientRequest | null = null
  let closed = false
  const connect = async () => {
    if (closed) return
    let base: string | null = null
    try {
      base = await at()
    } catch {
      /* none runs */
    }
    if (closed) return
    if (!base) return void setTimeout(connect, 2000).unref()
    let again = false
    const retry = (ms: number) => {
      if (again) return
      again = true
      setTimeout(connect, ms).unref()
    }
    const query = new URLSearchParams({ id, session, ...(confirmed && { confirmed: '1' }) })
    const headers = { 'x-workpad-token': token }
    const req = (current = get(`${base}/api/wp/channel?${query}`, res => {
      res.setEncoding('utf8')
      res.socket.unref()
      let buf = ''
      res.on('data', (chunk: string) => {
        buf += chunk
        let end
        while ((end = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, end)
          buf = buf.slice(end + 2)
          const event = /^event: (.*)$/m.exec(block)?.[1]
          const data = /^data: (.*)$/m.exec(block)?.[1]
          if (event === 'ping' && data) onPing((JSON.parse(data) as { code: string }).code)
          if (event === 'confirmed' && !confirmed) {
            confirmed = true
            onConfirmed()
          }
        }
      })
      res.on('close', () => retry(1000))
    }, headers))
    req.on('error', () => retry(2000))
  }
  void connect()
  return {
    move(next) {
      if (next === session) return
      session = next
      // its close connects again, with the new session
      current?.destroy()
    },
    close() {
      closed = true
      current?.destroy()
    },
  }
}

/** What a channel's line to an ssh remote's pages does with what the root's server relays (holdRemote). */
export interface RemoteHandlers {
  /** an event on one of the pages, its page named as here (`mini:rg/develop/workpad-dev`) */
  onEvent(event: WpEvent): void
  /** a page that can't be found now (its remote not reached yet, no such page), why, and whether it may be soon */
  onProblem?(page: string, error: string, transient: boolean): void
}

/**
 * Hold a channel's line to an ssh remote's pages at the root's server (/api/wp/remote/channel,
 * src/remote-relay.ts) for `session`, for as long as the process runs, and again after the server
 * restarts, until close(). `at`: the root's server's origin; `token`: a project's of it.
 */
export function holdRemote(
  at: () => Promise<string | null>,
  token: string,
  session: string,
  pages: string[],
  { onEvent, onProblem }: RemoteHandlers,
): { close(): void } {
  let current: http.ClientRequest | null = null
  let closed = false
  const connect = async () => {
    if (closed) return
    let base: string | null = null
    try {
      base = await at()
    } catch {
      /* none runs */
    }
    if (closed) return
    if (!base) return void setTimeout(connect, 2000).unref()
    let again = false
    const retry = (ms: number) => {
      if (again || closed) return
      again = true
      setTimeout(connect, ms).unref()
    }
    const query = new URLSearchParams([['session', session], ...pages.map(p => ['pad', p])])
    const req = (current = get(
      `${base}/api/wp/remote/channel?${query}`,
      res => {
        res.setEncoding('utf8')
        res.socket.unref()
        if (res.statusCode !== 200) {
          let body = ''
          res.on('data', (c: string) => (body += c))
          res.on('end', () => {
            try {
              const { error, transient } = JSON.parse(body) as { error?: string; transient?: boolean }
              if (error) for (const p of pages) onProblem?.(p, error, !!transient)
            } catch {}
          })
          res.on('close', () => retry(5000))
          return
        }
        let buf = ''
        res.on('data', (chunk: string) => {
          buf += chunk
          let end
          while ((end = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, end)
            buf = buf.slice(end + 2)
            const event = /^event: (.*)$/m.exec(block)?.[1]
            const data = /^data: (.*)$/m.exec(block)?.[1]
            if (!data) continue
            if (event === 'event') onEvent(JSON.parse(data) as WpEvent)
            if (event === 'problem') {
              const { pad, error, transient } = JSON.parse(data) as { pad: string; error: string; transient?: boolean }
              onProblem?.(pad, error, !!transient)
            }
          }
        })
        res.on('close', () => retry(1000))
      },
      { 'x-workpad-token': token },
    ))
    req.on('error', () => retry(2000))
  }
  void connect()
  return {
    close() {
      closed = true
      current?.destroy()
    },
  }
}
