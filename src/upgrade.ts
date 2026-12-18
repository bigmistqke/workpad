/**
 * Lets a plugin's route answer with a WebSocket, as Deno's routes do.
 *
 * A plugin's route that answers with a WebSocket, as Deno's do:
 *
 *   routes: {
 *     'GET /feed'(req) {
 *       const { socket, response } = upgradeWebSocket(req)
 *       socket.onmessage = e => socket.send(`echo ${e.data}`)
 *       return response
 *     },
 *   }
 *
 * How it goes. The server's 'upgrade' event for a path under /api/<plugin>/ (server.ts, once the
 * origin and, unless the route says auth: false, the token are checked) comes to upgradeRoute,
 * which makes a web Request of it and notes the Request in `requests`, with its connection. The route calls upgradeWebSocket(req): a
 * Request not noted there (a plain fetch, `workpad fetch`) is an error, as in Deno; else it makes a
 * socket that isn't connected yet and a Response that stands for the upgrade, noted in
 * `responses`. Node can't make a Response of status 101, so the marker is a plain one: the 101 is
 * the server's to write. When the route returns the marker for its own Request, upgradeRoute does
 * the handshake (ws.ts) and connects the socket: what was sent before is sent then, and `open`
 * fires. Any other Response is written on the connection as an HTTP answer that turns the upgrade
 * down; a route that throws, or returns the marker of another Request, answers 500.
 *
 * The notes are kept on globalThis, not in this module: a config imports `@bigmistqke/workpad`
 * under a URL of its own version (load.ts), and so does every load of the built-in plugins, so their
 * upgradeWebSocket is another copy of this module than the server's, and the two must share them.
 *
 * Text only, as ws.ts is: `send` takes a string, and binary messages from the browser are dropped.
 */
import { STATUS_CODES, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { accept, type Socket } from './ws.ts'
import { headersOf, type Handler } from './routes.ts'

/** An upgrade request a route is answering: its connection, and the socket once upgradeWebSocket made it. */
interface Pending {
  req: IncomingMessage
  conn: Duplex
  made: Made | null
}

/** What upgradeWebSocket made: the Request it was for, and how the server connects the socket or gives up on it. */
interface Made {
  request: Request
  open(socket: Socket): void
  fail(): void
}

interface Notes {
  requests: WeakMap<Request, Pending>
  responses: WeakMap<Response, Made>
}

const notes: Notes = ((globalThis as { [k: symbol]: Notes })[Symbol.for('workpad.upgradeWebSocket')] ??= {
  requests: new WeakMap(),
  responses: new WeakMap(),
})

const OPEN = Symbol('open')
const FAIL = Symbol('fail')

type Listener = EventListenerOrEventListenerObject

/** The `close` event: how it closed. */
export interface WorkpadCloseEvent extends Event {
  readonly code: number
  readonly reason: string
  readonly wasClean: boolean
}

/**
 * A route's end of a WebSocket, shaped as the browser's: `send`, `close`, `readyState`, the
 * `onopen`/`onmessage`/`onclose`/`onerror` handlers and, as an EventTarget, addEventListener. A
 * message's `data` is a string. A handler that throws is logged, and the server goes on.
 */
export class WorkpadWebSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3

  /** the URL the browser opened, as the route's Request has it */
  readonly url: string
  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent<string>) => void) | null = null
  onclose: ((ev: WorkpadCloseEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null

  #state = 0
  #socket: Socket | null = null
  #queue: string[] = []
  #closing: [number, string] | null = null
  #wrapped = new WeakMap<object, EventListener>()

  constructor(url: string) {
    super()
    this.url = url
  }

  get readyState(): number {
    return this.#state
  }

  /** Send a text message; before it is open it waits, once closing it is dropped. */
  send(data: string): void {
    if (typeof data !== 'string') throw new TypeError("a route's WebSocket sends text only: JSON.stringify it")
    if (this.#state === 0) this.#queue.push(data)
    else if (this.#state === 1) this.#socket!.send(data)
  }

  /** Close it, with a code (1000 unless given) and a reason. Before it is open, it never opens. */
  close(code = 1000, reason = ''): void {
    if (this.#state >= 2) return
    if (this.#state === 0) {
      this.#closing = [code, reason]
      this.#state = 2
      return
    }
    this.#state = 2
    this.#socket!.close(code, reason)
  }

  override addEventListener(type: string, listener: Listener | null, options?: AddEventListenerOptions | boolean) {
    if (!listener) return
    let wrapped = this.#wrapped.get(listener)
    if (!wrapped) {
      // a listener that throws would otherwise be the process's uncaught exception
      wrapped = ev => {
        try {
          if (typeof listener === 'function') listener.call(this, ev)
          else listener.handleEvent(ev)
        } catch (err) {
          console.error(`${this.url}: a WebSocket ${ev.type} listener:`, err)
        }
      }
      this.#wrapped.set(listener, wrapped)
    }
    super.addEventListener(type, wrapped, options)
  }

  override removeEventListener(type: string, listener: Listener | null, options?: EventListenerOptions | boolean) {
    const wrapped = listener && this.#wrapped.get(listener)
    if (wrapped) super.removeEventListener(type, wrapped, options)
  }

  #fire(ev: Event) {
    const handler = (this as unknown as Record<string, ((ev: Event) => void) | null>)[`on${ev.type}`]
    try {
      handler?.call(this, ev)
    } catch (err) {
      console.error(`${this.url}: a WebSocket's on${ev.type}:`, err)
    }
    this.dispatchEvent(ev)
  }

  #closed(code: number, reason: string) {
    this.#state = 3
    this.#fire(Object.assign(new Event('close'), { code, reason, wasClean: code !== 1006 }))
  }

  /** The handshake is done: connect to the socket, send what waited, and say it is open. */
  [OPEN](socket: Socket) {
    // given up on already
    if (this.#state === 3) return void socket.close(1011, 'the route gave this socket up')
    this.#socket = socket
    socket.onMessage(text => this.#fire(new MessageEvent('message', { data: text })))
    socket.onClose((code, reason) => this.#closed(code, reason))
    // closed before it opened: it closes now, and never was open
    if (this.#closing) return void socket.close(...this.#closing)
    this.#state = 1
    for (const text of this.#queue.splice(0)) socket.send(text)
    this.#fire(new Event('open'))
  }

  /** It will never open: the route answered otherwise, or the connection went first. */
  [FAIL]() {
    if (this.#state === 3) return
    this.#fire(new Event('error'))
    this.#closed(1006, '')
  }
}

/**
 * Make the route's answer a WebSocket, as Deno's `Deno.upgradeWebSocket`: the socket, not yet
 * open, and the Response the route returns for it. Only for a request that asks to be one
 * (`new WebSocket(…)` in a browser); a plain request (`fetch`, `workpad fetch`) is an error.
 */
export function upgradeWebSocket(req: Request): { socket: WorkpadWebSocket; response: Response } {
  const pending = notes.requests.get(req)
  if (!pending)
    throw new TypeError(
      "upgradeWebSocket: this request isn't a WebSocket upgrade; open the route with new WebSocket(…), not fetch or workpad fetch",
    )
  if (pending.made) throw new Error('upgradeWebSocket: called twice for one request')
  const socket = new WorkpadWebSocket(req.url)
  const response = new Response(null, { status: 200, statusText: 'Switching to a WebSocket' })
  const made: Made = { request: req, open: s => socket[OPEN](s), fail: () => socket[FAIL]() }
  pending.made = made
  notes.responses.set(response, made)
  return { socket, response }
}

/**
 * Answer an upgrade request with a route: the Request it is given, the socket upgradeWebSocket made
 * connected once the route returns its Response, or the route's answer written as HTTP. `name` says
 * which route, in an error. Gives the connected socket, or null when there is none.
 */
export async function upgradeRoute(
  name: string,
  handler: Handler,
  req: IncomingMessage,
  conn: Duplex,
  head: Buffer,
  origin: string,
): Promise<Socket | null> {
  conn.on('error', () => conn.destroy())
  const gone = new AbortController()
  conn.once('close', () => gone.abort())
  const request = new Request(new URL(req.url ?? '/', origin), {
    method: 'GET',
    headers: headersOf(req),
    signal: gone.signal,
  })
  const pending: Pending = { req, conn, made: null }
  notes.requests.set(request, pending)
  const error = (why: string) => {
    pending.made?.fail()
    return answer(conn, Response.json({ error: `route ${name}: ${why}` }, { status: 500 }))
  }
  let out: unknown
  try {
    out = await handler(request)
  } catch (err) {
    await error((err as Error)?.message ?? String(err))
    return null
  }
  const made = out instanceof Response ? notes.responses.get(out) : undefined
  if (made && made.request !== request) {
    made.fail()
    await error("it returned the Response of another request's upgradeWebSocket")
    return null
  }
  if (!made) {
    if (out instanceof Response) {
      pending.made?.fail()
      await answer(conn, out)
    } else
      await error(
        `it returned ${out === undefined ? 'nothing' : typeof out}, not a Response (upgradeWebSocket(req).response)`,
      )
    return null
  }
  if (conn.destroyed) {
    made.fail()
    return null
  }
  // what the browser sent after its request, before the handshake: the socket's to read
  if (head.length) conn.unshift(head)
  const socket = accept(req, conn)
  if (!socket) {
    made.fail()
    return null
  }
  made.open(socket)
  return socket
}

/** A Response written on the raw connection as an HTTP answer: the upgrade turned down, and the connection closed. */
async function answer(conn: Duplex, response: Response): Promise<void> {
  let body: Buffer
  try {
    body = Buffer.from(await response.arrayBuffer())
  } catch {
    body = Buffer.alloc(0)
  }
  if (conn.destroyed) return
  const lines = [`HTTP/1.1 ${response.status} ${response.statusText || STATUS_CODES[response.status] || ''}`]
  response.headers.forEach((value, key) => {
    if (!['content-length', 'content-encoding', 'transfer-encoding', 'connection'].includes(key))
      lines.push(`${key}: ${value}`)
  })
  if (!response.headers.has('cache-control')) lines.push('cache-control: no-store')
  lines.push(`content-length: ${body.length}`, 'connection: close')
  conn.end(Buffer.concat([Buffer.from(lines.join('\r\n') + '\r\n\r\n'), body]))
}
