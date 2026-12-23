/**
 * The scroll trace: every move of the page's scroll, and of a box's in it, recorded with its cause.
 *
 * Code that scrolls does it through `moveScroll(scroller, move, who, why)`, which scrolls and records
 * the move as claimed. A scroll listener (the window's, and in capture every box's) records each change
 * no `moveScroll` accounted for: the browser's own (its scroll anchoring, a field focused into view, a
 * page grown shorter clamping the scroll), or the reader's while they scroll. Each record says which
 * trigger came last (`markTrigger`: the server changed the page, a message added, a resize, a font, a
 * load, a focus, the reader's input), and how many ms and frames after it the move came.
 *
 * Always recording, into a ring of the last few thousand moves: a push of an object and nothing more,
 * so it costs nothing while nobody looks. The page sends the new records to its server about once a
 * second (`traceTo`, POST /api/wp/trace), which keeps them for `workpad trace`; `?trace=scroll` in the
 * address shows the last moves in the page too (`trace-overlay.ts`).
 *
 * Every bundle of the page (the runtime, the page module, each plugin's) has its own copy of this
 * module: the ring, the listeners and what is known of each scroller live once, on the window.
 */
/** What scrolls: the page (the window), or a box in it. */
export type Scroller = Window | Element

/** A move: by so many px (down; up if less than 0), or to a place (`top`), as `scrollTo` takes it. */
export type Move = number | { by?: number; top?: number; left?: number; behavior?: ScrollBehavior }

/** One move of a scroller, as the trace records it. */
export interface ScrollRecord {
  /** when, in ms since the epoch */
  t: number
  /** the last trigger before it, and when that was (ms since the epoch) */
  trigger: string | null
  triggerT: number | null
  /** ms and frames since that trigger */
  ms: number | null
  frame: number | null
  /** the code that moved it (`place.keep`), or `browser` or `reader` for a move no code claimed */
  who: string
  why: string
  /** `window`, or a short selector of the box (`chat:page .wp-chat-list`) */
  scroller: string
  /** its scroll before and after (null: not known, a box never seen before) */
  from: number | null
  to: number
  /** the scroller's scroll height (the page's, for the window) before and after */
  height: [number, number]
  /** the element whose place a move keeps, and where its top was on screen before and after */
  place?: { el: string; text: string; top: [number, number] }
  claimed: boolean
}

interface Trigger {
  name: string
  t: number
  at: number
  frame: number
}

interface Trace {
  ring: (ScrollRecord | undefined)[]
  /** how many were ever pushed: the newest is at (total - 1) % size */
  total: number
  known: WeakMap<Scroller, { top: number; height: number }>
  /** a smooth move under way: its changes until then are its own */
  smooth: WeakMap<Scroller, number>
  trigger: Trigger | null
  frame: number
  counting: number
  /** when the reader last scrolled themselves (wheel, touch, a key, the scrollbar) */
  readerAt: number
  dragging: boolean
  listeners: Set<(r: ScrollRecord) => void>
  /** the element the page keeps in place (page/place.ts), for the overlay */
  kept: () => Element | null
  /** the page the records are sent for, and where to (traceTo): none, not sent */
  page: string | null
  endpoint: string
  /** this tab, this load: tells it apart from others on the same page in the log */
  tab: string
  /** how many of the pushed records were sent, and the send waiting */
  sent: number
  sendTimer: ReturnType<typeof setTimeout> | 0
}

/** How many moves the ring keeps. */
export const RING = 4000
/** How long after the reader's own scrolling a move no code claimed is theirs, not the browser's. */
const READER_MS = 600
/** How long frames are counted after a trigger. */
const COUNT_MS = 3000
/** The same trigger again within this many ms is the same one (a wheel's steady events, a resize). */
const SAME_MS = 150

const KEY = '__wpScrollTrace'

function trace(): Trace {
  const w = window as unknown as Record<string, Trace | undefined>
  return (w[KEY] ??= create())
}

function create(): Trace {
  const s: Trace = {
    ring: new Array(RING),
    total: 0,
    known: new WeakMap(),
    smooth: new WeakMap(),
    trigger: null,
    frame: 0,
    counting: 0,
    readerAt: -Infinity,
    dragging: false,
    listeners: new Set(),
    kept: () => null,
    page: null,
    endpoint: '',
    tab: Math.random().toString(36).slice(2, 8),
    sent: 0,
    sendTimer: 0,
  }
  queueMicrotask(() => listen(s))
  return s
}

const topOf = (s: Scroller) => (s instanceof Element ? s.scrollTop : scrollY)
const heightOf = (s: Scroller) =>
  s instanceof Element ? s.scrollHeight : document.documentElement.scrollHeight

/** A short name of a box: its tag and id or first class, in the chat it is in. */
export function shortSelector(el: Element): string {
  const own = el.id ? `#${el.id}` : el.classList[0] ? `.${el.classList[0]}` : ''
  const name = `${el.tagName.toLowerCase()}${own}`
  const chat = el.closest<HTMLElement>('[data-chat]')?.dataset.chat
  return chat ? `chat:${chat} ${name}` : name
}

/** A short selector of an element and the text it starts with, to know it again in a record. */
function describe(el: Element) {
  const parts: string[] = []
  for (let at: Element | null = el; at && parts.length < 3 && at !== document.body; at = at.parentElement) {
    if (at.id) {
      parts.unshift(`${at.tagName.toLowerCase()}#${at.id}`)
      break
    }
    const parent = at.parentElement
    const nth = parent ? [...parent.children].indexOf(at) + 1 : 0
    parts.unshift(`${at.tagName.toLowerCase()}${nth > 1 ? `:nth-child(${nth})` : ''}`)
  }
  return { el: parts.join(' > '), text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) }
}

const nameOf = (s: Scroller) => (s instanceof Element ? shortSelector(s) : 'window')

function push(s: Trace, r: Omit<ScrollRecord, 't' | 'trigger' | 'triggerT' | 'ms' | 'frame'>) {
  const t = s.trigger
  const record: ScrollRecord = {
    t: Date.now(),
    trigger: t?.name ?? null,
    triggerT: t?.t ?? null,
    ms: t ? Math.round(performance.now() - t.at) : null,
    frame: t ? s.frame - t.frame : null,
    ...r,
  }
  s.ring[s.total % RING] = record
  s.total++
  for (const fn of s.listeners) fn(record)
  if (s.page && !s.sendTimer) s.sendTimer = setTimeout(send, 1000)
}

/**
 * A change of `scroller` since it was last known (to `now`) that no code claimed: the reader's, while
 * they scroll, else the browser's.
 */
function unclaimed(s: Trace, scroller: Scroller, now: number) {
  const known = s.known.get(scroller)
  const height = heightOf(scroller)
  // a box starts at the top
  const from = known?.top ?? (scroller instanceof Element ? 0 : null)
  s.known.set(scroller, { top: now, height })
  if (from !== null && Math.abs(now - from) < 0.5) return
  if ((s.smooth.get(scroller) ?? 0) > performance.now()) return
  const reader = s.dragging || performance.now() - s.readerAt < READER_MS
  push(s, {
    who: reader ? 'reader' : 'browser',
    why: reader ? 'the reader scrolled' : 'no code claimed it',
    scroller: nameOf(scroller),
    from,
    to: now,
    height: [known?.height ?? height, height],
    claimed: false,
  })
}

/**
 * Scroll `scroller` by `move`, as `who` (`place.keep`) for `why` (`place moved 118px`), and record it.
 * `place`: the element whose place on screen the move keeps, recorded with its top before and after.
 * Returns how far it went (it stops at its ends).
 */
export function moveScroll(scroller: Scroller, move: Move, who: string, why: string, place?: Element): number {
  const s = trace()
  const before = topOf(scroller)
  // what changed since, and no one claimed, first: its scroll event may not have come yet
  unclaimed(s, scroller, before)
  const height = heightOf(scroller)
  const placeBefore = place?.getBoundingClientRect().top
  let smooth = false
  if (typeof move === 'number') {
    if (scroller instanceof Element) scroller.scrollTop += move
    else scrollBy(0, move)
  } else {
    smooth = move.behavior === 'smooth'
    const options: ScrollToOptions = { left: move.left, behavior: move.behavior }
    if (move.by !== undefined) scroller.scrollBy({ ...options, top: move.by })
    else scroller.scrollTo({ ...options, top: move.top })
  }
  const after = topOf(scroller)
  const heightAfter = heightOf(scroller)
  s.known.set(scroller, { top: after, height: heightAfter })
  if (smooth) s.smooth.set(scroller, performance.now() + 1500)
  if (Math.abs(after - before) >= 0.5 || smooth)
    push(s, {
      who,
      why,
      scroller: nameOf(scroller),
      from: before,
      to: smooth && typeof move !== 'number' && move.top !== undefined ? move.top : after,
      height: [height, heightAfter],
      ...(place && { place: { ...describe(place), top: [placeBefore!, place.getBoundingClientRect().top] } }),
      claimed: true,
    })
  return after - before
}

/**
 * Record a move the code made some other way than `moveScroll` (`scrollIntoView`), from `before` (the
 * scroller's scroll before it), as claimed.
 */
export function claimScroll(scroller: Scroller, before: number, who: string, why: string) {
  const s = trace()
  const after = topOf(scroller)
  const known = s.known.get(scroller)
  const height = heightOf(scroller)
  s.known.set(scroller, { top: after, height })
  if (Math.abs(after - before) < 0.5) return
  push(s, {
    who,
    why,
    scroller: nameOf(scroller),
    from: before,
    to: after,
    height: [known?.height ?? height, height],
    claimed: true,
  })
}

/** The boxes that scroll `el`, from it outwards, and where each is scrolled now: for `claimScroll`. */
export function scrolledAround(el: Element): { scroller: Scroller; top: number }[] {
  const out: { scroller: Scroller; top: number }[] = []
  for (let at = el.parentElement; at && at !== document.body && at !== document.documentElement; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight) out.push({ scroller: at, top: at.scrollTop })
  out.push({ scroller: window, top: scrollY })
  return out
}

/** Say what happened that may move the scroll: the moves after it are recorded as following it. */
export function markTrigger(name: string) {
  const s = trace()
  const now = performance.now()
  if (s.trigger?.name === name && now - s.trigger.at < SAME_MS) {
    s.trigger.at = now
    return
  }
  s.trigger = { name, t: Date.now(), at: now, frame: s.frame }
  if (!s.counting) {
    const count = () => {
      s.frame++
      s.counting = s.trigger && performance.now() - s.trigger.at < COUNT_MS ? requestAnimationFrame(count) : 0
    }
    s.counting = requestAnimationFrame(count)
  }
}

/** The element the page keeps in place, asked for by the overlay (page/place.ts gives it). */
export function traceKept(kept: () => Element | null) {
  trace().kept = kept
}

/** The element the page keeps in place now, if any. */
export const keptNow = (): Element | null => trace().kept()

/** The records in the ring, oldest first. */
export function traceRecords(): ScrollRecord[] {
  const s = trace()
  const n = Math.min(s.total, RING)
  const out: ScrollRecord[] = []
  for (let i = s.total - n; i < s.total; i++) out.push(s.ring[i % RING]!)
  return out
}

/** Hear each record as it is made, until the function it gives is called. */
export function onTrace(fn: (r: ScrollRecord) => void): () => void {
  const s = trace()
  s.listeners.add(fn)
  return () => s.listeners.delete(fn)
}

// ---- the triggers and the unclaimed moves --------------------------------------------------------

function listen(s: Trace) {
  s.known.set(window, { top: scrollY, height: document.documentElement.scrollHeight })
  addEventListener(
    'scroll',
    e => {
      const target = e.target
      if (target === document || target === document.documentElement) unclaimed(s, window, scrollY)
      else if (target instanceof Element) unclaimed(s, target, target.scrollTop)
    },
    { capture: true, passive: true },
  )
  document.addEventListener('wp-server-change', () => markTrigger('wp-server-change'))
  addEventListener('resize', () => markTrigger('resize'))
  addEventListener('load', () => markTrigger('load'))
  document.addEventListener(
    'load',
    e => markTrigger(`load ${(e.target as Element)?.tagName?.toLowerCase() ?? ''}`.trim()),
    true,
  )
  document.fonts?.addEventListener('loadingdone', () => markTrigger('font loaded'))
  document.addEventListener('focusin', e => markTrigger(`focus ${shortOf(e.target)}`))
  const reader = (name: string) => () => {
    s.readerAt = performance.now()
    markTrigger(name)
  }
  addEventListener('wheel', reader('reader: wheel'), { capture: true, passive: true })
  addEventListener('touchmove', reader('reader: touch'), { capture: true, passive: true })
  addEventListener(
    'keydown',
    e => {
      // typing is no scrolling; the keys that scroll, outside a field, are
      const field = e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')
      const scrolls = !field && /^(Arrow|Page|Home|End| )/.test(e.key)
      if (scrolls) s.readerAt = performance.now()
      markTrigger(scrolls || e.key === 'Enter' ? `reader: key ${e.key}` : 'reader: typing')
    },
    { capture: true, passive: true },
  )
  addEventListener(
    'pointerdown',
    e => {
      // on a scrollbar: the target is what scrolls (the root, or the box)
      const t = e.target
      if (t === document.documentElement || (t instanceof Element && t.scrollHeight > t.clientHeight && e.offsetX > t.clientWidth))
        s.dragging = true
      markTrigger(`reader: pointer ${shortOf(t)}`)
    },
    { capture: true, passive: true },
  )
  addEventListener(
    'pointerup',
    () => {
      if (s.dragging) s.readerAt = performance.now()
      s.dragging = false
    },
    { capture: true, passive: true },
  )
}

const shortOf = (t: EventTarget | null) => (t instanceof Element ? t.tagName.toLowerCase() : '')

// ---- to the server ------------------------------------------------------------------------------

function batch() {
  const s = trace()
  const fresh = s.total - Math.max(s.sent, s.total - RING)
  if (!s.page || fresh <= 0) return null
  const records = traceRecords().slice(-fresh)
  s.sent = s.total
  return JSON.stringify({ pad: s.page, tab: s.tab, ua: navigator.userAgent, records })
}

function send() {
  trace().sendTimer = 0
  const body = batch()
  if (body)
    fetch(trace().endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(
      () => {},
    )
}

/**
 * Send the records to the server (`endpoint`, its POST /api/wp/trace), for page `page`: the new ones
 * about once a second while moves come, and what is left as the page goes. Once, from the runtime.
 */
export function traceTo(page: string, endpoint: string) {
  const s = trace()
  if (s.page) return
  s.page = page
  s.endpoint = endpoint
  if (s.total) s.sendTimer = setTimeout(send, 1000)
  addEventListener('pagehide', () => {
    const body = batch()
    // declared JSON, as the server takes an open write (src/plugins.ts)
    if (body) navigator.sendBeacon(s.endpoint, new Blob([body], { type: 'application/json' }))
  })
}
