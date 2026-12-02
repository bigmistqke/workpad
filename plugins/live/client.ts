// The page's side of a ```js live block: its title line (a live dot, when it last changed, ↻), and
// the sandboxed frame its script runs in (frame.ts). The frame has no origin and may reach nothing;
// what its `ctx` asks comes here as a message, and goes on to the plugin's routes (index.ts), which
// say what is allowed. The script runs again when what it read changed: workpad's state (the log, the
// page), a command's new result (pushed over the live channel), and on ↻. Nothing polls.
import type { ClientApi, Mount } from '../../src/define.ts'
import type { LiveProps } from './index.ts'
import type { Result } from './runner.ts'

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
<script>window.__wpLive = async function (ctx, table, number) {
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

/** What a run read: workpad's state, and which commands; and how old the oldest of those results was. */
interface Read {
  wb: boolean
  commands: Set<string>
  /** the time of the oldest command result it showed, ms; null for none */
  oldest: number | null
}
const nothingRead = (): Read => ({ wb: false, commands: new Set(), oldest: null })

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
  const results = new Map<string, Result>()
  let run = 0
  let running = false
  let queued = false
  let fresh = false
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
    if (!read.wb) return
    clearTimeout(soon)
    soon = setTimeout(start, Math.max(SETTLE, lastStart + AT_MOST_EVERY - Date.now()))
  }

  async function answer(id: number, ask: () => Promise<unknown>) {
    try {
      toFrame({ kind: 'reply', id, ok: true, value: await ask() })
    } catch (err) {
      toFrame({ kind: 'reply', id, ok: false, error: (err as Error).message })
    }
  }

  async function post(path: string, body: Record<string, unknown>): Promise<any> {
    const res = await fetch(api.url(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const text = await res.text()
    let data: any = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      /* not JSON: said below */
    }
    if (!res.ok) throw new Error(data?.error ?? `${path}: ${res.status}`)
    return data
  }

  function noteResult(r: Result) {
    const at = Date.parse(r.at)
    reading.commands.add(r.name)
    reading.oldest = reading.oldest == null ? at : Math.min(reading.oldest, at)
  }

  /** ctx.run(name): the latest result, kept here from a push or asked of the server (afresh after ↻). */
  async function runCommand(name: string, freshly: boolean): Promise<unknown> {
    reading.commands.add(name)
    const kept = results.get(name)
    const r: Result = kept && !freshly ? kept : await post('/api/live/run', { name, ...(freshly ? { fresh: true } : {}) })
    results.set(name, r)
    noteResult(r)
    if (r.error != null) throw new Error(`ctx.run(${JSON.stringify(name)}): ${name} failed: ${r.error}`)
    return r.result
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
    else if (m.kind === 'call') {
      const freshly = fresh
      if (m.door === 'run') void answer(m.id, () => runCommand(String(m.name), freshly))
      else {
        if (!/^(writePage|hold|release|settle|handled)$/.test(m.name)) reading.wb = true
        void answer(m.id, async () => (await post('/api/live/wb', { method: String(m.name), args: JSON.stringify(m.args ?? []) })).value)
      }
    } else if (m.kind === 'done') {
      if (m.run !== run) return
      running = false
      fresh = false
      delete box.dataset.running
      read = reading
      box.dataset.state = m.ok ? 'ok' : 'error'
      shownAt = read.oldest ?? Date.now()
      drawWhen()
      if (queued) start()
    }
  }
  addEventListener('message', onMessage)
  cleanups.push(() => removeEventListener('message', onMessage))

  // ↻: fresh data for every command it reads, and the script again; a script stuck in a run starts over
  again.addEventListener('click', () => {
    fresh = true
    if (running && Date.now() - lastStart > 10_000) {
      running = false
      void load()
      return
    }
    start()
  })

  // a command's new result, from the server's every or someone's ↻
  cleanups.push(
    api.onPush('live', data => {
      const r = data as Result
      if (!r || typeof r.name !== 'string') return
      const kept = results.get(r.name)
      if (kept && kept.at === r.at) return
      results.set(r.name, r)
      if (read.commands.has(r.name)) start()
    }),
  )
  // workpad's state: the log grew, or the page changed
  cleanups.push(api.events.on(changed))
  cleanups.push(api.onRendered(changed))
  cleanups.push(api.theme.on(sendTheme))
  const tick = setInterval(drawWhen, 5000)
  cleanups.push(() => clearInterval(tick))

  async function load() {
    ready = false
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
    for (const fn of cleanups) fn()
  }
}

export default mount
