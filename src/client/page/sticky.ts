// An open <details>'s summary stays at the top while its content is read, below the page's header,
// and a window's bar (.wp-window-bar; a fold's, .wp-fold, page/window.ts, is its summary) while any
// of its window is in view: each stacked under the bars of what is around it. CSS makes them sticky
// (base.css) at the stack they are in, `--wp-sticky-at`, and the stack is CSS variables, inherited:
// each level (what a bar is the first of: a details, a window's fold, a finished question's box)
// holds `--wp-sticky` for what is inside it, the stack it is in plus its bar's height, measured here
// (a bar can take more than one line). A stack starts again in whatever scrolls by itself (a window's
// body, a chat's messages, the dock): sticky goes by the nearest box that clips its overflow, and so
// does this. Measured again when a details opens or closes, the window resizes, or the page updates.
// The header's height is the page's too (--wp-nav-height). Closing a details by its title while the
// title is stuck (its start is above the view) scrolls back to it, so the reader lands at the title,
// not somewhere far below where the content was.

/** A details whose summary is a title of the page: not a window's fold. */
const TITLED = 'details:not(.wp-fold)'
/** A window that sticks its bar: not one docked (in the dock's popover) or a window maximized (its bar is at the top already). */
const WINDOW = '.wp-window:not([data-wp-docked], [data-wp-maximized])'
/** Where a window's bar is: its own, in its fold (a form's, a chat's), or in its decided card. */
const BARS = ':scope > .wp-window-bar, :scope > .wp-fold > .wp-window-bar, :scope > .wp-folded > .wp-window-bar'

/**
 * What scrolls an element by itself, as sticky goes: its nearest box that clips its overflow (a
 * window's body that scrolls, a chat's messages, the dock's window), inside the reading area; else
 * the page (null).
 */
function scrollerOf(el: Element, body: HTMLElement): HTMLElement | null {
  for (let b = el.parentElement; b && b !== body && body.contains(b); b = b.parentElement)
    if (!/^(visible|clip)$/.test(getComputedStyle(b).overflowY)) return b
  return null
}

/** The bar of what sticks (a details' summary, a window's bar). */
const barOf = (el: HTMLElement) =>
  el.matches('.wp-window') ? el.querySelector<HTMLElement>(BARS) : el.querySelector<HTMLElement>(':scope > summary')

const write = (el: HTMLElement, name: string, value: string) => {
  if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value)
}

/** The stack an element is in: the `--wp-sticky` it inherits, in pixels. */
const stackOf = (el: Element) => parseFloat(getComputedStyle(el).getPropertyValue('--wp-sticky')) || 0
const depthOf = (el: Element) => parseFloat(getComputedStyle(el).getPropertyValue('--wp-sticky-depth')) || 0

function place(body: HTMLElement) {
  const nav = document.querySelector<HTMLElement>('.wp-nav')
  document.documentElement.style.setProperty('--wp-nav-height', `${nav ? nav.getBoundingClientRect().height : 0}px`)
  // what was placed before and is no longer a level (a question that folded into its card, a
  // window that docked) loses its stack, or what is in it would stack under a bar that isn't there
  // (marked as placed here, so a page update keeps its style: main.ts, browserSet)
  const stale = new Set(body.querySelectorAll<HTMLElement>('[data-wp-sticky]'))
  const mark = (el: HTMLElement) => {
    stale.delete(el)
    if (!el.hasAttribute('data-wp-sticky')) el.setAttribute('data-wp-sticky', '')
  }
  // in document order: what is around a level is placed before it, so it reads the stack it is in
  for (const owner of body.querySelectorAll<HTMLElement>(`${TITLED}, ${WINDOW}`)) {
    const bar = barOf(owner)
    if (!bar || (owner instanceof HTMLDetailsElement && !owner.open)) continue
    // a stack of its own in what scrolls it by itself, from its top: its padding taken back, as
    // the padding would push what sticks down from the edge
    const scroller = scrollerOf(owner, body)
    if (scroller) {
      mark(scroller)
      write(scroller, '--wp-sticky', `${-(parseFloat(getComputedStyle(scroller).paddingTop) || 0)}px`)
      // its depth goes on from the bars around it, so its bars draw under theirs: content that
      // scrolls under a stuck bar outside never covers it
    }
    // the level: what holds the bar, and what is under it. A holder with no box of its own (a
    // form's fold, display: contents) isn't where the bar sticks: it sticks over the box around it,
    // the whole form with its chat, so that is the level, and what is in it stacks under the bar
    let level = bar.parentElement!
    while (level !== owner && getComputedStyle(level).display === 'contents') level = level.parentElement!
    const at = stackOf(level.parentElement!)
    const depth = depthOf(level.parentElement!)
    mark(level)
    write(level, '--wp-sticky-at', `${at}px`)
    write(level, '--wp-sticky', `${at + bar.getBoundingClientRect().height}px`)
    write(level, '--wp-sticky-depth', String(depth + 1))
    // an inner bar that scrolls away goes under the ones around it, all under the header
    write(level, '--wp-sticky-z', String(Math.max(1, 4 - depth)))
  }
  for (const el of stale) {
    for (const name of ['--wp-sticky-at', '--wp-sticky', '--wp-sticky-depth', '--wp-sticky-z']) el.style.removeProperty(name)
    el.removeAttribute('data-wp-sticky')
  }
}


/** A click on a stuck title: once its details has closed, the title where it was stuck. */
function keepTitle(e: MouseEvent) {
  const summary = (e.target as HTMLElement).closest?.('summary')
  const details = summary?.parentElement
  if (!summary || !(details instanceof HTMLDetailsElement) || !details.matches(TITLED) || !details.open) return
  // where it is held: its sticky top, from the top of what scrolls it (a window's body, or the page)
  const scroller = scrollerOf(summary, summary.closest<HTMLElement>('.wp-body') ?? document.body)
  const top = (parseFloat(getComputedStyle(summary).top) || 0) + (scroller ? scroller.getBoundingClientRect().top : 0)
  // stuck: the details starts above where its title is held
  if (details.getBoundingClientRect().top >= top - 1) return
  requestAnimationFrame(() => (scroller ?? window).scrollBy({ top: details.getBoundingClientRect().top - top }))
}

export function trackSticky(main: HTMLElement, onRendered: (fn: () => void) => void) {
  // the reading area: the content and the lists after it (a page without one: the content alone)
  const body = main.closest<HTMLElement>('.wp-body') ?? main
  body.addEventListener('click', keepTitle)
  let frame = 0
  const later = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => place(body))
  }
  // toggle doesn't bubble: listened for on the way down
  body.addEventListener('toggle', later, true)
  addEventListener('resize', later)
  onRendered(later)
  // a list after the content draws itself again as the log changes (comments on text no longer there),
  // and its summary with it: measured again then too
  new MutationObserver(later).observe(body, { childList: true, subtree: true })
  place(body)
}
