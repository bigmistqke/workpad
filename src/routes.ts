/**
 * Runs plugins' routes: a web Request in, a Response out, with the helpers routes are written with.
 *
 * Plugins' routes as the server runs them: each a function that takes a web Request and returns a
 * Response, like `fetch` turned around (PluginRoute in define.ts), mounted at /api/<plugin>/… by
 * plugins.ts. Here: a Node request made a Request, the Response written back as it comes, and the
 * helpers a route is written with: `route` (its description and auth), `json` (fields checked, a
 * value answered as JSON) and `sse`.
 *
 * A Response's body is streamed as it comes, so a route can push: `sse(async send => …)` makes one of
 * server-sent events, each `send(value)` an event whose data is the value as JSON, ended when the
 * route's function returns or the client goes. A page that holds a connection asks for a WebSocket
 * instead, `upgradeWebSocket(req)` (upgrade.ts): an open stream holds one of the browser's six
 * HTTP/1.1 connections to the origin every workpad tab shares, and a WebSocket doesn't.
 */
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { FieldType, PluginRoute, RouteContext } from './define.ts'
import { checkFields, fromQuery, parseType } from './plugins.ts'

/** A route's function with what it needs bound: the Request in, its answer out. */
export type Handler = (req: Request) => unknown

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
 * Answer a request with a route: what its function returns, sent as it comes (a stream's chunks the
 * moment they are there). One that throws, or returns no Response, answers 500 with why. `name`
 * says which route, in that answer.
 */
export async function serveRoute(
  name: string,
  handler: Handler,
  req: IncomingMessage,
  res: ServerResponse,
  origin: string,
): Promise<void> {
  let response: Response
  try {
    const out: unknown = await handler(toRequest(req, res, origin))
    if (!(out instanceof Response))
      throw new Error(
        `it returned ${out === undefined ? 'nothing' : typeof out}, not a Response (Response.json(value), new Response(text), sse(…), upgradeWebSocket(req).response)`,
      )
    response = out
  } catch (err) {
    if (res.headersSent) return void res.end()
    res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: `route ${name}: ${(err as Error)?.message ?? String(err)}` }))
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
    console.error(`route ${name}:`, err)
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
 *   'GET /clock': () => sse(async (send, signal) => { while (!signal.aborted) { send({ now: Date.now() }); await sleep(1000) } })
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

/**
 * A route with its description and whether it needs the project's token (true unless `auth:
 * false`): `route({ description: 'a picture, by name', auth: false }, req => …)`.
 */
export function route(
  options: { description?: string; auth?: boolean },
  fn: (req: Request, ctx: RouteContext) => Response | Promise<Response>,
): PluginRoute {
  // a function of its own: the same `fn` can be another route too, with other options
  return Object.assign((req: Request, ctx: RouteContext) => fn(req, ctx), options)
}

/** What a JSON route's function gets: the checked body and query, the Request and the route's context. */
export interface JsonRequest {
  body: Record<string, unknown>
  query: Record<string, unknown>
  req: Request
  ctx: RouteContext
}

/** What a JSON route declares: as `route`'s, and the fields its body and query take. */
export interface JsonRoute {
  description?: string
  /** needs the project's token: true unless false (PluginRoute.auth) */
  auth?: boolean
  /** the JSON body's fields; any other field is refused */
  body?: Record<string, FieldType>
  /** the query's fields (any other is refused once it names any); a number or boolean is read from the text */
  query?: Record<string, FieldType>
  /** takes a body that isn't JSON (an upload's bytes): none is read, and `fn` reads `req` itself */
  raw?: boolean
}

/** What a JSON route's function throws to answer with a status of its own: `{ error }` with it. */
export const failure = (message: string, status: number) => Object.assign(new Error(message), { status })

/**
 * A request's body as text, read no further than `max` bytes: one larger is a failure (413) once
 * it says so (Content-Length) or its bytes pass `max`, so a sender can't make the server hold more.
 */
export async function bodyText(req: Request, max = 1e6): Promise<string> {
  const tooLarge = () => failure('body too large', 413)
  if (Number(req.headers.get('content-length')) > max) throw tooLarge()
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      void reader.cancel().catch(() => {})
      throw tooLarge()
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * A route that takes and answers JSON. Its query and its body (a JSON object, unless `raw`) are
 * checked against their fields before `fn` runs: a wrong one answers 400 with why. What `fn` returns
 * is sent as JSON (`{ ok: true }` for nothing), a Response as it is; an error it throws is sent as
 * `{ error }` with the error's `status` (default 500).
 *
 *   'POST /start': json({ body: { id: 'string?' } }, ({ body }) => term.start(body))
 */
export function json(spec: JsonRoute, fn: (request: JsonRequest) => unknown): PluginRoute {
  for (const [field, type] of Object.entries({ ...spec.body, ...spec.query })) parseType(type, `json route, ${field}`)
  const handler = async (req: Request, ctx: RouteContext): Promise<Response> => {
    try {
      const query = fromQuery(spec.query, new URL(req.url).searchParams)
      const queryError = spec.query ? checkFields(spec.query, query, 'query') : null
      if (queryError) return Response.json({ error: queryError }, { status: 400 })
      let body: Record<string, unknown> = {}
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'DELETE' && !spec.raw) {
        const text = await bodyText(req)
        let input: unknown
        try {
          input = text ? JSON.parse(text) : {}
        } catch {
          return Response.json({ error: 'the body is not JSON' }, { status: 400 })
        }
        const bodyError = checkFields(spec.body, input, 'body')
        if (bodyError) return Response.json({ error: bodyError }, { status: 400 })
        body = input as Record<string, unknown>
      }
      const out = await fn({ body, query, req, ctx })
      return out instanceof Response ? out : Response.json(out ?? { ok: true })
    } catch (err) {
      const e = err as { status?: number; message?: string } | null
      return Response.json({ error: e?.message ?? String(err) }, { status: e?.status ?? 500 })
    }
  }
  return Object.assign(handler, {
    description: spec.description,
    auth: spec.auth,
    body: spec.body,
    query: spec.query,
    raw: spec.raw,
  })
}
