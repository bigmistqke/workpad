// Inside a live block's frame: a sandboxed document with nothing but this and the block's script
// (client.ts writes it). The script is `window.__wpLive(ctx, table, number)`; each time the page says
// run, it runs, and what it returns is drawn here. `ctx` is the frame's only way out: each call is a
// message to the page, which carries it to the server and answers with the result or the refusal.
// This frame may load nothing and reach nothing itself (its content policy), and it has no origin.
import { READS, WRITES } from './doors.ts'
import { number, render, renderError, table } from './views.ts'

/** What the page sends the frame. */
type FromHost =
  | { wpLive: true; kind: 'run'; run: number }
  | { wpLive: true; kind: 'reply'; id: number; ok: true; value: unknown }
  | { wpLive: true; kind: 'reply'; id: number; ok: false; error: string }
  | { wpLive: true; kind: 'theme'; vars: Record<string, string>; scheme: string }

declare global {
  interface Window {
    __wpLive?: (ctx: unknown, t: typeof table, n: typeof number) => Promise<unknown>
  }
}

const post = (message: Record<string, unknown>) => parent.postMessage({ wpLive: true, ...message }, '*')

const out = document.getElementById('out')!
let calls = 0
const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
let current = 0
// the rows shown the last time, so a new one lights up
let keys: Set<string> | null = null

function call(door: 'wb' | 'run', name: string, args: unknown[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = ++calls
    waiting.set(id, { resolve, reject })
    post({ kind: 'call', id, run: current, door, name, args })
  })
}

const wb = Object.freeze(
  Object.fromEntries([...READS, ...WRITES].map(m => [m, (...args: unknown[]) => call('wb', m, args)])),
)
const ctx = Object.freeze({
  wb,
  run: (name: string) => call('run', String(name), []),
})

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

async function run(n: number) {
  current = n
  const script = window.__wpLive
  if (typeof script !== 'function') return post({ kind: 'done', run: n, ok: false })
  try {
    const value = await script(ctx, table, number)
    if (n !== current) return
    const drawn = render(value, keys)
    keys = drawn.keys
    show(drawn.html)
    post({ kind: 'done', run: n, ok: true })
  } catch (err) {
    if (n !== current) return
    show(renderError(err))
    post({ kind: 'done', run: n, ok: false })
  }
}

addEventListener('message', e => {
  if (e.source !== parent) return
  const m = e.data as FromHost
  if (!m || m.wpLive !== true) return
  if (m.kind === 'run') void run(m.run)
  else if (m.kind === 'reply') {
    const w = waiting.get(m.id)
    if (!w) return
    waiting.delete(m.id)
    if (m.ok) w.resolve(m.value)
    else w.reject(new Error(m.error))
  } else if (m.kind === 'theme') {
    for (const [name, value] of Object.entries(m.vars)) document.documentElement.style.setProperty(name, value)
    document.documentElement.style.colorScheme = m.scheme
    measure()
  }
})

// the block's script comes after this one: ready once the document is
addEventListener('DOMContentLoaded', () => post({ kind: 'ready', ok: typeof window.__wpLive === 'function' }))
