// Inside a live block's frame: a sandboxed document with nothing but this and the block's script
// (client.ts writes it). The script is `window.__wpLive(table, number)`, an async generator: each
// time the page says run, it runs, and what it yields, then what it returns, is drawn here.
//
// This frame may load nothing and reach nothing itself (its content policy), and it has no origin.
// Its `fetch` and `EventSource` are workpad's own: a request is a message to the page, which carries
// it to the project's server (a config's route, or workpad's API) and streams the answer back, chunk
// by chunk, into a real Response. What a run opened is closed when the next one starts.
import { number, render, renderError, table } from './views.ts'

/** What the page sends the frame. */
type FromHost =
  | { wpLive: true; kind: 'run'; run: number }
  | { wpLive: true; kind: 'head'; id: number; status: number; statusText: string; headers: [string, string][] }
  | { wpLive: true; kind: 'chunk'; id: number; bytes: Uint8Array }
  | { wpLive: true; kind: 'end'; id: number }
  | { wpLive: true; kind: 'fail'; id: number; error: string }
  | { wpLive: true; kind: 'theme'; vars: Record<string, string>; scheme: string }

declare global {
  interface Window {
    __wpLive?: (t: typeof table, n: typeof number) => AsyncIterator<unknown, unknown>
  }
}

const post = (message: Record<string, unknown>) => parent.postMessage({ wpLive: true, ...message }, '*')

const out = document.getElementById('out')!
let current = 0
// the rows shown the last time, so a new one lights up
let keys: Set<string> | null = null
// what the run under way opened (requests, event sources): closed when the next one starts
const open = new Set<() => void>()
// the script's run under way: told to return when the next one starts, so its own `finally` runs
let active: AsyncIterator<unknown, unknown> | null = null

// ---- fetch -------------------------------------------------------------------------------------

/** A request under way: settled by its head, then fed its body. */
interface Pending {
  resolve(res: Response): void
  reject(err: Error): void
  body: ReadableStreamDefaultController<Uint8Array> | null
  /** abort it: what a new run does with what the last one opened */
  close(): void
}
const pending = new Map<number, Pending>()
let requests = 0

/** A Response may have no body with these. */
const NULL_BODY = new Set([101, 204, 205, 304])

/** workpad's fetch: through the page, to a config's route (a relative URL) or workpad's API (`@workpad/…`). */
async function wpFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  // the body and headers as the browser makes them (a string's content type, a form's encoding),
  // at an address of no consequence: it is only read here
  const request = new Request('https://workpad.invalid/', {
    method: init.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET'),
    headers: init.headers,
    body: init.body,
  })
  const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer()
  const signal = init.signal
  if (signal?.aborted) throw signal.reason ?? new DOMException('aborted', 'AbortError')
  const id = ++requests
  return new Promise<Response>((resolve, reject) => {
    const close = () => {
      const p = pending.get(id)
      if (!p) return
      pending.delete(id)
      open.delete(close)
      post({ kind: 'abort', id })
      const err = (signal?.aborted && signal.reason) || new DOMException('aborted', 'AbortError')
      p.reject(err)
      try {
        p.body?.error(err)
      } catch {
        /* closed already */
      }
    }
    open.add(close)
    signal?.addEventListener('abort', close, { once: true })
    pending.set(id, { resolve, reject, body: null, close })
    post({ kind: 'fetch', id, run: current, url, method: request.method, headers: [...request.headers], body })
  })
}

function onHead(m: Extract<FromHost, { kind: 'head' }>) {
  const p = pending.get(m.id)
  if (!p) return
  const id = m.id
  const stream = NULL_BODY.has(m.status)
    ? null
    : new ReadableStream<Uint8Array>({
        start(controller) {
          p.body = controller
        },
        cancel() {
          pending.delete(id)
          open.delete(p.close)
          post({ kind: 'abort', id })
        },
      })
  if (!stream) {
    pending.delete(id)
    open.delete(p.close)
  }
  p.resolve(new Response(stream, { status: m.status, statusText: m.statusText, headers: m.headers }))
}

function onChunk(id: number, bytes: Uint8Array) {
  try {
    pending.get(id)?.body?.enqueue(bytes)
  } catch {
    /* cancelled */
  }
}

function onEnd(id: number, error?: string) {
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  open.delete(p.close)
  if (error == null) {
    try {
      p.body?.close()
    } catch {
      /* cancelled */
    }
  } else if (p.body) p.body.error(new TypeError(error))
  else p.reject(new TypeError(error))
}

// ---- EventSource ---------------------------------------------------------------------------------

/**
 * workpad's EventSource: the stream of a config's route (or `@workpad/stream`), through the page. It
 * behaves as the browser's does (onopen, onmessage, onerror, named events, reconnecting after a
 * stream that ended), and is also an async iterable of its message events, which ends when it is
 * closed: `for await (const e of new EventSource('build')) yield JSON.parse(e.data)`. A stream that
 * can't be had (refused, not found, not server-sent events) or that sends `event: error` makes the
 * iteration throw, with why.
 */
class WpEventSource extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2
  readonly url: string
  readonly withCredentials = false
  readyState = 0
  onopen: ((e: Event) => void) | null = null
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: Event) => void) | null = null
  #abort: AbortController | null = null
  #retry = 3000
  #lastId = ''
  #timer: ReturnType<typeof setTimeout> | undefined
  #closer = () => this.close()
  /** why it failed for good, for an iteration */
  #failed: Error | null = null

  constructor(url: string | URL) {
    super()
    this.url = String(url)
    open.add(this.#closer)
    void this.#connect()
  }

  close() {
    if (this.readyState === 2) return
    this.readyState = 2
    clearTimeout(this.#timer)
    this.#abort?.abort()
    open.delete(this.#closer)
    this.dispatchEvent(new Event('wp-closed'))
  }

  #emit(e: Event) {
    this.dispatchEvent(e)
    const on = e.type === 'open' ? this.onopen : e.type === 'error' ? this.onerror : e.type === 'message' ? this.onmessage : null
    on?.call(this, e as MessageEvent)
  }

  /** Failed for good: closed, and why kept for an iteration. */
  #fail(why: string) {
    this.#failed = new Error(why)
    this.#emit(new Event('error'))
    this.close()
  }

  async #connect() {
    const abort = (this.#abort = new AbortController())
    let res: Response
    try {
      res = await wpFetch(this.url, {
        headers: { accept: 'text/event-stream', ...(this.#lastId && { 'last-event-id': this.#lastId }) },
        signal: abort.signal,
      })
    } catch (err) {
      if (this.readyState !== 2) this.#fail(`EventSource(${this.url}): ${(err as Error).message}`)
      return
    }
    if (this.readyState === 2) return
    if (!res.ok || !/^text\/event-stream/i.test(res.headers.get('content-type') ?? '')) {
      const text = await res.text().catch(() => '')
      let why = text.trim()
      try {
        why = JSON.parse(text).error ?? why
      } catch {
        /* not JSON */
      }
      this.#fail(`EventSource(${this.url}): ${res.status}${why ? ` ${why}` : ` (not server-sent events)`}`)
      return
    }
    this.readyState = 1
    this.#emit(new Event('open'))
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    let data: string[] = []
    let type = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += value
        const lines = buffer.split(/\r\n|\r|\n/)
        buffer = lines.pop()!
        for (const line of lines) {
          if (line === '') {
            if (data.length) {
              const event = new MessageEvent(type || 'message', { data: data.join('\n'), lastEventId: this.#lastId })
              if (type === 'error') {
                let why = event.data
                try {
                  why = JSON.parse(event.data)
                } catch {
                  /* as sent */
                }
                return this.#fail(`EventSource(${this.url}): ${why}`)
              }
              this.#emit(event)
            }
            data = []
            type = ''
            continue
          }
          if (line.startsWith(':')) continue
          const colon = line.indexOf(':')
          const field = colon < 0 ? line : line.slice(0, colon)
          const val = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
          if (field === 'data') data.push(val)
          else if (field === 'event') type = val
          else if (field === 'id' && !val.includes('\0')) this.#lastId = val
          else if (field === 'retry' && /^\d+$/.test(val)) this.#retry = Number(val)
        }
      }
    } catch {
      /* the stream broke off: as one that ended */
    }
    if (this.readyState === 2) return
    // ended: again after a while, as the browser's does
    this.readyState = 0
    this.#emit(new Event('error'))
    if (this.readyState !== 0) return
    this.#timer = setTimeout(() => void this.#connect(), this.#retry)
  }

  [Symbol.asyncIterator](): AsyncIterator<MessageEvent> {
    const queue: MessageEvent[] = []
    let wake: (() => void) | null = null
    const nudge = () => {
      wake?.()
      wake = null
    }
    const onMessage = (e: Event) => {
      queue.push(e as MessageEvent)
      nudge()
    }
    this.addEventListener('message', onMessage)
    this.addEventListener('wp-closed', nudge)
    const stop = () => {
      this.removeEventListener('message', onMessage)
      this.removeEventListener('wp-closed', nudge)
    }
    return {
      next: async () => {
        for (;;) {
          if (queue.length) return { done: false, value: queue.shift()! }
          if (this.readyState === 2) {
            stop()
            if (this.#failed) throw this.#failed
            return { done: true, value: undefined }
          }
          await new Promise<void>(r => (wake = r))
        }
      },
      return: async () => {
        stop()
        this.close()
        return { done: true, value: undefined }
      },
    }
  }
}

Object.defineProperty(window, 'fetch', { value: wpFetch, writable: false, configurable: false })
Object.defineProperty(window, 'EventSource', { value: WpEventSource, writable: false, configurable: false })

// ---- showing what the script gives ------------------------------------------------------------

function show(html: string) {
  out.innerHTML = html
  measure()
}

// the frame is as tall as what it shows: the page sizes it to this
let told = -1
function measure() {
  const height = Math.ceil(document.documentElement.getBoundingClientRect().height)
  if (height === told) return
  told = height
  post({ kind: 'height', height })
}
new ResizeObserver(measure).observe(document.body)

// a script that doesn't parse, or throws outside its run: said where it shows
addEventListener('error', e => show(renderError(e.error ?? e.message)))
addEventListener('unhandledrejection', e => {
  show(renderError(e.reason))
})

const isAsyncIterable = (v: unknown): v is AsyncIterable<unknown> =>
  v != null && typeof v === 'object' && typeof (v as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function'

/**
 * Run the script: each value it yields shows as it comes, then what it returns (an async iterable
 * returned is shown value by value too). The page hears `shown` for each, `last` for the final one.
 */
async function run(n: number) {
  current = n
  for (const close of [...open]) close()
  open.clear()
  void active?.return?.(undefined)?.catch(() => {})
  active = null
  const script = window.__wpLive
  if (typeof script !== 'function') return post({ kind: 'shown', run: n, ok: false, last: true })
  const draw = (value: unknown) => {
    const drawn = render(value, keys)
    keys = drawn.keys
    show(drawn.html)
  }
  let it: AsyncIterator<unknown, unknown> | null = null
  let shown = false
  try {
    active = it = script(table, number)
    for (;;) {
      const step: IteratorResult<unknown, unknown> = await it!.next()
      if (n !== current) return void it!.return?.(undefined)?.catch(() => {})
      if (!step.done) {
        draw(step.value)
        shown = true
        post({ kind: 'shown', run: n, ok: true, last: false })
        continue
      }
      if (isAsyncIterable(step.value)) {
        active = it = step.value[Symbol.asyncIterator]()
        continue
      }
      if (step.value !== undefined || !shown) draw(step.value)
      post({ kind: 'shown', run: n, ok: true, last: true })
      return
    }
  } catch (err) {
    if (n !== current) return
    show(renderError(err))
    post({ kind: 'shown', run: n, ok: false, last: true })
  }
}

addEventListener('message', e => {
  if (e.source !== parent) return
  const m = e.data as FromHost
  if (!m || m.wpLive !== true) return
  if (m.kind === 'run') void run(m.run)
  else if (m.kind === 'head') onHead(m)
  else if (m.kind === 'chunk') onChunk(m.id, m.bytes)
  else if (m.kind === 'end') onEnd(m.id)
  else if (m.kind === 'fail') onEnd(m.id, m.error)
  else if (m.kind === 'theme') {
    for (const [name, value] of Object.entries(m.vars)) document.documentElement.style.setProperty(name, value)
    document.documentElement.style.colorScheme = m.scheme
    measure()
  }
})

// the block's script comes after this one: ready once the document is
addEventListener('DOMContentLoaded', () => post({ kind: 'ready', ok: typeof window.__wpLive === 'function' }))
