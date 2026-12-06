// The agent's messages the reader hasn't read (status.ts: unreadMessages), and reading them: an
// element marked `data-wp-message="<event id>"` (a reply in an open thread, a chat bubble) reads
// its message once it has been mostly in view (most of it on screen, or filling most of the window)
// while the tab is visible. Reads are sent together, a
// moment later, as one `workpad:read` event. A message in a chat no longer on the page is not
// unread: it is kept in the log as a record.
import type { WpEvent } from '../define.ts'
import { READ, unreadMessages } from '../status.ts'

// the event types for the reader, each with the `data` fields it requires
let messages: ReadonlyMap<string, readonly string[]> = new Map()
let getEvents: () => WpEvent[] = () => []
let send: (ids: string[]) => void = () => {}
let chats: () => ReadonlySet<string> | null = () => null
// read here but not in the log yet: they don't count as unread meanwhile
const sending = new Set<string>()

export const unread = (): WpEvent[] => unreadMessages(getEvents(), messages, chats()).filter(e => !sending.has(e.id))

/**
 * The chats the page's content shows, by name: the one under every form and each chat block; null
 * while there is no page content (a folder, raw text), when every chat's messages count.
 */
export function chatsShown(): Set<string> | null {
  const main = document.getElementById('wp-main')
  if (!main) return null
  return new Set(
    [
      ...[...main.querySelectorAll('form[name]')].map(f => f.getAttribute('name')),
      ...[...main.querySelectorAll('[data-chat]')].map(c => c.getAttribute('data-chat')),
    ].filter((name): name is string => !!name),
  )
}

// read, to send in the next batch
const queued = new Set<string>()
let timer = 0
export function markRead(ids: string[]) {
  const open = new Set(unread().map(e => e.id))
  const fresh = ids.filter(id => open.has(id))
  if (!fresh.length) return
  for (const id of fresh) {
    sending.add(id)
    queued.add(id)
  }
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    const batch = [...queued]
    queued.clear()
    if (batch.length) send(batch)
  }, 300)
}

/** Once the log has the reads, they need no holding. */
export function readsArrived(events: WpEvent[]) {
  for (const e of events)
    if (e.type === READ) for (const id of (e.data?.ids as unknown[] | undefined) ?? []) sending.delete(String(id))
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

// what is in view now, read once the tab is visible too
const inView = new Set<string>()
const seen = new IntersectionObserver(
  entries => {
    for (const entry of entries) {
      const id = (entry.target as HTMLElement).dataset.wpMessage!
      if (mostlyInView(entry)) inView.add(id)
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
  const open = new Set(unread().map(e => e.id))
  for (const el of document.querySelectorAll<HTMLElement>('[data-wp-message]')) {
    if (observed.has(el) || !open.has(el.dataset.wpMessage!)) continue
    observed.add(el)
    seen.observe(el)
  }
}

export function trackReading(options: {
  messages: Record<string, string[]>
  events: () => WpEvent[]
  send: (ids: string[]) => void
}) {
  messages = new Map(Object.entries(options.messages))
  getEvents = options.events
  send = options.send
  chats = chatsShown
  new MutationObserver(observeMessages).observe(document.body, { childList: true, subtree: true })
  document.addEventListener('visibilitychange', readVisible)
  observeMessages()
}

/** After the events changed: messages that came since may already be on screen. */
export const messagesChanged = () => observeMessages()
