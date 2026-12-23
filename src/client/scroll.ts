/**
 * Goes to places on the page (`workpad scroll`, links, jumps), through every box that scrolls them.
 *
 * An agent shows the reader a place on the page (`workpad scroll <page> <where>`): the live
 * channel says where, and the page goes there. `where` is, in this order: a heading whose text it
 * is (or, failing that, contains), a form of that name, an element with that id, or the first text
 * that contains it. A <details> around it opens; it is scrolled to just below the header and the
 * titles of open details that stick above it, and lit up a moment, so the eye finds it.
 *
 * A link does the same with its hash: `<page>#<id>` opens the page at the element with that id
 * (src/anchors.ts: a heading by its slug, `#form:logger`, `#chat:notes`, `#tab:intro`,
 * `#details:…`, `#message:<id>`; in a slot beside the content, a comment's thread `#comment:<id>`),
 * and what hides it shows it (`unhide`). What a plugin hides is
 * hidden until found (`hidden="until-found"`) where it can be: the browser itself shows it for
 * Find-in-page and a #fragment, and `unhide` the same way, both telling its owner by `beforematch`.
 * The rest is told by `wp-reveal`: a closed details (a window folded to its bar is one:
 * page/window.ts), a finished question's chat (page/waiting.ts). What is in the top layer (an open
 * popover: the docked chat, plugins/dock) is drawn whatever hides its place: only what hides it
 * inside the popover is shown, and it is gone to where it is, the page left still. Something drawn
 * after the page (a chat's messages) is waited for a moment. Ids starting `wp-` are the page's own and left alone.
 */

import { ofPage, untilFound } from './dom.ts'
import { moveScroll, shortSelector } from './trace.ts'

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()


export function findTarget(root: ParentNode, where: string): HTMLElement | null {
  // an anchor, as a link would name it (`form:logger`)
  const exact = document.getElementById(where.trim())
  if (exact && ofPage(root, exact)) return exact
  const want = norm(where)
  // not a window's bar, which is the summary of its fold (page/window.ts): no heading of the page
  const headings = [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, summary:not(.wp-fold > *)')]
  const heading =
    headings.find(h => norm(h.textContent ?? '') === want) ??
    headings.find(h => norm(h.textContent ?? '').includes(want))
  if (heading) return heading
  const byName = [...root.querySelectorAll<HTMLElement>('form[name]')].find(
    f => f.getAttribute('name') === where.trim(),
  )
  if (byName) return byName
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (norm(n.textContent ?? '').includes(want) && n.parentElement && !n.parentElement.closest('script, style'))
      return n.parentElement
  }
  return null
}

/** How long a link's target is waited for when the page doesn't have it yet (a chat's messages, drawn after it). */
export const LATE = 3000

/** Where the reader was, noted as the page goes, for after a reload (page/place.ts). */
export const PLACE_KEY = 'wp-place'

/**
 * Where the reader was on this page, as noted when it went; kept a few seconds after the reload
 * (page/place.ts), for this module is in two bundles, the page's and the runtime's, that run in
 * either order.
 */
export function placeNoted(): boolean {
  try {
    return (JSON.parse(sessionStorage.getItem(PLACE_KEY) ?? 'null') as { page?: string } | null)?.page === location.pathname
  } catch {
    return false
  }
}

/** This page was loaded again: the reader's reload, or its own when its code changed. */
export const reloaded = () =>
  (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload'

/**
 * Go to the element the location's hash names (src/anchors.ts), now or once it is drawn. Not on a
 * reload that noted where the reader was: there, not at the link they came by long ago.
 */
export function scrollToAnchor(root: ParentNode, onLoad = false) {
  if (onLoad && reloaded() && placeNoted()) return
  let id: string
  try {
    id = decodeURIComponent(location.hash.slice(1))
  } catch {
    return
  }
  if (!id.trim() || id.startsWith('wp-')) return
  const anchor = () => {
    const el = document.getElementById(id)
    return el && ofPage(root, el) ? el : null
  }
  // a chat (`chat:<name>`: a page's block, a form's island) once its window is drawn in it: gone to
  // before, it is an empty box
  const find = () => {
    const el = anchor()
    return el && id.startsWith('chat:') && !el.closest('.wp-chat-window') && !el.querySelector('.wp-chat-window') ? null : el
  }
  if (toFound(find(), find)) return
  let gone = false
  const seen = new MutationObserver(() => {
    if (toFound(find(), find)) {
      gone = true
      seen.disconnect()
    }
  })
  // the page's slots too, which are beside its content
  seen.observe(document.body, { childList: true, subtree: true })
  setTimeout(() => {
    seen.disconnect()
    // a chat whose window didn't come: its block all the same
    if (!gone) toFound(anchor())
  }, LATE)
}

export function scrollToTarget(root: ParentNode, where: string): boolean {
  return toFound(findTarget(root, where))
}

/**
 * What hides `target` shows it. A part hidden until found (`hidden="until-found"`: a tab not showing)
 * is shown as the browser shows it for Find-in-page or a link's #fragment: `beforematch` is fired at
 * each, the innermost first, so its owner can show it its own way, and its `hidden` goes. What hides
 * it otherwise (a folded window, a finished question, tabs of the same height) is told by `wp-reveal`
 * from it, which bubbles; so is what can say where to
 * go instead, in the event's detail (`to`: a comment's badge in the margin, plugins/comments). In an
 * open popover (the docked chat, plugins/dock), only what is inside it: what hides its place outside
 * doesn't hide it, and stays as it is.
 */
export function unhide(target: HTMLElement): HTMLElement {
  const top = target.closest<HTMLElement>(':popover-open')
  const hiding: HTMLElement[] = []
  for (let el: HTMLElement | null = target; el && el !== top?.parentElement; el = el.parentElement)
    if (untilFound(el)) hiding.push(el)
  for (const el of hiding) {
    el.dispatchEvent(new Event('beforematch', { bubbles: true }))
    el.removeAttribute('hidden')
  }
  const detail: { to?: HTMLElement } = {}
  const stop = (e: Event) => e.stopPropagation()
  top?.addEventListener('wp-reveal', stop)
  target.dispatchEvent(new CustomEvent('wp-reveal', { bubbles: true, detail }))
  top?.removeEventListener('wp-reveal', stop)
  // what folds inside the popover (a task list's chat, in its docked window) unfolds, as anywhere
  if (top) target.dispatchEvent(new CustomEvent('wp-reveal-in', { bubbles: true, detail: { within: top } }))
  return detail.to ?? target
}

/**
 * A place found by a link or `workpad scroll`: gone to, once the page has laid out what showed it.
 * What a plugin draws can be drawn again before that (a comment's badge, with every redraw of the
 * margin): the place is looked up again then, for the one found is gone from the page and tells nobody.
 */
function toFound(found: HTMLElement | null, again?: () => HTMLElement | null): boolean {
  if (!found) return false
  requestAnimationFrame(() => jumpTo(found.isConnected ? found : (again?.() ?? found)))
  return true
}

/**
 * The one way to go to a place on the page: a link, `workpad scroll`, the bar's pills, the outline,
 * the page's toasts and the plugins' (`api.jumpTo`). What hides `el` shows it (`unhide`, and a
 * <details> around it opens: a summary's own stays as it is); it is brought to the top of the view
 * in every box around it that scrolls, the page last (`reveal`; a chat window that fits: to its
 * middle), and lit up a moment. Its start is what is read first: just below what sticks over it (the
 * header, the titles of the open details around it, a window's bar). In an open popover (the docked
 * chat) only what scrolls in it moves, the page left still. At once, not animated: the reader asked
 * to be there.
 */
export function jumpTo(el: HTMLElement) {
  const target = unhide(el)
  // in an open popover (the docked chat): the details inside it only
  const lifted = target.closest<HTMLElement>(':popover-open')
  for (
    let d = (target.tagName === 'SUMMARY' ? target.parentElement?.parentElement : target)?.closest('details');
    d && (!lifted || lifted.contains(d));
    d = d.parentElement?.closest('details')
  )
    d.open = true
  // a chat window (or a message in one): its middle in the view's, so the page around it, the
  // context it talks about, shows too. A link to a chat (`#chat:notes`) names the block around its
  // window (a page's chat block, a form's chat island)
  const win = lifted
    ? null
    : (target.closest<HTMLElement>('.wp-chat-window') ??
      (target.id.startsWith('chat:') ? target.querySelector<HTMLElement>('.wp-chat-window') : null))
  if (!win) {
    reveal(target, { align: 'start', margin: lifted ? 8 : 12 })
    return flash(target)
  }
  const bar = win.querySelector<HTMLElement>(':scope > .wp-window-bar')
  if (win.contains(target) && target !== win && !bar?.contains(target)) {
    // a message in it: at the top of what scrolls it (its messages, or the page below the chat's
    // bar, which sticks), then the window in the middle where it fits
    reveal(target, { align: 'start', margin: 12 })
    reveal(win, { align: ({ fits }) => (fits ? 'center' : 'nearest'), margin: 12 })
    return flash(target)
  }
  // the chat itself: in the middle where it fits, else its end, the newest messages and the box to
  // write in, at the view's bottom, above the bar; and kept so while its messages are still being
  // drawn (they come after its window, which may be drawn again)
  const id = target.id
  reveal(
    () =>
      (document.getElementById(id) ?? target).querySelector<HTMLElement>('.wp-chat-window') ??
      target.closest<HTMLElement>('.wp-chat-window'),
    { align: ({ fits }) => (fits ? 'center' : 'end'), margin: 12, follow: true },
  )
  flash(target)
}

/** Where an element lands in the view of a box that scrolls it. */
export type Align = 'start' | 'center' | 'end' | 'nearest'

/** A stretch of the screen, top to bottom, in px from the top of the view. */
export interface Span {
  top: number
  bottom: number
}

/** A box that scrolls, as `reveal` walks it: plain, so the walk can be tried without a page. */
export interface RevealBox {
  /** Where its view is on the screen. */
  view(): Span
  /** How much of its view's top and bottom is covered for the element (what sticks there). */
  covered(): Span
  /** Scrolled down by `by` px (up if less than 0); how far it went, for it stops at its ends. */
  scrollBy(by: number): number
}

export interface RevealOptions {
  /** Where it lands in each box's view (default `start`); per box, by whether it fits in what that
   *  box shows and how deep the box is (0: the innermost that scrolls). */
  align?: Align | ((box: { fits: boolean; depth: number }) => Align)
  /** Room kept between it and what covers a box's edge, in px (default 8). */
  margin?: number
  /** Boxes that clip without a scrollbar (`overflow: hidden`, which code can scroll: a chat's
   *  glimpse box) scroll too. */
  hidden?: boolean
  /** Kept in place while what is around it still grows or loads: until the reader scrolls (the
   *  wheel, a touch, a key, a click) or this many ms (`true`: LATE) have gone. */
  follow?: boolean | number
  /** Who scrolls, as the scroll trace records it (trace.ts; default `scroll.jumpTo`). */
  who?: string
}

/** How far a box scrolls to bring `el` where `align` says in `area`, what it shows uncovered. */
export function alignBy(area: Span, el: Span, align: Align): number {
  const start = el.top - area.top
  const end = el.bottom - area.bottom
  if (align === 'start') return start
  if (align === 'end') return end
  if (align === 'center') return (start + end) / 2
  // nearest: as the browser's scrollIntoView. In it, nothing; over both edges, nothing either; else
  // to the edge it is over, or the other where it is taller than the view
  const taller = el.bottom - el.top > area.bottom - area.top
  if (start >= 0 && end <= 0) return 0
  if (start < 0 && end > 0) return 0
  if (start < 0) return taller ? end : start
  return taller ? start : end
}

/**
 * The walk itself: each box from the element outwards, scrolled to bring it where `align` says in
 * what the box shows uncovered; the next one out then brings what that box shows of it into its own
 * view (with what covers the box's edge above and below it, so a sticky head stays with it).
 */
export function revealIn(
  boxes: RevealBox[],
  el: Span,
  align: (box: { fits: boolean; depth: number }) => Align,
  margin = 8,
) {
  let span = el
  boxes.forEach((box, depth) => {
    const view = box.view()
    const covered = box.covered()
    const area = { top: view.top + covered.top + margin, bottom: view.bottom - covered.bottom - margin }
    const fits = span.bottom - span.top <= area.bottom - area.top
    const moved = box.scrollBy(alignBy(area, span, align({ fits, depth })))
    span = {
      top: Math.max(view.top, span.top - moved - covered.top - margin),
      bottom: Math.min(view.bottom, span.bottom - moved + covered.bottom + margin),
    }
  })
}

/**
 * Bring `el` into view in every box around it that scrolls, from the innermost out to the page: a
 * box scrolls when its `overflow-y` is `auto` or `scroll` (`hidden` too, asked: `options.hidden`)
 * and it has more than it shows. In each it lands where `align` says, below what sticks to the
 * box's top (a details' title, a window's bar, the page's header) and above what sticks to its
 * bottom (the page's bar). A box in the top layer or fixed (an open popover, a modal) is where it
 * is whatever the page does: the walk ends there, the page left still. At once, never animated.
 * `el` may be a function, asked again on each pass of `follow`, for one drawn again. Returns what
 * stops the following.
 */
export function reveal(el: HTMLElement | (() => HTMLElement | null), options: RevealOptions = {}): () => void {
  const find = typeof el === 'function' ? el : () => el
  const { align = 'start', margin = 8, hidden = false, follow = false, who = 'scroll.jumpTo' } = options
  const alignFor = typeof align === 'function' ? align : () => align
  let seen: Element | null = null
  let passes = 0
  const watch = follow ? new ResizeObserver(() => pass()) : null
  const pass = () => {
    const target = find()
    if (!target?.isConnected) return
    const r = target.getBoundingClientRect()
    const why = `${passes++ ? 'following' : 'to'} ${shortSelector(target)}`
    revealIn(boxesOf(target, hidden, who, why), { top: r.top, bottom: r.bottom }, alignFor, margin)
    // following: what grows around it is in a box it is in, the page's too, and the box's size
    // doesn't change with it (it scrolls more): what is next to it and to every box around it
    if (watch && target !== seen) {
      seen = target
      watch.disconnect()
      for (let a: Element | null = target; a; a = a.parentElement) {
        watch.observe(a)
        for (const sibling of a.parentElement?.children ?? []) if (sibling !== a) watch.observe(sibling)
      }
    }
  }
  pass()
  if (!watch) return () => {}
  const stop = () => {
    watch.disconnect()
    clearTimeout(timer)
    for (const type of READER) removeEventListener(type, stop, true)
  }
  for (const type of READER) addEventListener(type, stop, { capture: true, passive: true })
  const timer = setTimeout(stop, typeof follow === 'number' ? follow : LATE)
  return stop
}

/** What the reader does to move on: what is followed is theirs to leave from then on. */
const READER = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const

/** The boxes that scroll `el`, innermost first, the page last unless a box above it is fixed. */
function boxesOf(el: HTMLElement, hidden: boolean, who: string, why: string): RevealBox[] {
  const boxes: RevealBox[] = []
  const root = document.documentElement
  let from: Element = el
  for (let b = el.parentElement; b && b !== document.body && b !== root; b = b.parentElement) {
    const style = getComputedStyle(b)
    const y = style.overflowY
    if ((y === 'auto' || y === 'scroll' || (hidden && y === 'hidden')) && b.scrollHeight > b.clientHeight) {
      boxes.push(boxOf(b, el, from, who, why))
      from = b
    }
    if (style.position === 'fixed' || b.matches(':popover-open, dialog:modal')) return boxes
  }
  const start = from
  boxes.push({
    view: () => ({ top: 0, bottom: root.clientHeight }),
    covered: () => {
      const c = stuck(start, null)
      // the page's header, and its bar at the bottom, over the page
      const nav = document.querySelector<HTMLElement>('.wp-nav')?.getBoundingClientRect()
      if (nav) c.top = Math.max(c.top, nav.height)
      const bar = document.querySelector<HTMLElement>('#wp-bar')?.getBoundingClientRect()
      if (bar?.height) c.bottom = Math.max(c.bottom, root.clientHeight - bar.top)
      return c
    },
    scrollBy: by => moveScroll(window, { top: scrollY + by, behavior: 'instant' }, who, why),
  })
  return boxes
}

/** A box that scrolls `el`, the walk having come to it from `from` (`el`, or the box inside it). */
function boxOf(box: HTMLElement, el: HTMLElement, from: Element, who: string, why: string): RevealBox {
  return {
    view: () => {
      const top = box.getBoundingClientRect().top + box.clientTop
      return { top, bottom: top + box.clientHeight }
    },
    covered: () => stuck(from, box),
    scrollBy: by => {
      const was = box.scrollTop
      // and sideways where it scrolls so (a code block): only as far as shows it
      let left = box.scrollLeft
      if (box.scrollWidth > box.clientWidth) {
        const r = el.getBoundingClientRect()
        const l = box.getBoundingClientRect().left + box.clientLeft
        left += alignBy({ top: l, bottom: l + box.clientWidth }, { top: r.left, bottom: r.right }, 'nearest')
      }
      return moveScroll(box, { top: was + by, left, behavior: 'instant' }, who, why)
    },
  }
}

/**
 * What sticks over `from` in the box that scrolls it (`to`; null: the page): the sticky children
 * of each box around it up to there, those before it at the top (by their `top`), those after it at
 * the bottom. How far each covers the view's edge: where it sticks and its height.
 */
function stuck(from: Element, to: Element | null): Span {
  const c = { top: 0, bottom: 0 }
  for (let child = from, a = from.parentElement; a; child = a, a = a.parentElement) {
    let before = true
    for (let s = a.firstElementChild; s; s = s.nextElementSibling) {
      if (s === child) {
        before = false
        continue
      }
      const style = getComputedStyle(s)
      if (style.position !== 'sticky') continue
      const h = s.getBoundingClientRect().height
      if (!h) continue
      if (before && style.top !== 'auto') c.top = Math.max(c.top, parseFloat(style.top) + h)
      if (!before && style.bottom !== 'auto') c.bottom = Math.max(c.bottom, parseFloat(style.bottom) + h)
    }
    if (a === to) break
  }
  return c
}

/** Lit up a moment, so the eye finds it. */
function flash(target: HTMLElement) {
  target.classList.remove('wp-flash')
  void target.offsetWidth
  target.classList.add('wp-flash')
  setTimeout(() => target.classList.remove('wp-flash'), 2000)
}
