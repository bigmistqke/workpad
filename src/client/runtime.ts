/**
 * The core in the browser: the page's events, the live channel, and handing over to the page module.
 *
 * The core in the browser: the page's events, the live channel, and handing the page to the page
 * module (./page: markdown live, the blocks' islands) and the plugins' modules. When the config failed
 * to load, the page is its raw text: the server's HTML, replaced when it changes.
 */
import type { ActionPlace, Api, PluginMount, Follower, Listener, PadHandle, RenderedPad, SlotName, StoredPad, WpEvent } from '../define'
import { html } from '../html.ts'
import { formsApi, trackForms } from './forms'
import { trackDelivery } from './delivery'
import { createToast } from './toast'
import {
  attention as attentionNow,
  attentionIn,
  connectReading,
  setDangling,
  eventsChanged,
  flag,
  markRead,
  messagesChanged,
  setAttention,
  trackReading,
} from './read'
import { FLAG, SCROLL, fromReader, isVersion } from '../status.ts'
import { blocks, markdown, markdownNow, message, messageNow, rendersDone } from './markdown'
import { createChats } from './chat.ts'
import { jumpTo, scrollToAnchor, scrollToTarget } from './scroll'
import { reactive } from './reactive'
import { url } from './base.ts'
import { traceTo } from './trace.ts'
import { showTraceOverlay } from './trace-overlay.ts'
import { viewParam } from './url.ts'

interface Handoff {
  id: string
  kind: StoredPad['kind']
  data: unknown
  /** the page module; null for raw text */
  client: string | null
  /** the plugins' browser modules */
  plugins: { name: string; client: string }[]
  /** the plugins' event types that, from the reader, go to an agent */
  handedOut?: string[]
  /** the page's frontmatter (PadHandle.frontmatter) */
  frontmatter: Record<string, unknown>
  /** false on a built page (`workpad build`): a file, no server behind it */
  live?: boolean
  /** what the browser runs and how it looks, as the server served them (see /api/wp/stamps) */
  stamps?: { code: string; style: string }
  /** the project's folder, as its server's health says it */
  project?: string
}

const handoff: Handoff = JSON.parse(document.getElementById('wp-page')!.textContent!)
const root = document.getElementById('wp-root')!
const page = handoff.id
const renderUrl = () => url(`/api/wp/render?pad=${encodeURIComponent(page)}`)
const isDir = handoff.kind === 'pads' || handoff.kind === 'folder'
// a built page has no server: no events, no listeners, no live channel, nothing to record
const live = handoff.live !== false
// every move of the scroll, kept by the server for `workpad trace` (trace.ts)
if (live) traceTo(page, url('/api/wp/trace'))
// and in the page, asked for in its address
if (viewParam('trace') === 'scroll') showTraceOverlay()
// a module's path as the page names it: a built page's are relative to the page, which an import()
// here would take as relative to this module
const moduleUrl = (path: string) => new URL(path, document.baseURI).href

// ---- events ------------------------------------------------------------------------------------

let events: WpEvent[] = []
const eventsValue = reactive(() => events)
// what waits for the reader (read.ts): the server's list, less what was done here since
const attention = reactive(attentionNow)
function setEvents(next: WpEvent[]) {
  events = next
  eventsChanged(events)
  eventsValue.notify()
  attentionChanged()
}
function attentionChanged() {
  attention.notify()
  messagesChanged()
  titleCounts()
}

// The page's events come whole at first, then only what changed: the server's `cursor` says where
// the log was at the last load, and the next brings the events after it and the earlier ones' marks
// that changed (received, handled: later events make them). The server sends them whole again when
// the log was written anew (an event edited or taken out), and so does a load asked for `whole`
// (back on a server after a restart). One load at a time, so each starts where the last ended.
let cursor = ''
let loading: Promise<void> = Promise.resolve()
function loadEvents(whole = false): Promise<void> {
  if (!live) return Promise.resolve()
  // a load the page's own leaving cancelled (see `leaving`) is no failure
  const load = loading.then(() => fetchEvents(whole)).catch(err => {
    if (!leaving) throw err
  })
  loading = load.catch(() => {})
  return load
}

async function fetchEvents(whole: boolean) {
  const res = await fetch(
    url(`/api/wp/events?pad=${encodeURIComponent(page)}&cursor=${encodeURIComponent(whole ? '' : cursor)}`),
  )
  const got: { full?: true; events: WpEvent[]; marks?: Record<string, Partial<WpEvent>>; cursor: string } =
    await res.json()
  cursor = got.cursor
  const fresh = got.events.filter(e => e.pad === page)
  // what is still on its way stays: the log doesn't have it yet
  for (const e of fresh) sending.delete(e.id)
  let next = fresh
  if (!got.full) {
    // a sent event may be here already, the server's copy its send got back
    const ids = new Set(fresh.map(e => e.id))
    next = [
      ...events
        .filter(e => !e.sending && !ids.has(e.id))
        .map(e => (got.marks?.[e.id] ? withMarks(e, got.marks[e.id]!) : e)),
      ...fresh,
    ]
  }
  // the server's change: the page keeps the reader's place while it is drawn (page/place.ts)
  document.dispatchEvent(new Event('wp-server-change'))
  setEvents([...next, ...sending.values()])
  scrollFromLog()
}

/** An event with the marks the server has for it now, in place of those it had. */
const withMarks = (e: WpEvent, marks: Partial<WpEvent>): WpEvent => {
  const { received, receivedBy, byName, handled, ...rest } = e
  return { ...rest, ...marks }
}

// `workpad scroll` is an event in the log (SCROLL), so a scroll sent while this page wasn't
// connected still happens once it is. The latest one counts; the first load only notes which that
// is, so a page loaded later doesn't jump to a place shown before it.
let scrolledTo: string | null | undefined
function scrollFromLog() {
  const last = events.findLast(e => e.type === SCROLL && !fromReader(e))
  if (scrolledTo === undefined) return void (scrolledTo = last?.id ?? null)
  if (!last || last.id === scrolledTo) return
  scrolledTo = last.id
  const to = String(last.data?.to ?? '')
  if (!scrollToTarget(root, to)) console.warn(`workpad scroll: nothing on the pad matches ${JSON.stringify(to)}`)
}

// Appending is optimistic: the event is in the page's events at once, marked `sending`, so the page
// shows it without waiting; the server's copy replaces it once it is in the log. Its id is made
// here and the server keeps it, so a send that heard nothing back can be sent again without
// appending it twice: it is retried, and only when none goes through is it taken out again and the
// append fails.

/** How long one send may take before it is tried again, in ms; and how many tries in all. */
const SEND_TIMEOUT = 8_000
const TRIES = 4

/** Events appended here that the server hasn't confirmed: kept in the events when they are loaded. */
const sending = new Map<string, WpEvent>()
/** The send before: the next one starts once it ended. */
let lastSend: Promise<void> = Promise.resolve()

/** An id as the server makes them (isEventId): the time in base 36, a dash, random hex. */
const newId = () =>
  `${Date.now().toString(36)}-${[...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('')}`

async function append(
  type: string,
  data: Record<string, unknown> = {},
  action: string | null = null,
  at?: ActionPlace,
): Promise<WpEvent> {
  if (!live) throw new Error('a built pad is a file: there is no log to append to')
  const id = newId()
  const shown: WpEvent = { id, ts: new Date().toISOString(), pad: page, type, action, data, ...(at && { at }), sending: true }
  sending.set(id, shown)
  setEvents([...events, shown])
  const body = JSON.stringify({ id, pad: page, type, action, data, ...(at && { at }) })
  // one send at a time, in the order they were made: two at once may reach the log either way round
  // (a chat's birth after its first message)
  const turn = lastSend
  let done!: () => void
  lastSend = new Promise<void>(resolve => (done = resolve))
  try {
    await turn
    let failure: unknown
    for (let attempt = 0; attempt < TRIES; attempt++) {
      if (attempt) await new Promise(r => setTimeout(r, 500 * 2 ** attempt))
      try {
        const res = await fetch(url('/api/wp/events'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
          // never left hanging: a browser holds a request while it has no connection to send it on
          signal: AbortSignal.timeout(SEND_TIMEOUT),
        })
        // refused: sending it again changes nothing
        if (res.status >= 400 && res.status < 500) {
          failure = new Error(await res.text())
          break
        }
        if (!res.ok) throw new Error(await res.text())
        const saved: WpEvent = await res.json()
        sending.delete(id)
        // the server's copy in its place, unless a load brought it already: that one is kept, with
        // the marks later events gave it (received, handled), which a load from where the last one
        // ended won't send again
        const loaded = events.find(e => e.id === saved.id && !e.sending)
        if (loaded) return loaded
        setEvents([...events.filter(e => e.id !== id), saved].toSorted(byTime))
        return saved
      } catch (err) {
        failure = err
      }
    }
    // the log has it already (a load brought it), though no answer to a send came back
    const arrived = !sending.has(id) && events.find(e => e.id === id && !e.sending)
    if (arrived) return arrived
    sending.delete(id)
    setEvents(events.filter(e => e.id !== id))
    throw failure
  } finally {
    done()
  }
}

const byTime = (a: WpEvent, b: WpEvent) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0)

// the flags the page sets (read.ts) go in the log as the reader's events
connectReading({
  events: () => events,
  send: (ids, which) => {
    append(FLAG, { ids, flag: which }).catch(err => console.error(`flagging ${which}:`, err))
  },
  // an item's element drawn late (a chat's message): what counts the items in a part counts again
  drawn: () => attention.notify(),
})

// a fetch the page itself cancels by going away (a reload, a navigation) fails with "Failed to
// fetch": nothing to report, nobody is left to read it
let leaving = false
addEventListener('pagehide', () => (leaving = true))
addEventListener('pageshow', () => (leaving = false))

/** What waits for the reader, as the server works it out (/api/wp/attention; then the live channel's `attention`). */
async function loadAttention() {
  if (!live || isDir) return
  try {
    setAttention(await (await fetch(url(`/api/wp/attention?pad=${encodeURIComponent(page)}`))).json())
  } catch (err) {
    if (!leaving) console.error('attention:', err)
    return
  }
  attentionChanged()
}

let listeners: Listener[] = []
const listenersValue = reactive(() => listeners)

// the agents that follow the page, listening or not: whether answers reach its agent (status.ts reaches)
let followers: Follower[] = []
const followersValue = reactive(() => followers)

// which load of them is the newest: an older one's answer coming back after it is dropped, else a
// wait that ended would be listening again (its question open) until the next change
let listenersAsked = 0

async function loadListeners() {
  if (!live) return
  const asked = ++listenersAsked
  try {
    const [l, f] = await Promise.all([
      fetch(url(`/api/wp/listeners?pad=${encodeURIComponent(page)}`)).then(r => r.json()),
      isDir ? [] : fetch(url(`/api/wp/followers?pad=${encodeURIComponent(page)}`)).then(r => (r.ok ? r.json() : [])),
    ])
    if (asked !== listenersAsked) return
    listeners = l
    followers = f
  } catch (err) {
    if (leaving) return
    throw err
  }
  followersValue.notify()
  listenersValue.notify()
}

const renderedListeners = new Set<() => void>()

// ---- the corner and the title ------------------------------------------------------------------

// the server puts it in the page; a page from a server older than this runtime has none
const corner =
  document.getElementById('wp-corner') ??
  document.body.appendChild(Object.assign(document.createElement('div'), { id: 'wp-corner' }))
let baseTitle = document.title
const badges = new Map<string, { text: string; order: number; since: number }>()
let badgeCount = 0
function writeTitle() {
  const list = [...badges.values()].toSorted((a, b) => a.order - b.order || a.since - b.since)
  document.title = `${list.map(b => `(${b.text}) `).join('')}${baseTitle}`
}

/**
 * The tab's title counts what waits for the reader, from the list: `(!n)` the questions open and the
 * messages unread, `(n)` the blocks changed since they saw them (page/fresh.ts marks them).
 */
function titleCounts() {
  if (!live || isDir) return
  const items = attentionNow()
  const blocks = items.filter(i => isVersion(i.id)).length
  const waiting = items.length - blocks
  api.badge('waiting', waiting ? `!${waiting}` : null, -1)
  api.badge('new', blocks ? String(blocks) : null)
}

// ---- slots -------------------------------------------------------------------------------------

/** The plugins in their order, which is the order of their elements in a slot. */
const pluginOrder = (handoff.plugins ?? []).map(p => p.name)

/**
 * Mount `owner`'s element in a slot (Api.slot): the one the server rendered with its markup, or a
 * new one, put among the others in plugin order. What `mount` returns runs when it is taken away.
 */
function slotFor(owner: string, name: SlotName, mount: (el: HTMLElement) => void | (() => void)): () => void {
  const holder =
    name === 'corner'
      ? corner
      : name === 'header'
        ? root.querySelector<HTMLElement>('[data-wp-slot=header]')
        : document.querySelector<HTMLElement>(`body > [data-wp-slot=${name}]`)
  if (!holder) return () => {}
  let el = [...holder.children].find((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.plugin === owner)
  if (!el) {
    el = document.createElement('div')
    el.dataset.plugin = owner
    const at = pluginOrder.indexOf(owner)
    const next = [...holder.children].find(
      c => c instanceof HTMLElement && c.dataset.plugin != null && pluginOrder.indexOf(c.dataset.plugin) > at,
    )
    holder.insertBefore(el, next ?? null)
  }
  const unmount = mount(el)
  let gone = false
  return () => {
    if (gone) return
    gone = true
    unmount?.()
    el.remove()
  }
}

const api: Api = {
  pad: page,
  url,
  events: eventsValue,
  last: type => events.findLast(e => e.type === type),
  marks: {
    received: id => !!events.find(e => e.id === id)?.received,
    handled: id => !!events.find(e => e.id === id)?.handled,
  },
  attention,
  attentionIn,
  dangling: anchors => {
    if (setDangling(anchors)) attentionChanged()
  },
  markRead: ids => {
    markRead(ids)
    attentionChanged()
  },
  flag: (ids, which = 'seen') => {
    flag(ids, which)
    attentionChanged()
  },
  markdown,
  markdownNow,
  message,
  messageNow,
  blocks: text => blocks(page, text),
  chat: (name, options) => chats(name, options),
  append,
  listeners: listenersValue,
  followers: followersValue,
  rendered() {
    // the new page is in place: what came with its render is the page's now, before anyone hears
    // of the update, so a listener reads the new values
    const frontmatterChanged = JSON.stringify(nextFrontmatter) !== JSON.stringify(frontmatter)
    data = nextData
    frontmatter = nextFrontmatter
    // a chat taken off the page or put back changes what is unread
    attentionChanged()
    for (const fn of renderedListeners) fn()
    dataValue.notify()
    if (frontmatterChanged) frontmatterValue.notify()
  },
  onRendered(fn) {
    renderedListeners.add(fn)
    return () => renderedListeners.delete(fn)
  },
  // the page's own (not a plugin's): before the plugins' in a slot
  slot: (name, mount) => slotFor('', name, mount),
  jumpTo,
  badge(key, text, order = 0) {
    if (text == null) badges.delete(key)
    else badges.set(key, { text, order, since: badges.get(key)?.since ?? badgeCount++ })
    writeTitle()
  },
  title(title) {
    baseTitle = title
    writeTitle()
  },
  toast: createToast(),
  ...formsApi,
  delivery: trackDelivery(eventsValue, listenersValue, followersValue, new Set(handoff.handedOut ?? [])),
}

// the page's chats, headless (Api.chat, chat.ts): one handle per name
const chats = createChats(api)

// ---- the page ----------------------------------------------------------------------------------

const changeListeners = new Set<() => void>()

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return res.json()
}

// what came with the page, and what came with its last render: the page's once the new page is in
// place (api.rendered), so a listener never sees new values over the old page
let data: unknown = handoff.data
let nextData: unknown = data
let frontmatter: Record<string, unknown> = handoff.frontmatter ?? {}
let nextFrontmatter = frontmatter
const dataValue = reactive(() => data)
const frontmatterValue = reactive(() => frontmatter)
const nothing = reactive((): unknown => undefined)
const handle: PadHandle = {
  settings: nothing,
  id: page,
  kind: handoff.kind,
  live,
  data: dataValue,
  frontmatter: frontmatterValue,
  onChange(fn) {
    changeListeners.add(fn)
    return () => changeListeners.delete(fn)
  },
  render: async () => {
    const next = await getJson<RenderedPad>(renderUrl())
    nextData = next.data ?? null
    nextFrontmatter = next.frontmatter ?? {}
    return next
  },
  stored: () => getJson<StoredPad>(url(`/api/wp/pad?pad=${encodeURIComponent(page)}`)),
}

/** Did the page change since it was rendered here (its file's time, or it came to be)? Then say so. */
async function caughtUp() {
  let now: number | null
  try {
    now =
      (await getJson<RenderedPad & { mtime: number | null }>(renderUrl()))
        .mtime ?? null
  } catch {
    now = null
  }
  const shown = (data as { mtime?: number | null } | null)?.mtime ?? null
  if (now !== shown) for (const fn of changeListeners) fn()
}

// raw text: the server's HTML is the page, replaced when the page changes
if (!handoff.client)
  handle.onChange(async () => {
    root.innerHTML = (await handle.render()).html
    api.rendered()
  })

// ---- live channel ------------------------------------------------------------------------------

// A WebSocket, not server-sent events: a browser keeps six HTTP/1.1 connections to an origin, and
// every workpad tab is on the same one; one stream per tab left none for a form's answer (see
// src/ws.ts). A WebSocket doesn't reconnect by itself: this does, sooner at first, then every few
// seconds, and at once when the tab is shown or the network comes back.
const reloadWhenUp = async () => {
  if (stray) return
  try {
    const res = await fetch(url('/api/wp/health'), { cache: 'no-store' })
    if (res.ok) return ownServer(await res.json()) ? location.reload() : strayed()
  } catch {
    /* not up yet */
  }
  setTimeout(reloadWhenUp, 500)
}

// The server at this page's address may not be its project's any more: its own stopped or moved,
// and another project's took the port. That one's pages are not this page's, nor are answers sent
// to it this page's: the page stops its live channel and says so, rather than reloading into
// another project or showing it as if it were this one.
let stray = false
// (the root's server's own health, at /, names the project there as `overview`)
const ownServer = (health: { dir?: string; overview?: string } | null) =>
  !handoff.project || (health?.overview ?? health?.dir) === handoff.project

/** Does the server at this page's address still serve its project? True when it can't be told. */
async function stillOwn(): Promise<boolean> {
  try {
    return ownServer(await (await fetch(url('/api/wp/health'), { cache: 'no-store' })).json())
  } catch {
    return true
  }
}

function strayed() {
  if (stray) return
  stray = true
  clearTimeout(retryTimer)
  const ws = socket
  socket = null
  ws?.close()
  delete document.documentElement.dataset.wpLive
  const name = handoff.project!.split(/[\\/]/).pop()
  api.toast(`This tab was ${name}'s; its server at ${location.host} moved or stopped`, {
    kind: 'alert',
    ms: 0,
    name: 'stray',
    details:
      `Another project's server is at ${location.host} now, so this tab is no longer live: what is sent ` +
      `from it would reach that project. Run \`workpad show\` in ${handoff.project} for where ${name} is served now.`,
  })
}

// the overview changed while its tab was hidden: rendered again when it is shown (onLive.change)
let changedHidden = false

/** What the server says on the live channel, by its name. */
const onLive: Record<string, (data: unknown) => void> = {
  // a hidden overview renders again once it is shown, not at each change meanwhile: its render
  // costs the server seconds with many projects (a page's is cheap, and a hidden page is kept current)
  change: () => {
    if (page === '' && document.visibilityState === 'hidden') changedHidden = true
    else for (const fn of changeListeners) fn()
  },
  events: () => loadEvents(),
  // what waits for the reader on the page, worked out anew (read.ts)
  attention: data => {
    setAttention(data as Parameters<typeof setAttention>[0])
    attentionChanged()
  },
  // another page's events only: what waits elsewhere changed (the page's inbox listens), not this page
  status: () => document.dispatchEvent(new Event('wp-status')),
  listeners: () => loadListeners(),
  // under a server of the root: what waits in another project changed (the page's menu of it listens)
  elsewhere: () => document.dispatchEvent(new Event('wp-elsewhere')),
  // a page was made (`workpad new`): said here, and a click opens it; its own tab isn't told. A
  // quiet toast, as a task list's: the page's surface and its line, not the accent
  created: data => {
    const { pad: made, title } = data as { pad: string; title: string }
    api.toast(`New pad: ${title}`, {
      name: 'created',
      kind: 'quiet',
      onClick: () => location.assign(url(`/${made.split('/').map(encodeURIComponent).join('/')}`)),
    })
  },
  // files beside the pages that are no pages changed (a framed .html, its .css): their addresses,
  // for what shows them to load them again (the iframe plugin's frames)
  files: data => document.dispatchEvent(new CustomEvent('wp-files', { detail: (data as { urls: string[] }).urls })),
  // browser code changed; the page keeps what matters across a reload itself. Reload only once
  // the server answers: reloading while it restarts would leave the browser's error page, which
  // has nothing left in it to recover with.
  reload: () => reloadWhenUp(),
  style: () => {
    stamps = null
    for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')) {
      const url = new URL(link.href)
      if (url.origin !== location.origin) continue
      url.searchParams.set('t', String(Date.now()))
      link.href = url.pathname + url.search
    }
  },
}

// What the browser runs and how it looks, as this page has them; null once a style message refreshed
// the stylesheets without a stamp to go with it (the next comparison takes the server's then).
let stamps: { code: string; style: string } | null = handoff.stamps ?? null

/**
 * Back on the live channel: what changed while this page wasn't on it, it never heard of. Browser
 * code that changed reloads the page; stylesheets that changed are refreshed in place.
 */
async function compareStamps() {
  let now: { code: string; style: string }
  try {
    now = await (await fetch(url('/api/wp/stamps'), { cache: 'no-store' })).json()
  } catch {
    return
  }
  if (stamps && now.code !== stamps.code) return reloadWhenUp()
  if (stamps && now.style !== stamps.style) onLive.style!(null)
  stamps = now
}

let socket: WebSocket | null = null
let retries = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined

function connect() {
  clearTimeout(retryTimer)
  if (stray || (socket && socket.readyState <= WebSocket.OPEN)) return
  const at = new URL(url(`/api/wp/live?pad=${encodeURIComponent(page)}${isDir ? '&dir' : ''}`), location.href)
  at.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const ws = (socket = new WebSocket(at))
  // what the server says before it is known to be this page's project's waits for that
  let held: { event?: string; data?: unknown }[] | null = []
  // back on a server: its project's, or another's that has the port now (see strayed)
  ws.onopen = async () => {
    if (!(await stillOwn())) return strayed()
    if (socket !== ws) return
    for (const message of held ?? []) onLive[message.event!]?.(message.data)
    held = null
    retries = 0
    document.documentElement.dataset.wpLive = ''
    // after a server restart: who is listening now, and what was answered meanwhile, here and
    // elsewhere
    loadListeners()
    loadEvents(true)
    loadAttention()
    void compareStamps()
    document.dispatchEvent(new Event('wp-elsewhere'))
    document.dispatchEvent(new Event('wp-status'))
    // and the page, if it changed while the channel wasn't open yet (just after loading, or while
    // the server restarted): that change was never announced. Only then: an update that changes
    // nothing still redraws, sorts and scrolls, under the reader's hands
    caughtUp()
  }
  ws.onmessage = e => {
    let message: { event?: string; data?: unknown }
    try {
      message = JSON.parse(String(e.data))
    } catch {
      return
    }
    if (!message.event || stray) return
    document.dispatchEvent(new Event('wp-server-change'))
    if (held) held.push(message)
    else onLive[message.event]?.(message.data)
  }
  ws.onclose = () => {
    if (socket !== ws || stray) return
    socket = null
    delete document.documentElement.dataset.wpLive
    retryTimer = setTimeout(connect, Math.min(250 * 2 ** retries++, 5000))
  }
}
// back at once: a tab shown again (a browser may have let its connection go), the network back
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  if (!socket) connect()
  if (changedHidden) {
    changedHidden = false
    for (const fn of changeListeners) fn()
  }
})
addEventListener('online', () => {
  if (!socket) connect()
})

await Promise.all([loadEvents(), loadListeners(), loadAttention()])
if (handoff.client) {
  try {
    const mount: PluginMount = (await import(moduleUrl(handoff.client))).default
    await mount(root, handle, api)
  } catch (err) {
    console.error('page:', err)
    root.insertAdjacentHTML(
      'afterbegin',
      String(html`<pre class="wp-error" role="alert">the pad failed to start: ${(err as Error).message}</pre>`),
    )
  }
}
// named forms, once the page is on the page, and what the reader read: neither on a built page
if (live) {
  trackForms(root, page, api)
  trackReading()
}
// a link to a place on the page (`<page>#<form name>`): there once the page is in place, and again
// when the hash changes
scrollToAnchor(root, true)
addEventListener('hashchange', () => scrollToAnchor(root))
/**
 * A plugin's page handle: the page's, with its own settings, the page's frontmatter under `plugins:`
 * by its name, heard of only when they changed.
 */
function handleFor(name: string): PadHandle {
  const own = () => {
    const plugins = frontmatter.plugins
    return plugins && typeof plugins === 'object' ? (plugins as Record<string, unknown>)[name] : undefined
  }
  const settings = reactive(own)
  let last = JSON.stringify(own() ?? null)
  frontmatterValue.on(() => {
    const now = JSON.stringify(own() ?? null)
    if (now === last) return
    last = now
    settings.notify()
  })
  return { ...handle, settings }
}

// the plugins' modules after the page, so that what they work on is there; one failing leaves the others
await Promise.all(
  (handoff.plugins ?? []).map(async ext => {
    try {
      const mount: PluginMount = (await import(moduleUrl(ext.client))).default
      if (typeof mount !== 'function')
        throw new Error('the client module must export a mount(root, page, api) function as default')
      await mount(root, handleFor(ext.name), { ...api, slot: (name, mount) => slotFor(ext.name, name, mount) })
    } catch (err) {
      console.error(`plugin ${ext.name}:`, err)
      root.insertAdjacentHTML(
        'afterbegin',
        String(
          html`<pre class="wp-error" role="alert">
plugin "${ext.name}" failed in the browser: ${(err as Error).message}</pre>`,
        ),
      )
    }
  }),
)
// the page's content, hidden by the server (data-wp-loading, base.css) until it is whole: its chats
// drawn, the answered questions in their boxes, what the plugins draw, and the messages the server
// renders for them back. Shown then in one frame, where the reader is. Not longer than a moment,
// however slow the server: base.css shows it after that by itself, should this never run.
await Promise.race([rendersDone(), new Promise(r => setTimeout(r, 1500))])
delete document.documentElement.dataset.wpLoading
if (live) connect()
