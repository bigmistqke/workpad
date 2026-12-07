// The config's routes: `routes: { name: req => Response }`, each a function of the project's own
// that takes a web Request and returns a Response, like `fetch` turned around. The server mounts them
// at `/api/routes/<name>`, with what follows the name (a sub-path, a query) left in the Request's
// URL, and only for a request with the project's token. The command line reaches one with `workpad fetch
// '<name>…'`.
//
// A Response's body is streamed as it comes, so a route can push: `sse(async send => …)` makes one of
// server-sent events, each `send(value)` an event whose data is the value as JSON, ended when the
// route's function returns or the client goes. A page that holds a connection asks for a WebSocket
// instead, `upgradeWebSocket(req)` (upgrade.ts): an open stream holds one of the browser's six
// HTTP/1.1 connections to the origin every workpad tab shares, and a WebSocket doesn't.
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ConfigRoute } from './define.ts'

/** Where the config's routes are mounted, below the project's base. */
export const ROUTES_PREFIX = '/api/routes/'

/** A config's route, checked: its name, what it does (for `workpad help`) and its function. */
export interface NamedRoute {
  name: string
  description: string
  handler: ConfigRoute
}

/** The config's `routes`, checked: a name is letters, digits, - and _; each is a function. */
export function configRoutes(routes: Record<string, ConfigRoute> | undefined, where: string | null): NamedRoute[] {
  if (routes === undefined) return []
  if (typeof routes !== 'object' || routes === null || Array.isArray(routes))
    throw new Error(`routes in ${where}: an object of functions, { name: req => Response }`)
  return Object.entries(routes).map(([name, handler]) => {
    const at = `route "${name}" in ${where}`
    if (!/^[\w-]+$/.test(name)) throw new Error(`${at}: name it with letters, digits, - and _`)
    if (typeof handler !== 'function') throw new Error(`${at}: a route is a function, req => Response`)
    const description = (handler as { description?: unknown }).description
    if (description !== undefined && typeof description !== 'string')
      throw new Error(`${at}: its description is a string`)
    return { name, description: description ?? '', handler }
  })
}

/** The route a path below the project's base names, and the rest of it; null for a path that names none. */
export function routeOf(path: string): { name: string; rest: string } | null {
  if (!path.startsWith(ROUTES_PREFIX)) return null
  const tail = path.slice(ROUTES_PREFIX.length)
  const cut = tail.indexOf('/')
  const name = cut < 0 ? tail : tail.slice(0, cut)
  return name ? { name, rest: cut < 0 ? '' : tail.slice(cut) } : null
}

/** A Node request's headers, as web Headers. */
export function headersOf(req: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers))
    if (value !== undefined) for (const v of [value].flat()) headers.append(key, v)
  return headers
}

/** A Node request as a web Request: its URL as the browser sent it, its body streamed, aborted when the client goes. */
export function toRequest(req: IncomingMessage, res: ServerResponse, origin: string): Request {
  const controller = new AbortController()
  // the response's close, not the request's: a request's close fires once its body is read
  res.on('close', () => controller.abort())
  const headers = headersOf(req)
  const method = req.method ?? 'GET'
  const body = method === 'GET' || method === 'HEAD' ? undefined : (Readable.toWeb(req) as ReadableStream<Uint8Array>)
  return new Request(new URL(req.url ?? '/', origin), {
    method,
    headers,
    body,
    signal: controller.signal,
    // a streamed body goes one way
    ...(body && { duplex: 'half' }),
  } as RequestInit)
}

/**
 * Answer a request with a config's route: what its function returns, sent as it comes (a stream's
 * chunks the moment they are there). One that throws, or returns no Response, answers 500 with why.
 */
export async function serveRoute(
  route: NamedRoute,
  req: IncomingMessage,
  res: ServerResponse,
  origin: string,
): Promise<void> {
  let response: Response
  try {
    const out: unknown = await route.handler(toRequest(req, res, origin))
    if (!(out instanceof Response))
      throw new Error(
        `it returned ${out === undefined ? 'nothing' : typeof out}, not a Response (Response.json(value), new Response(text), sse(…), upgradeWebSocket(req).response)`,
      )
    response = out
  } catch (err) {
    if (res.headersSent) return void res.end()
    res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: `route ${route.name}: ${(err as Error)?.message ?? String(err)}` }))
    return
  }
  const headers: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    headers[key] = value
  })
  // what a route answers is never cached: it is the project's state now
  headers['cache-control'] ??= 'no-store'
  // a Response's body is decoded already: its length and encoding are no longer what is sent
  delete headers['content-length']
  delete headers['content-encoding']
  if (response.statusText) res.writeHead(response.status, response.statusText, headers)
  else res.writeHead(response.status, headers)
  if (!response.body) return void res.end()
  res.flushHeaders()
  const reader = response.body.getReader()
  // the client gone: the route's stream is cancelled (an sse's signal aborts)
  const gone = () => void reader.cancel().catch(() => {})
  res.on('close', gone)
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (res.destroyed) break
      res.write(value)
    }
  } catch (err) {
    // a stream that fails half way: the response ends where it was
    console.error(`route ${route.name}:`, err)
  } finally {
    res.off('close', gone)
    res.end()
  }
}

/** What an sse's function gets: send an event, and the signal that aborts when the client goes. */
export type Send = (data: unknown) => void

/**
 * A Response of server-sent events: `fn` sends each as it has it, `send(value)` being an event whose
 * data is `value` as JSON. The response ends when `fn` returns (or throws: the error goes as an
 * `event: error`), or when the client goes, which aborts `signal`: a loop of its own checks it.
 *
 *   routes: { clock: () => sse(async (send, signal) => { while (!signal.aborted) { send({ now: Date.now() }); await sleep(1000) } }) }
 */
export function sse(fn: (send: Send, signal: AbortSignal) => unknown, init: ResponseInit = {}): Response {
  const encoder = new TextEncoder()
  const gone = new AbortController()
  let closed = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(text))
        } catch {
          closed = true
        }
      }
      const send: Send = data => write(`data: ${JSON.stringify(data ?? null)}\n\n`)
      // a comment first: the headers and the stream are under way before the first event
      write(': streaming\n\n')
      void (async () => {
        try {
          await fn(send, gone.signal)
        } catch (err) {
          write(`event: error\ndata: ${JSON.stringify((err as Error)?.message ?? String(err))}\n\n`)
        }
        if (closed) return
        closed = true
        controller.close()
      })()
    },
    cancel() {
      closed = true
      gone.abort()
    },
  })
  const headers = new Headers(init.headers)
  headers.set('content-type', 'text/event-stream; charset=utf-8')
  headers.set('cache-control', 'no-store')
  return new Response(body, { ...init, headers })
}
