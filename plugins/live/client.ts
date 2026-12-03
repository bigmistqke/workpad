// The page's side of a ```js live block: its title line (a live dot, when it last changed, ↻), and
// the sandboxed frame its script runs in (frame.ts). The frame has no origin and may reach nothing;
// its `fetch` and `EventSource` come here as messages. This page carries a request on only to one of
// the config's routes (a relative URL) or to workpad's API (`@workpad/…`, as doors.ts and the config
// allow), with its own cookie, and streams the answer back. The script runs again on ↻, and when
// workpad's state it read changed (the log, the page). Nothing polls: a stream (an EventSource)
// brings what is new itself.
import type { ClientApi, Mount } from '../../src/define.ts'
import { reach } from '../../src/reach.ts'
import { refusal } from './doors.ts'
import type { LiveProps, LiveRules } from './index.ts'

/** The page's variables the frame takes on, so what it shows looks like the page in either theme. */
const VARS = [
  '--text',
  '--muted',
  '--bg',
  '--surface',
  '--tint',
  '--border',
  '--accent',
  '--accent-text',
  '--ok',
  '--warn',
  '--bad',
  '--sans',
  '--mono',
  '--text-size',
  '--ui-small',
  '--ui-tiny',
  '--radius-sm',
]

/** How long after a change of the log or the page the script runs again, at the soonest, in ms. */
const SETTLE = 300
/** The least time between two runs a change of the log starts, in ms: a script that writes runs no faster than this. */
const AT_MOST_EVERY = 2000

// The frame's own code (frame.js, built from frame.ts), fetched once and written into each frame:
// the frame may load nothing itself.
let frameCode: Promise<string> | null = null
const frameScript = () =>
  (frameCode ??= fetch(new URL('./frame.js', import.meta.url)).then(r => {
    if (!r.ok) throw new Error(`the frame's code: ${r.status}`)
    return r.text()
  }))

/** Text safe inside a <script>: it can't end the element, nor open a comment in it. */
const inScript = (code: string) => code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')

/** The frame's document: its policy, its styles, its code, then the block's script. */
function frameDocument(runtime: string, code: string) {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>${FRAME_STYLE}</style>
</head><body><div id="out"></div>
<script>${inScript(runtime)}</script>
<script>window.__wpLive = async function* (table, number) {
${inScript(code)}
}</script>
</body></html>`
}

const FRAME_STYLE = `
html { color-scheme: light dark; }
html, body { margin: 0; padding: 0; background: transparent; }
body { color: var(--text); font: var(--text-size, 15px)/1.5 var(--sans, system-ui, sans-serif); overflow: hidden; }
p { margin: 0; }
table { border-collapse: collapse; font-size: var(--ui-small, 0.9em); }
th { text-align: left; color: var(--muted); font-weight: 500; padding: 4px 14px 4px 0; border-bottom: 1px solid var(--border); }
td { padding: 4px 14px 4px 0; vertical-align: top; border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent); }
tbody tr:last-child td { border-bottom: none; }
tr.changed td { animation: lit 3s ease-out; }
@keyframes lit { from { background: color-mix(in srgb, var(--accent) 22%, transparent); } to { background: transparent; } }
.number .line { display: flex; align-items: baseline; gap: 10px; }
.number .value { font-size: 2em; font-weight: 600; line-height: 1.15; font-variant-numeric: tabular-nums; }
.number .label { color: var(--muted); font-size: var(--ui-small, 0.9em); }
.trend { font-size: var(--ui-small, 0.9em); font-variant-numeric: tabular-nums; }
.trend.up { color: var(--ok, #2f9e5b); }
.trend.down { color: var(--bad, #c4352b); }
.trend.flat, .empty { color: var(--muted); }
pre { margin: 0; font: 0.85em/1.45 var(--mono, ui-monospace, monospace); white-space: pre-wrap; word-break: break-word; }
.error { color: var(--bad, #c4352b); }
`

/** `12s ago`, `4m ago`: how long since `ms`. */
function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 5) return 'just now'
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

/** What a run read: whether it read workpad's state, so a change of it runs it again. */
interface Read {
  workpad: boolean
}
const nothingRead = (): Read => ({ workpad: false })

// What the config lets a block ask of workpad's API: asked once per page.
let rulesAsked: Promise<LiveRules> | null = null
const rulesOf = (api: ClientApi) =>
  (rulesAsked ??= fetch(api.url('/api/live/rules'), { cache: 'no-store' }).then(
    r => (r.ok ? (r.json() as Promise<LiveRules>) : { workpad: 'read' as const }),
    () => ((rulesAsked = null), { workpad: 'read' as const }),
  ))

/** An element with a class, and text when given. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  el.className = className
  if (text != null) el.textContent = text
  return el
}

const mount: Mount<LiveProps> = (el, props, api: ClientApi) => {
  const box = h('div', 'wp-widget')
  box.dataset.state = 'loading'
  const head = h('div', 'wp-widget-head')
  const meta = h('span', 'wp-widget-meta')
  const dot = h('span', 'wp-widget-dot')
  const when = h('span', 'wp-widget-when', 'starting')
  const again = h('button', 'wp-widget-again', '↻')
  again.type = 'button'
  again.title = 'run it again, with fresh data'
  again.setAttribute('aria-label', 'run again')
  meta.append(dot, when, again)
  head.append(h('span', 'wp-widget-title', props.title || 'live'), meta)
  const frame = h('iframe', 'wp-widget-frame')
  // scripts, and nothing else: no same origin (so no cookies, no token, no storage), no forms, no
  // popups, no navigating the page
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.title = props.title || 'live block'
  box.append(head, frame)
  el.replaceChildren(box)

  const cleanups: (() => void)[] = []
  // the frame's requests under way, by its id
  const requests = new Map<number, AbortController>()
  let run = 0
  let running = false
  let queued = false
  let reading: Read = nothingRead()
  let read: Read = nothingRead()
  let shownAt: number | null = null
  let lastStart = 0
  let ready = false

  const toFrame = (message: Record<string, unknown>) => frame.contentWindow?.postMessage({ wpLive: true, ...message }, '*')

  function sendTheme() {
    const style = getComputedStyle(document.documentElement)
    const vars = Object.fromEntries(VARS.map(v => [v, style.getPropertyValue(v).trim()]).filter(([, v]) => v))
    toFrame({ kind: 'theme', vars, scheme: api.theme() })
  }

  function drawWhen() {
    const failed = box.dataset.state === 'error'
    if (shownAt == null) when.textContent = failed ? 'failed' : 'starting'
    else when.textContent = `${failed ? 'failed' : 'updated'} ${ago(Date.now() - shownAt)}`
    when.title = shownAt != null ? new Date(shownAt).toLocaleString() : ''
  }

  /** Run the script now, or once the run under way is done. */
  function start() {
    if (!ready) return
    if (running) {
      queued = true
      return
    }
    running = true
    queued = false
    lastStart = Date.now()
    reading = nothingRead()
    box.dataset.running = ''
    toFrame({ kind: 'run', run: ++run })
  }

  // a change of the log or the page: once it settles, and no faster than AT_MOST_EVERY
  let soon: ReturnType<typeof setTimeout> | undefined
  function changed() {
    if (!read.workpad) return
    clearTimeout(soon)
    soon = setTimeout(start, Math.max(SETTLE, lastStart + AT_MOST_EVERY - Date.now()))
  }

  /** Carry a request of the frame on, if it may go, and stream its answer back. */
  async function carry(m: { id: number; run: number; url: string; method: string; headers: [string, string][]; body: ArrayBuffer | null }) {
    const fail = (error: string) => toFrame({ kind: 'fail', id: m.id, error })
    const to = reach(m.url)
    if (to.kind === 'refused') return fail(`fetch ${to.why}`)
    if (to.kind === 'workpad') {
      const refused = refusal(m.method, to.call, (await rulesOf(api)).workpad)
      if (refused) return fail(refused)
      // a read of workpad's state, but its stream: a change of it runs the block again
      if (m.method === 'GET' && to.call !== 'stream' && m.run === run) reading.workpad = true
    }
    const controller = new AbortController()
    requests.set(m.id, controller)
    try {
      const res = await fetch(api.url(to.path), {
        method: m.method,
        headers: m.headers,
        body: m.body,
        signal: controller.signal,
        cache: 'no-store',
      })
      toFrame({ kind: 'head', id: m.id, status: res.status, statusText: res.statusText, headers: [...res.headers] })
      if (res.body) {
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          toFrame({ kind: 'chunk', id: m.id, bytes: value })
        }
      }
      toFrame({ kind: 'end', id: m.id })
    } catch (err) {
      if (!controller.signal.aborted) fail((err as Error).message)
    } finally {
      requests.delete(m.id)
    }
  }

  function abortAll() {
    for (const c of requests.values()) c.abort()
    requests.clear()
  }

  function onMessage(e: MessageEvent) {
    if (e.source !== frame.contentWindow) return
    const m = e.data as { wpLive?: true; kind?: string; [k: string]: any }
    if (!m || m.wpLive !== true) return
    if (m.kind === 'ready') {
      ready = true
      sendTheme()
      if (!m.ok) {
        // its script doesn't parse: the frame says why
        box.dataset.state = 'error'
        drawWhen()
        return
      }
      start()
    } else if (m.kind === 'height') frame.style.height = `${m.height}px`
    else if (m.kind === 'fetch')
      void carry({
        id: Number(m.id),
        run: Number(m.run),
        url: String(m.url),
        method: String(m.method || 'GET').toUpperCase(),
        headers: Array.isArray(m.headers) ? m.headers : [],
        body: m.body instanceof ArrayBuffer ? m.body : null,
      })
    else if (m.kind === 'abort') {
      requests.get(m.id)?.abort()
      requests.delete(m.id)
    } else if (m.kind === 'shown') {
      // a value shown: the first of a run ends it (a script that streams goes on showing)
      if (m.run !== run) return
      box.dataset.state = m.ok ? 'ok' : 'error'
      shownAt = Date.now()
      drawWhen()
      if (!running) return
      running = false
      delete box.dataset.running
      read = reading
      if (queued) start()
    }
  }
  addEventListener('message', onMessage)
  cleanups.push(() => removeEventListener('message', onMessage))

  // ↻: the script again, with fresh data; a script stuck in a run starts over
  again.addEventListener('click', () => {
    if (running && Date.now() - lastStart > 10_000) {
      running = false
      void load()
      return
    }
    start()
  })

  // workpad's state: the log grew, or the page changed
  cleanups.push(api.events.on(changed))
  cleanups.push(api.onRendered(changed))
  cleanups.push(api.theme.on(sendTheme))
  const tick = setInterval(drawWhen, 5000)
  cleanups.push(() => clearInterval(tick))

  async function load() {
    ready = false
    abortAll()
    try {
      frame.srcdoc = frameDocument(await frameScript(), props.code)
    } catch (err) {
      box.dataset.state = 'error'
      when.textContent = (err as Error).message
    }
  }
  void load()

  return () => {
    clearTimeout(soon)
    abortAll()
    for (const fn of cleanups) fn()
  }
}

export default mount
