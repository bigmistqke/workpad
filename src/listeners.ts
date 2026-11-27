// Who listens, as a server holds it. Anyone listening for answers (`whiteboard listen`, a plugin's
// channel) holds a connection to /api/listen for as long as it runs: that connection is the
// listener, gone when it is. Any number listen on a page, and each hears every answer there: who
// they are (`agent`) is for the page and `status` to show. A project's server keeps its listeners in a
// registry; the shared server adds a `listen` without a page in one of an entry's projects to the
// registry of each project of the entry.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Listener } from './define.ts'
import { covers } from './status.ts'

/** The listeners of one project. */
export interface Registry {
  /** the listeners, those covering `page` when given; each a copy */
  list(page?: string | null): Listener[]
  /** hold `l` until the returned function is called */
  add(l: Listener): () => void
  /** call `fn` whenever a listener comes or goes; returns what stops it */
  onChange(fn: () => void): () => void
}

export function createRegistry(): Registry {
  const listeners = new Set<Listener>()
  const watchers = new Set<() => void>()
  const changed = () => {
    for (const fn of watchers) fn()
  }
  return {
    list: (page = null) =>
      [...listeners].filter(l => page == null || covers(l, page)).map(({ page, type, agent }) => ({ page, type, agent })),
    add(l) {
      listeners.add(l)
      changed()
      return () => {
        if (listeners.delete(l)) changed()
      }
    },
    onChange(fn) {
      watchers.add(fn)
      return () => watchers.delete(fn)
    },
  }
}

/** A project a `listen` over a whole entry covers (the shared server names them). */
export interface Followed {
  /** the project's folder */
  dir: string
  /** where the server serves it: `/rg/develop` under the shared one */
  base: string
}

/** What a `listen` over a whole entry is told (`event: projects`): every project it covers, now. */
export interface Snapshot {
  projects: Followed[]
}

/** The listener a /api/listen request asks for. */
export const listenerOf = (q: URLSearchParams): Listener => ({
  page: q.get('page') || '',
  type: q.get('type') || null,
  agent: q.get('agent') || null,
})

/**
 * Hold a /api/listen connection open as an event stream (with a ping, so nothing between closes it
 * as idle). `send` writes an event on it; `onEnd` runs once, when the agent goes or `end` is called.
 */
export function holdStream(req: IncomingMessage, res: ServerResponse, onEnd: () => void) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
  res.write(': listening\n\n')
  const ping = setInterval(() => res.write(': ping\n\n'), 25000)
  let ended = false
  const finish = () => {
    if (ended) return
    ended = true
    clearInterval(ping)
    onEnd()
  }
  req.on('close', finish)
  return {
    send(event: string, data: unknown) {
      if (!ended) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    },
    end() {
      finish()
      res.end()
    },
  }
}
