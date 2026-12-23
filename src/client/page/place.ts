/**
 * Keeps the reader's place on screen steady while the page changes around it.
 *
 * The reader's place stays where it is on screen, whatever changes around it: a page update, a chat
 * message drawn by its island above them, a block's markdown or diagram drawn after it showed. The
 * place is one element: the field the reader is typing in, if any, else the innermost element at the
 * middle of the view (below the header), where the reader reads: a change between the top of the view
 * and there moves the top instead, never what they are reading. Whenever anything on the page changes or resizes and it moved
 * without the reader scrolling, the page scrolls by as much. The reader's own scrolling sets the
 * new place. At the very top of the page there is no place to keep: what comes in above shows.
 *
 * What the reader is on comes before the top of the view: the field they type in, or the control
 * they last used (a radio they clicked in the form they answer, which WebKit doesn't focus), while
 * it is in view. Otherwise a form answered above them would be the place, and what changes in it (a
 * reply in its chat, it folding) would move the form they are in.
 *
 * This is the browser's scroll anchoring, done by the page: WebKit has none, and Chromium's loses its
 * anchor when an update replaces elements, so the browser's own is turned off to keep the two from
 * both correcting. A page update replaces the blocks it changed; the place in one is found again in
 * its new render, by where it was in the block (see `beforeUpdate`).
 */

import { signature } from './fresh'
import { LATE, PLACE_KEY, reloaded } from '../scroll'
import { moveScroll, traceKept } from '../trace.ts'

type Sigs = string[]
interface Place {
  el: Element
  top: number
  /** where the page was scrolled to then: scrolled since, by the reader, before its scroll event */
  scrolled: number
  /** how far the boxes around it are scrolled: a change is one scrolling inside the page, not the page's layout */
  inner: number
  /**
   * The elements around it up to its block, and where each was: should something take the place
   * out of the page (an island that draws its content again), the nearest one still there is held
   * instead, so what moved with it is put back all the same
   */
  around: { el: Element; top: number }[]
}

let main: HTMLElement
let place: Place | null = null
/** The control of the page the reader last clicked or changed. */
let used: Element | null = null

const typing = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement &&
  el.matches(
    'input:not([type=radio], [type=checkbox], [type=button], [type=submit]), textarea, select, [contenteditable]',
  )

/** Laid out: not inside a closed <details> or otherwise not drawn. */
const shown = (el: Element) => el.isConnected && el.getClientRects().length > 0

/** The top of the view, below the header (which sticks there). */
function viewTop() {
  return Math.max(0, document.querySelector('.wp-nav')?.getBoundingClientRect().bottom ?? 0)
}

/** A sticky title (an open details' summary) stays at the top while what is under it moves: never the place. */
const stuck = (el: Element) => {
  const position = getComputedStyle(el).position
  return position === 'sticky' || position === 'fixed'
}

/** The middle of the view, below the header: where the reader reads. */
const viewMiddle = () => (viewTop() + innerHeight) / 2

/** The innermost element at height `y` of the view: the first one reaching below it, and inside it, the same. */
function atLine(y: number): Element | null {
  let found: Element | null = null
  for (let parent: Element = main; ;) {
    const next = [...parent.children].find(c => {
      if (stuck(c)) return false
      const r = c.getBoundingClientRect()
      return r.height > 0 && r.bottom > y
    })
    if (!next) return found
    found = next
    // starts below the line already (the line is in a gap): the first thing after it
    if (next.getBoundingClientRect().top >= y) return found
    parent = next
  }
}

/** The elements around `el` in the page's content, innermost first, and where each is now. */
function aroundOf(el: Element) {
  const around: Place['around'] = []
  for (let at = el.parentElement; at && at !== main && main.contains(at); at = at.parentElement)
    around.push({ el: at, top: at.getBoundingClientRect().top })
  return around
}

/** How far the boxes around `el` (a chat's messages, say), up to the page, are scrolled, together. */
function innerScroll(el: Element) {
  let sum = 0
  for (let at = el.parentElement; at && at !== main; at = at.parentElement) sum += at.scrollTop
  return sum
}

const placeAt = (el: Element, top = el.getBoundingClientRect().top): Place => ({
  el,
  top,
  scrolled: scrollY,
  inner: innerScroll(el),
  around: aroundOf(el),
})

/** In view, below the header: some of it between the top of the view and its bottom. */
function inView(el: Element) {
  const r = el.getBoundingClientRect()
  return r.bottom > viewTop() && r.top < innerHeight
}

/**
 * What the reader is on: the field they type in, else the control they last used, each while in
 * view. Scrolled away from it (a chat box keeps the focus), they read elsewhere: the middle then.
 */
function onNow(): Element | null {
  const focused = document.activeElement
  if (typing(focused) && shown(focused) && inView(focused)) return focused
  for (const el of [focused, used])
    if (el instanceof HTMLElement && el !== document.body && main.contains(el) && shown(el) && inView(el)) return el
  return null
}

/**
 * The box around `el` that holds more than it shows (a chat's messages): what moves inside it, as
 * messages come in or are read, is not the page's layout, so the box is the place, not what is in it.
 * A box that scrolls is that box before it is full too: a stretched chat whose messages are still
 * being drawn moves them inside itself, which no scroll of the page puts back.
 */
function boxAround(el: Element) {
  for (let at = el.parentElement; at && at !== main; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return at
    if (overflow !== 'visible' && at.scrollHeight > at.clientHeight + 1) return at
  }
  return el
}

function pick() {
  const el = onNow() ?? (scrollY > 0 ? atLine(viewMiddle()) : null)
  place = el ? placeAt(el === document.activeElement || el === used ? el : boxAround(el)) : null
}

/** Folded: what it held is hidden, its bar shows (a closed fold, a finished question folded to its box). */
const folded = (el: Element) => (el instanceof HTMLDetailsElement && !el.open) || el.matches('form[data-wp-folded]')

/** Put the place back where it was on screen, if it moved; then it is where it is. */
function keep() {
  // the reader scrolled the page, or a box in it: the place now, not something to put back
  if (!place || place.scrolled !== scrollY || innerScroll(place.el) !== place.inner) return pick()
  if (!shown(place.el)) {
    // gone from the page (drawn again), or hidden: the nearest element around it that is shown, put
    // back where it was. Gone, a place afresh. Hidden, it is still the place: hidden for a moment
    // (a finished question unfolded while the page draws it again, then folded) it shows again
    // where it was; a place picked meanwhile would be one in a layout that is about to change
    const held = place.around.find(a => a.el.isConnected && shown(a.el))
    if (held) {
      // folded away (a form the reader read in folds or settles): the fold takes the place's spot,
      // where they were reading, rather than its own top, which for a long form was far above the view
      const top = folded(held.el) ? Math.max(viewTop(), place.top) : held.top
      const moved = held.el.getBoundingClientRect().top - top
      if (Math.abs(moved) >= 1)
        moveScroll(window, moved, 'place.keep', `place hidden; around it moved ${Math.round(moved)}px`, held.el)
    }
    if (!place.el.isConnected) return pick()
    place.scrolled = scrollY
    return
  }
  const moved = place.el.getBoundingClientRect().top - place.top
  // moves of less than a pixel left be, but not forgotten: they would add up
  if (Math.abs(moved) >= 1) {
    moveScroll(window, moved, 'place.keep', `place moved ${Math.round(moved)}px`, place.el)
    place.scrolled = scrollY
    // the page can't scroll that far (its end): where it is is the place now
    const now = place.el.getBoundingClientRect().top
    if (Math.abs(now - place.top) >= 1) place.top = now
  }
  // what is around it may have moved apart from it: where each is now
  place.around = aroundOf(place.el)
}

/** The top-level block an element is in, and the way down to it: the index of each child taken. */
function pathOf(el: Element) {
  const path: number[] = []
  let at = el
  while (at.parentElement && at.parentElement !== main) {
    path.unshift([...at.parentElement.children].indexOf(at))
    at = at.parentElement
  }
  return at.parentElement === main ? { block: [...main.children].indexOf(at), path } : null
}

/** Which of the blocks with its signature block `i` is. */
const nthOf = (sigs: Sigs, i: number) => sigs.slice(0, i).filter(s => s === sigs[i]).length
/** The index of the `nth` block with signature `sig`, or -1. */
function indexOf(sigs: Sigs, sig: string, nth: number) {
  let seen = 0
  return sigs.findIndex(s => s === sig && seen++ === nth)
}

/**
 * Before a page update that turns blocks with signatures `from` into `to`: note the place, and how to
 * find it if the update replaces it. Call what it returns once the update is in.
 */
/** Set by trackPlace: the server changed the page, keep the place for a while (see there). */
let serverChanged = () => {}

export function beforeUpdate(from: Sigs, to: Sigs): () => void {
  serverChanged()
  // a focused element the update takes (a button clicked, a field) stays where it is too, while in
  // view: scrolled away from it, the reader reads elsewhere (the focus stays long after)
  const focused = document.activeElement
  if (focused instanceof HTMLElement && focused !== document.body && main.contains(focused) && shown(focused) && inView(focused))
    place = placeAt(focused)
  else pick()
  const before = place
  const at = before && main.contains(before.el) ? pathOf(before.el) : null
  const blockTop = at ? main.children[at.block].getBoundingClientRect().top : 0
  return () => {
    if (!before) return pick()
    if (before.el.isConnected) {
      place = before
      return keep()
    }
    // replaced, the field with the focus: the one it went to
    const now = document.activeElement
    if (before.el === focused && now instanceof HTMLElement && now !== document.body && main.contains(now)) {
      place = { ...placeAt(now, before.top), scrolled: before.scrolled }
      return keep()
    }
    if (!at) return pick()
    // its block, in the new render: the same block if the update kept it, else the block in its
    // place, counted from the kept block before it
    const keptTo = new Set(to)
    let block = keptTo.has(from[at.block]) ? indexOf(to, from[at.block], nthOf(from, at.block)) : -1
    if (block < 0) {
      let prev = at.block - 1
      while (prev >= 0 && !keptTo.has(from[prev])) prev--
      const base = prev < 0 ? -1 : indexOf(to, from[prev], nthOf(from, prev))
      if (prev < 0 || base >= 0) block = base + (at.block - prev)
    }
    const el = main.children[block]
    if (!el) return pick()
    // down the same way, as far as it goes
    let target: Element = el
    let whole = true
    for (const i of at.path) {
      const child = target.children[i]
      if (!child) {
        whole = false
        break
      }
      target = child
    }
    // the way down may lead elsewhere in the new render: into a block the page draws more into once
    // it is in (a finished question's box, put in front of what the server sent), it ends on a part
    // that is not shown. The block is the place then: its top stays as it folds and unfolds
    place = { ...(whole && shown(target) ? placeAt(target, before.top) : placeAt(el, blockTop)), scrolled: before.scrolled }
    keep()
  }
}

/**
 * Across a reload (the reader's, or the page's own when its code changed): where the reader was is
 * noted as the page goes, and found again as it comes back, before its chats are drawn, then kept
 * while they are. The browser's own restore would land in a page whose chats are still empty, and
 * a link's anchor in the address would send it to that instead (scroll.ts leaves it, on a reload).
 */
interface Saved {
  sig: string
  nth: number
  block: number
  path: number[]
  top: number
  /** the chat whose box the reader was typing in, and where the box was */
  chat?: string
  boxTop?: number
}

function save() {
  pick()
  if (!place || !main.contains(place.el)) return sessionStorage.removeItem(PLACE_KEY)
  const at = pathOf(place.el)
  if (!at) return sessionStorage.removeItem(PLACE_KEY)
  const blocks = [...main.children]
  const sig = signature(blocks[at.block])
  const nth = blocks.slice(0, at.block).filter(b => signature(b) === sig).length
  const focused = document.activeElement
  const chat = typing(focused) ? focused.closest<HTMLElement>('.wp-chat-window[data-chat]')?.dataset.chat : undefined
  const boxTop = chat ? focused!.getBoundingClientRect().top : undefined
  const saved: Saved = { sig, nth, block: at.block, path: at.path, top: place.top, chat, boxTop }
  sessionStorage.setItem(PLACE_KEY, JSON.stringify({ page: location.pathname, ...saved }))
  // the browser's own restore would come after ours, into a page whose chats are not drawn yet
  history.scrollRestoration = 'manual'
}

function restore() {
  let saved: (Saved & { page: string }) | null = null
  try {
    saved = JSON.parse(sessionStorage.getItem(PLACE_KEY) ?? 'null')
  } catch {
    /* not ours */
  }
  // the anchor in the address waits for it as long as a link's target is waited for (scroll.ts)
  setTimeout(() => sessionStorage.removeItem(PLACE_KEY), LATE + 1000)
  history.scrollRestoration = 'auto'
  if (!saved || !reloaded() || saved.page !== location.pathname) return
  const blocks = [...main.children]
  const same = blocks.filter(b => signature(b) === saved.sig)
  let target: Element | undefined = same[saved.nth] ?? blocks[saved.block]
  if (!target) return
  for (const i of saved.path) {
    const child: Element | undefined = target.children[i]
    if (!child) break
    target = child
  }
  moveScroll(window, target.getBoundingClientRect().top - saved.top, 'place.restore', 'back where it was before the reload', target)
  place = placeAt(target, saved.top)
  keep()
  // the box typed in: the focus back once its chat is drawn, without scrolling to it, and the box
  // where it was: it is the place now, which the messages drawn above it don't move
  if (saved.chat) {
    const box = () =>
      main.querySelector<HTMLElement>(`.wp-chat-window[data-chat="${CSS.escape(saved.chat!)}"] .wp-chat-input textarea`)
    const give = () => {
      const el = box()
      if (!el) return false
      // the content hidden while it is drawn (runtime.ts, data-wp-loading) takes no focus: once shown
      const focus = () => el.focus({ preventScroll: true })
      const root = document.documentElement
      if (!root.hasAttribute('data-wp-loading')) focus()
      else {
        const shown = new MutationObserver(() => {
          if (root.hasAttribute('data-wp-loading')) return
          shown.disconnect()
          focus()
        })
        shown.observe(root, { attributes: true, attributeFilter: ['data-wp-loading'] })
      }
      if (saved.boxTop != null) {
        moveScroll(window, el.getBoundingClientRect().top - saved.boxTop, 'place.restore', 'the box typed in, where it was', el)
        place = placeAt(el, saved.boxTop)
        keep()
      }
      return true
    }
    if (!give()) {
      const seen = new MutationObserver(() => give() && seen.disconnect())
      seen.observe(main, { childList: true, subtree: true })
      setTimeout(() => seen.disconnect(), 3000)
    }
  }
}

export function trackPlace(root: HTMLElement) {
  main = root
  traceKept(() => place?.el ?? null)
  document.documentElement.style.overflowAnchor = 'none'
  addEventListener('pagehide', save)
  // the reader scrolled: the place now. The page's own scrolling, to keep it, is not the reader's:
  // its scroll event comes later, when more can have moved, which is kept as well (see `keep`)
  addEventListener('scroll', keep, { passive: true })
  // typed somewhere else, a control used, or resized: the place now
  addEventListener('resize', pick)
  const use = (e: Event) => {
    const el = e.target instanceof Element ? e.target.closest('input, button, select, textarea, label, summary') : null
    if (!el || !main.contains(el)) return
    // a label stands for its control, unless the control is not drawn (a styled one)
    used = el instanceof HTMLLabelElement && el.control && shown(el.control) ? el.control : el
    pick()
  }
  document.addEventListener('click', use, true)
  document.addEventListener('change', use, true)
  document.addEventListener('focusin', pick)
  document.addEventListener('focusout', () => queueMicrotask(pick))
  // Only what the server changes is kept from moving the reader's place: a page update (the morph,
  // beforeUpdate), what the live channel brings (a chat's new message, a read), and what loads.
  // What the reader does themselves (folds a window, opens a details) changes
  // what is below what they pressed, and moves the page as it naturally would.
  // From the server's change (`wp-server-change`, runtime.ts): before it is drawn, the place back
  // where it was, and for a few frames after, as what changed can lay out again later (a
  // transition, a module that draws once it loaded)
  // (a while in time, not in frames: a tab not shown draws no frames, and its while would never end)
  const WHILE = 500
  let until = 0
  let frame = 0
  // and all the while the page is drawn hidden on its first load (runtime.ts, data-wp-loading): its
  // chats and boxes come in above the place brought back from before a reload
  const following = () => performance.now() < until || document.documentElement.hasAttribute('data-wp-loading')
  const follow = () => {
    keep()
    frame = following() ? requestAnimationFrame(follow) : 0
  }
  const changed = () => {
    keep()
    until = performance.now() + WHILE
    if (!frame) frame = requestAnimationFrame(follow)
  }
  serverChanged = changed
  document.addEventListener('wp-server-change', changed)
  // within that while, the page's changes are kept as they come
  new MutationObserver(() => {
    if (following()) keep()
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  })
  // what resizes without a change to the page: a stylesheet, an image or a font that loaded. Not a
  // ResizeObserver on the page: as an ancestor of the plugins' own, it would miss the sizes they
  // change in theirs, and WebKit reports a loop
  document.addEventListener('load', changed, true)
  document.fonts?.addEventListener('loadingdone', changed)
  pick()
  restore()
  if (following()) frame = requestAnimationFrame(follow)
}
