// An agent shows the reader a place on the page (`workpad scroll <page> <where>`): the live
// channel says where, and the page goes there. `where` is, in this order: a heading whose text it
// is (or, failing that, contains), a form of that name, an element with that id, or the first text
// that contains it. A <details> around it opens; it is scrolled to just below the header and the
// titles of open details that stick above it, and lit up a moment, so the eye finds it.
//
// A link does the same with its hash: `<page>#<id>` opens the page at the element with that id
// (src/anchors.ts: a heading by its slug, `#form:logger`, `#chat:notes`, `#tab:intro`,
// `#details:…`, `#message:<id>`; in a slot beside the content, a comment's thread `#comment:<id>`),
// and what hides it shows it (`reveal`). What a plugin hides is
// hidden until found (`hidden="until-found"`) where it can be: the browser itself shows it for
// Find-in-page and a #fragment, and `reveal` the same way, both telling its owner by `beforematch`.
// The rest is told by `wp-reveal`: a closed details (a window folded to its bar is one:
// page/window.ts), a finished question's chat (page/waiting.ts). What is in the top layer (an open
// popover: the docked chat, plugins/dock) is drawn whatever hides its place: only what hides it
// inside the popover is shown, and it is gone to where it is, the page left still. Something drawn
// after the page (a chat's messages) is waited for a moment. Ids starting `wp-` are the page's own and left alone.

import { untilFound } from './dom'

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Is `el` of the page: in its content (`root`), or in a slot the plugins draw into beside it (a
 * comment's badge, in the margin over the page: plugins/comments), whose anchors a link names too.
 */
const ofPage = (root: ParentNode, el: HTMLElement) => root.contains(el) || !!el.closest('[data-wp-slot]')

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
  const find = () => {
    const el = document.getElementById(id)
    return el && ofPage(root, el) ? el : null
  }
  if (toFound(find(), find)) return
  const seen = new MutationObserver(() => {
    if (toFound(find(), find)) seen.disconnect()
  })
  // the page's slots too, which are beside its content
  seen.observe(document.body, { childList: true, subtree: true })
  setTimeout(() => seen.disconnect(), LATE)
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
export function reveal(target: HTMLElement): HTMLElement {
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
 * the page's toasts and the plugins' (`api.jumpTo`). What hides `el` shows it (`reveal`, and a
 * <details> around it opens: a summary's own stays as it is); `wp-jump` is said from it, so what
 * keeps the page still can let go (a maximized chat locks it, and restores itself for a
 * target outside it: plugins/chat/client.tsx); it is brought to the top of the view (a chat window
 * that fits: to its middle) and lit up a moment. Its start is what is read first: just below the
 * header and the titles of the open details around it, which stick. The browser scrolls it into
 * view first (a box around it that scrolls, a code block's, included); the page is then set below
 * the header. At once, not animated: the reader asked to be there.
 */
export function jumpTo(el: HTMLElement) {
  const target = reveal(el)
  // in an open popover (the docked chat): the details inside it only
  const lifted = target.closest<HTMLElement>(':popover-open')
  for (
    let d = (target.tagName === 'SUMMARY' ? target.parentElement?.parentElement : target)?.closest('details');
    d && (!lifted || lifted.contains(d));
    d = d.parentElement?.closest('details')
  )
    d.open = true
  target.dispatchEvent(new CustomEvent('wp-jump', { bubbles: true }))
  // in an open popover: it is where it is, above the page; what scrolls in it (a docked chat's
  // messages) brings the target to its top, the page left still
  if (lifted) {
    for (let box = target.parentElement; box && lifted.contains(box); box = box.parentElement)
      if (box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY)) {
        box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - 8
        break
      }
    return flash(target)
  }
  target.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' })
  let offset = (document.querySelector<HTMLElement>('.wp-nav')?.getBoundingClientRect().height ?? 0) + 12
  // a window's bar (the summary of its fold, page/window.ts) is not such a title
  for (let d = target.parentElement?.closest('details:not(.wp-fold)'); d; d = d.parentElement?.closest('details:not(.wp-fold)')) {
    const summary = d.querySelector<HTMLElement>(':scope > summary')
    if (summary && summary !== target) offset += summary.getBoundingClientRect().height
  }
  // where its start is just below the header: never further down than that, so what was asked for
  // starts in view
  const atTop = scrollY + target.getBoundingClientRect().top - offset
  // a chat window (or a message in one): its middle in the view's, so the page around it, the
  // context it talks about, shows too; a tall one goes no further than its target's start
  const win = target.closest<HTMLElement>('.wp-chat-window')
  let top = atTop
  if (win) {
    const room = innerHeight - offset - (document.querySelector<HTMLElement>('#wp-bar')?.getBoundingClientRect().height ?? 0)
    const box = win.getBoundingClientRect()
    if (box.height <= room) top = Math.min(atTop, scrollY + box.top - offset - (room - box.height) / 2)
    // one taller than the view (a chat of height=auto, the page scrolling its messages): the target's
    // start at the top, below the chat's bar, which sticks there too
    else if (target !== win && !win.querySelector(':scope > .wp-window-bar')?.contains(target))
      top = atTop - (win.querySelector<HTMLElement>(':scope > .wp-window-bar')?.getBoundingClientRect().height ?? 0)
  }
  scrollTo({ top: Math.max(0, top), behavior: 'instant' })
  flash(target)
}

/** Lit up a moment, so the eye finds it. */
function flash(target: HTMLElement) {
  target.classList.remove('wp-flash')
  void target.offsetWidth
  target.classList.add('wp-flash')
  setTimeout(() => target.classList.remove('wp-flash'), 2000)
}
