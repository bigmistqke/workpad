/**
 * Keeps who listens, as a server holds it: each listen's connection is a listener.
 *
 * Who listens, as a server holds it. Anyone listening for answers (`workpad listen`, a plugin's
 * channel) holds a connection to /api/wp/listen for as long as it runs: that connection is the
 * listener, gone when it is. Any number listen on a page, and each hears every answer there: who
 * they are (`agent`) is for the page and `status` to show. A project's server keeps its listeners in a
 * registry; the shared server adds a `listen` without a page in one of an entry's projects to the
 * registry of each project of the entry.
 */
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
  /** a page moved (`workpad mv`): who listened on it listens on its new id */
  move(from: string, to: string): void
}

export function createRegistry(): Registry {
  const listeners = new Set<Listener>()
  const watchers = new Set<() => void>()
  const changed = () => {
    for (const fn of watchers) fn()
  }
  return {
    list: (page = null) =>
      [...listeners]
        .filter(l => page == null || covers(l, page))
        .map(({ page, type, agent, unfollowed }) => ({ page, type, agent, ...(unfollowed && { unfollowed }) })),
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
    move(from, to) {
      let moved = false
      for (const l of listeners)
        if (l.page === from) {
          l.page = to
          moved = true
        }
      if (moved) changed()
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

/** The listener a /api/wp/listen request asks for. */
export const listenerOf = (q: URLSearchParams): Listener => ({
  page: q.get('page') || '',
  type: q.get('type') || null,
  agent: q.get('agent') || null,
  ...(q.has('unfollowed') && { unfollowed: true as const }),
})

/**
 * Does `l` follow `page`: is someone there to take whatever comes on it? A listener covering the
 * page, for every type: a running listen on it (or above it, or on every page), and a confirmed
 * channel, which holds one on each page of its session's. A listen for one form only (`--type`)
 * leaves the rest to no one, and a listen on the unfollowed pages follows nothing itself. A
 * subscriber listening nowhere (gone, between turns, or a channel never confirmed) is no listener.
 */
export const follows = (l: Listener, page: string): boolean => !l.unfollowed && !l.type && covers(l, page)

/**
 * What a listen on the unfollowed pages (`workpad listen --unfollowed`) is told (`event: pages`), at
 * once and whenever it changes: per project, the pages no one follows now; a project with none is
 * left out.
 */
export interface Unfollowed {
  projects: (Followed & { pages: string[] })[]
}

/** What a held stream's `open` gets: write an event (`event`, its data as JSON, and its `id` if any). */
export type SendEvent = (event: string, data: unknown, id?: string) => void

/**
 * A held connection as a route's Response: an event stream, opened with a comment and pinged every
 * 25 s so nothing between closes it as idle. `open` starts what it streams and gives what stops it;
 * that runs once, when the client goes or `hold`'s end is called (the server stopping: `hold` keeps
 * it, and gives what forgets it).
 */
export function heldStream(
  comment: string,
  open: (send: SendEvent) => () => void,
  hold: (end: () => void) => () => void = () => () => {},
): Response {
  const encoder = new TextEncoder()
  let finish = () => {}
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let ended = false
      const write = (text: string) => {
        if (ended) return
        try {
          controller.enqueue(encoder.encode(text))
        } catch {
          /* closed */
        }
      }
      write(`: ${comment}\n\n`)
      const ping = setInterval(() => write(': ping\n\n'), 25000)
      let stop = () => {}
      let release = () => {}
      finish = () => {
        if (ended) return
        ended = true
        clearInterval(ping)
        stop()
        release()
      }
      release = hold(() => {
        finish()
        try {
          controller.close()
        } catch {
          /* closed */
        }
      })
      stop = open((event, data, id) => write(`event: ${event}\n${id ? `id: ${id}\n` : ''}data: ${JSON.stringify(data)}\n\n`))
    },
    cancel() {
      finish()
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
}

/**
 * Hold a listen of the shared server's (/api/wp/listen?entry, ?unfollowed) open as an event
 * stream (with a ping, so nothing between closes it as idle). `send` writes an event on it; `onEnd`
 * runs once, when the agent goes or `end` is called.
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
