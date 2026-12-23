/**
 * Logs what a running server says about its own health, to find out when it stops answering.
 *
 * What a running server says about its own health, in its log (standard error: server.log for a
 * project's server, the login service's log for the root's server). A server that accepts connections
 * but stops answering left no trace before: these lines are what to look for when it happens.
 *
 * - the event loop blocked: nothing is answered while it is, so a stall over a second is logged
 *   with how long it lasted;
 * - a request that took long: its method and path, so what blocked can be found;
 * - the listening socket's errors, such as running out of file descriptors (EMFILE), which stop it
 *   accepting without the process ending.
 */
import type http from 'node:http'
import { performance } from 'node:perf_hooks'

/** How often the loop is checked, and from how late on a check counts as a stall. */
const TICK_MS = 500
const STALL_MS = 1000
/** A request answered slower than this is logged (streams, such as server-sent events, aren't). */
const SLOW_MS = 2000

export type Log = (message: string) => void
const stderr: Log = message => console.error(`${new Date().toISOString()} workpad: ${message}`)

/** Watch the event loop: a check that comes late by more than STALL_MS is logged. */
export function watchStalls(log: Log = stderr, { tick = TICK_MS, stall = STALL_MS } = {}): () => void {
  let last = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    const late = now - last - tick
    if (late > stall) log(`the event loop was blocked for ${Math.round(late)}ms: nothing was answered meanwhile`)
    last = now
  }, tick)
  timer.unref()
  return () => clearInterval(timer)
}

/** Log a server's slow requests and its socket's errors. */
export function watchServer(server: http.Server, log: Log = stderr, { slow = SLOW_MS } = {}) {
  server.on('request', (req: http.IncomingMessage, res: http.ServerResponse) => {
    const start = performance.now()
    res.on('finish', () => {
      const took = performance.now() - start
      // headers given to writeHead aren't in getHeader: the head as sent says what it was
      const head = String(res.getHeader('content-type') ?? '') + String((res as unknown as { _header?: string })._header ?? '')
      if (took <= slow || head.includes('text/event-stream')) return
      log(`slow request: ${req.method} ${req.url} took ${Math.round(took)}ms`)
    })
  })
  server.on('error', err => log(`the server's socket: ${(err as Error).message}`))
  server.on('clientError', (err: NodeJS.ErrnoException, socket) => {
    // a client that went away is no news; anything else is
    if (err.code !== 'ECONNRESET' && err.code !== 'EPIPE') log(`a client's request: ${err.message}`)
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
  })
}
