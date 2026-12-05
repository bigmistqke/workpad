// An agent shows the reader a place on the page (`workpad scroll <page> <where>`): the live
// channel says where, and the page goes there. `where` is, in this order: a heading whose text it
// is (or, failing that, contains), a form of that name, an element with that id, or the first text
// that contains it. A <details> around it opens; it is scrolled to just below the header and the
// titles of open details that stick above it, and lit up a moment, so the eye finds it.
//
// A link does the same with its hash: `<page>#<id>` opens the page at the element with that id
// (src/anchors.ts: a heading by its slug, `#form:logger`, `#chat:notes`, `#tab:intro`,
// `#details:…`, `#message:<id>`), and what hides it shows it (wp-reveal: a step not showing, a
// closed details, a finished question's chat: page/waiting.ts, a docked chat's message:
// page/dock.ts). Something drawn after the page (a chat's messages) is waited for a moment. The page's own hashes (`#wp-waiting`) are left to theirs.

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

export function findTarget(root: ParentNode, where: string): HTMLElement | null {
  // an anchor, as a link would name it (`form:logger`)
  const exact = document.getElementById(where.trim())
  if (exact && root.contains(exact)) return exact
  const want = norm(where)
  const headings = [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, summary')]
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
    return el && root.contains(el) ? el : null
  }
  if (goTo(find())) return
  const seen = new MutationObserver(() => {
    if (goTo(find())) seen.disconnect()
  })
  seen.observe(root as Node, { childList: true, subtree: true })
  setTimeout(() => seen.disconnect(), LATE)
}

export function scrollToTarget(root: ParentNode, where: string): boolean {
  return goTo(findTarget(root, where))
}

/**
 * What hides `target` shows it (a step not showing, a finished question's chat): told by an event from
 * it, which bubbles. What to land on: `target`, or what shows it instead, said in the event's detail
 * (`land`: a docked chat's message drawn in its panel, page/dock.ts).
 */
export function reveal(target: HTMLElement): HTMLElement {
  const detail: { land?: HTMLElement } = {}
  target.dispatchEvent(new CustomEvent('wp-reveal', { bubbles: true, detail }))
  return detail.land ?? target
}

function goTo(found: HTMLElement | null): boolean {
  if (!found) return false
  const target = reveal(found)
  // a <details> around it opens (a summary's own details stays as it is)
  for (
    let d = (target.tagName === 'SUMMARY' ? target.parentElement?.parentElement : target)?.closest('details');
    d;
    d = d.parentElement?.closest('details')
  )
    d.open = true
  requestAnimationFrame(() => land(target))
  return true
}

/**
 * Bring `target` to the top of the view (a chat window that fits: to its middle) and light it up a moment: what a link, `workpad scroll` and
 * the page's toasts (unread, new) land on, the same way. Its start is what is read first: just
 * below the header and the titles of the open details around it, which stick. The browser scrolls
 * it into view first (a box around it that scrolls, a code block's, included); the page is then
 * set below the header. At once, not animated: the reader asked to be there.
 */
export function land(target: HTMLElement) {
  // said first, so what keeps the page still can let go (a chat in focus locks it, and takes itself
  // out of focus for a target outside it: plugins/chat/client.tsx)
  target.dispatchEvent(new CustomEvent('wp-land', { bubbles: true }))
  // in the docked chat's panel (page/dock.ts): at the top of the panel's messages, the page left
  // where it is
  const scroller = target.closest('.wp-chat-panel') && target.closest<HTMLElement>('.wp-chat-panel-body > *')
  if (scroller) {
    scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8
    return flash(target)
  }
  target.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' })
  let offset = (document.querySelector<HTMLElement>('.wp-nav')?.getBoundingClientRect().height ?? 0) + 12
  for (let d = target.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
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
    top = Math.min(atTop, scrollY + box.top - offset - (room - box.height) / 2)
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
