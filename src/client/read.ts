/**
 * Tracks what waits for the reader on the page, with the reader's own actions applied at once.
 *
 * What waits for the reader on the page (PadStatus.attention: its open questions, the agent's
 * messages unread, its blocks changed since the reader saw them), as the server last sent it, with
 * what the reader did here since taken off at once (an answer, a settle, a flag), so the page never
 * waits on the server to show it. And the flags the page sets: an element marked
 * `data-wp-message="<event id>"` (a reply in an open thread, a chat bubble) reads its message once
 * it has been mostly in view (most of it on screen, or filling most of the window) while the tab is
 * visible and it is drawn (nothing in it `aria-busy`), and page/fresh.ts flags the blocks the reader saw. Flags are sent together, a moment
 * later, as one `workpad:flag` event.
 */
import type { AttentionItem, WpEvent } from '../define.ts'
import { FLAG, READER_SETTLE, flagged, fromReader, isQuestionName, isVersion, type Flag } from '../status.ts'

let getEvents: () => WpEvent[] = () => []
let send: (ids: string[], flag: Flag) => void = () => {}
let onDrawn: () => void = () => {}

// the list as the server sent it, and the last of the page's events it was worked out from
let list: AttentionItem[] = []
let upTo: string | null = null
/** The server's list (`attention` on the live channel, /api/wp/attention). */
export function setAttention(next: { items: AttentionItem[]; upTo: string | null }) {
  list = next.items ?? []
  upTo = next.upTo ?? null
  cache = null
}

// the anchors the page cannot place, as a plugin last said (Api.dangling): waiting for no one
let dangling = new Set<string>()
/** Replace the anchors the page cannot place; true when that changed what waits. */
export function setDangling(anchors: readonly string[]): boolean {
  const next = new Set(anchors)
  if (next.size === dangling.size && [...next].every(a => dangling.has(a))) return false
  dangling = next
  cache = null
  return true
}

// flagged here but not in the log yet: done meanwhile
const sending = new Set<string>()

// worked out once for each change (the list, the events, a flag)
let cache: { items: AttentionItem[]; seen: Set<string> } | null = null

function current() {
  if (cache) return cache
  const events = getEvents()
  // what the page's events since the list say is done: those the server hadn't seen. Without an
  // `upTo` the page had none then; one not here yet (a load in flight) leaves only those being sent
  const at = upTo === null ? -1 : events.findIndex(e => e.id === upTo)
  const since = upTo === null ? events : at < 0 ? events.filter(e => e.sending) : events.slice(at + 1)
  const done = new Set(sending)
  for (const e of since) {
    if (!fromReader(e)) continue
    if (e.type === FLAG) for (const id of (e.data?.ids as unknown[] | undefined) ?? []) done.add(String(id))
    else if (isQuestionName(e.type)) done.add(`form:${e.type}`)
    else if (e.type === READER_SETTLE && typeof e.data?.form === 'string') done.add(`form:${e.data.form}`)
  }
  const seen = flagged(events, 'seen')
  for (const id of sending) seen.add(id)
  return (cache = { items: list.filter(i => !done.has(i.id) && !dangling.has(i.anchor)), seen })
}

/** What waits for the reader on the page now. */
export const attention = (): AttentionItem[] => current().items

/**
 * Is `anchor` in `scope`: the element itself, one inside it, or the nearest element around it with
 * an id? That last for a window drawn inside the element that names it (a chat's window, in its
 * block or island, `chat:<name>`), which stands for it; its own id, if any, is the page's
 * (`wp-window-<n>`).
 */
export function within(scope: Element, anchor: string): boolean {
  if (scope.id === anchor || scope.parentElement?.closest('[id]')?.id === anchor) return true
  return !!scope.querySelector(`[id="${CSS.escape(anchor)}"]`)
}

/** What waits for the reader in `scope` (see `within`). */
export const attentionIn = (scope: Element): AttentionItem[] => attention().filter(i => within(scope, i.anchor))

/** The agent's messages the reader hasn't read: the messages in the list, oldest first. */
export function unread(): WpEvent[] {
  const ids = new Set(attention().flatMap(i => (i.kind === 'read' && !isVersion(i.id) ? [i.id] : [])))
  return ids.size ? getEvents().filter(e => ids.has(e.id)) : []
}

/** Has the reader seen `id` (flagged `seen`), here or in the log? */
export const isSeen = (id: string): boolean => current().seen.has(id)

// flagged, to send in the next batch
const queued = new Map<Flag, Set<string>>()
let timer = 0

/** Set the reader's `flag` on `ids`: sent a moment later, with the others set meanwhile. */
export function flag(ids: string[], which: Flag = 'seen') {
  const fresh = [...new Set(ids)].filter(id => !sending.has(id) && !(which === 'seen' && isSeen(id)))
  if (!fresh.length) return
  let batch = queued.get(which)
  if (!batch) queued.set(which, (batch = new Set()))
  for (const id of fresh) {
    sending.add(id)
    batch.add(id)
  }
  cache = null
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    for (const [f, batched] of queued) if (batched.size) send([...batched], f)
    queued.clear()
  }, 300)
}

/** The agent's messages read: those of `ids` still unread flagged `seen`. */
export function markRead(ids: string[]) {
  const open = new Set(unread().map(e => e.id))
  flag(ids.filter(id => open.has(id)))
}

/** The page's events changed: once the log has a flag, it needs no holding. */
export function eventsChanged(events: WpEvent[]) {
  for (const e of events)
    if (e.type === FLAG) for (const id of (e.data?.ids as unknown[] | undefined) ?? []) sending.delete(String(id))
  cache = null
}

// Mostly in view: most of the message is on screen, or, for one taller than the room it is shown
// in, it fills most of that room. The room is the window, or less: the box that clips it (a chat's
// list shows a glimpse of its messages, a thread's scrolls). A message
// only peeking in at an edge is not read.
const MOSTLY = 0.6
function mostlyInView(entry: IntersectionObserverEntry) {
  if (!entry.isIntersecting) return false
  if (entry.intersectionRatio >= MOSTLY) return true
  return entry.intersectionRect.height >= MOSTLY * room(entry.target, entry.rootBounds?.height ?? innerHeight)
}

/** How tall the space `el` can be seen in is: the window's height, or the nearest box that clips it
 *  (overflow not visible), if that is lower. The whole box, not its part on screen: a box at the
 *  window's edge is not a smaller room. */
function room(el: Element, viewport: number): number {
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    if (getComputedStyle(box).overflowY === 'visible') continue
    return Math.min(box.clientHeight, viewport)
  }
  return viewport
}

// A message still being drawn (it, or something in it, `aria-busy`: a chat's bubble whose markdown
// is still rendering) is not read: what is on screen is not the message yet. It is looked at again
// once drawn (observeMessages), as it may then be in view without the observer telling it.
const busy = (el: Element) => el.matches('[aria-busy=true]') || !!el.querySelector('[aria-busy=true]')
const drawing = new Set<HTMLElement>()

// what is in view now, read once the tab is visible too
const inView = new Set<string>()
const seen = new IntersectionObserver(
  entries => {
    for (const entry of entries) {
      const el = entry.target as HTMLElement
      const id = el.dataset.wpMessage!
      if (busy(el)) drawing.add(el)
      if (!busy(el) && mostlyInView(entry)) inView.add(id)
      else inView.delete(id)
    }
    readVisible()
  },
  // steps: a message taller than the window never reaches 0.6 of itself in view, so its share is
  // reported as it scrolls by
  { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
)

function readVisible() {
  if (document.visibilityState === 'visible' && inView.size) markRead([...inView])
}

const observed = new WeakSet<Element>()
function observeMessages() {
  // drawn since: observed afresh, which reports where it is now
  for (const el of drawing)
    if (!el.isConnected) drawing.delete(el)
    else if (!busy(el)) {
      drawing.delete(el)
      seen.unobserve(el)
      seen.observe(el)
    }
  const open = new Set(unread().map(e => e.id))
  if (!open.size) return
  for (const el of document.querySelectorAll<HTMLElement>('[data-wp-message]')) {
    if (observed.has(el) || !open.has(el.dataset.wpMessage!)) continue
    observed.add(el)
    seen.observe(el)
  }
  // one already in view when it became unread (the list came after it was drawn) is read now
  readVisible()
}

// the anchors of the list whose element is on the page, as last told (`drawn`)
let drawnNow = ''
/**
 * An item's element drawn after the list came (an agent's chat message, drawn by its chat once the
 * events are in; anchored at itself, `message:<id>`): what counts the items in a part of the page
 * (attentionIn) counts again. Told only when which are drawn changed, so a count redrawn is no news.
 */
function anchorsDrawn() {
  const now = attention()
    .flatMap(i => (document.getElementById(i.anchor) ? [i.anchor] : []))
    .join('\n')
  if (now === drawnNow) return
  drawnNow = now
  onDrawn()
}

/**
 * Where the page's events come from, how a batch of flags is sent, and what is told when more of
 * the list's anchors are drawn (`drawn`); before anything is asked.
 */
export function connectReading(options: {
  events: () => WpEvent[]
  send: (ids: string[], flag: Flag) => void
  drawn?: () => void
}) {
  getEvents = options.events
  send = options.send
  onDrawn = options.drawn ?? (() => {})
  cache = null
}

export function trackReading() {
  new MutationObserver(() => {
    observeMessages()
    anchorsDrawn()
  }).observe(document.body, { childList: true, subtree: true })
  document.addEventListener('visibilitychange', readVisible)
  observeMessages()
}

/** After the events or the list changed: messages that came since may already be on screen. */
export const messagesChanged = () => observeMessages()
