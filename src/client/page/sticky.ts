// An open <details>'s summary stays at the top while its content is read, below the page's header;
// a summary of details inside details stacks below the summaries of the details around it. CSS
// makes them sticky (base.css), from --wp-sticky-base (the header's height on the page, 0 in a
// window's body, which scrolls by itself); this says how much further down each sticks: each open
// summary around it, measured, as a summary can take more than one line. Measured
// again when a details opens or closes, the window resizes, or the page updates. The header's height
// is the page's too (--wp-nav-height). Closing a details by
// its title while the title is stuck (its start is above the view) scrolls back to it, so the
// reader lands at the title, not somewhere far below where the content was. A window's bar (.wp-window-bar;
// a fold's (.wp-fold, page/window.ts) is the summary, and no title of the page) sticks the same way, stacked
// with the summaries and bars of what is around it, until its window is out of view.

/** A details whose summary is a title of the page: not a window's fold. */
const TITLED = 'details:not(.wp-fold)'
/** A window that sticks its bar: not one docked (in the dock's popover) or maximized (its bar is at the top already). */
const WINDOW = '.wp-window:not([data-wp-docked], [data-wp-maximized])'
/** Where a window's bar is: its own, in its fold (a form's, a chat's), or in its decided card. */
const BARS = ':scope > .wp-window-bar, :scope > .wp-fold > .wp-window-bar, :scope > .wp-folded > .wp-window-bar'

/** What scrolls an element by itself, a window's body that does: else the page (null). */
function scrollerOf(el: Element): HTMLElement | null {
  for (let b = el.closest<HTMLElement>('.wp-window-body'); b; b = b.parentElement?.closest<HTMLElement>('.wp-window-body') ?? null) {
    if (!/^(visible|clip)$/.test(getComputedStyle(b).overflowY)) return b
  }
  return null
}

/** The bar of what sticks (a details' summary, a window's bar). */
const barOf = (el: HTMLElement) =>
  el.matches('.wp-window') ? el.querySelector<HTMLElement>(BARS) : el.querySelector<HTMLElement>(':scope > summary')

const write = (el: HTMLElement, name: string, value: string) => {
  if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value)
}

function place(body: HTMLElement) {
  const nav = document.querySelector<HTMLElement>('.wp-nav')
  document.documentElement.style.setProperty('--wp-nav-height', `${nav ? nav.getBoundingClientRect().height : 0}px`)
  for (const owner of body.querySelectorAll<HTMLElement>(`${TITLED}, ${WINDOW}`)) {
    const bar = barOf(owner)
    if (!bar || (owner instanceof HTMLDetailsElement && !owner.open)) continue
    // what sticks around it, within what scrolls it: the page, or a window's body (which sticks its
    // bars and summaries from its own top: base.css, --wp-sticky-base)
    const scroller = scrollerOf(owner)
    let top = 0,
      depth = 0
    for (
      let d = owner.parentElement?.closest<HTMLElement>(`${TITLED}[open], ${WINDOW}`);
      d && body.contains(d) && (!scroller || scroller.contains(d));
      d = d.parentElement?.closest<HTMLElement>(`${TITLED}[open], ${WINDOW}`)
    ) {
      const outer = barOf(d)
      if (outer) top += outer.getBoundingClientRect().height
      depth++
    }
    // marked as placed here, so a page update keeps its style (main.ts, browserSet); written only
    // when it changes, so an update that moves nothing writes nothing
    if (!bar.hasAttribute('data-wp-sticky')) bar.setAttribute('data-wp-sticky', '')
    write(bar, '--wp-sticky-inset', `${top}px`)
    // an inner bar that scrolls away goes under the ones around it, all under the header
    write(bar, '--wp-sticky-z', String(Math.max(1, 4 - depth)))
  }
}

/** A click on a stuck title: once its details has closed, the title where it was stuck. */
function keepTitle(e: MouseEvent) {
  const summary = (e.target as HTMLElement).closest?.('summary')
  const details = summary?.parentElement
  if (!summary || !(details instanceof HTMLDetailsElement) || !details.matches(TITLED) || !details.open) return
  // where it is held: its sticky top, from the top of what scrolls it (a window's body, or the page)
  const scroller = scrollerOf(summary)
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
