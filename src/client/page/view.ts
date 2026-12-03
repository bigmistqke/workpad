// The part of the window the page is seen in. The core may put something at the bottom of the
// window (the terminal drawer) and says how tall it is in `--wp-inset-bottom`; what is behind it is
// not in view, so measurements of what the reader sees stop above it.

/** The bottom of the visible part of the page, in window coordinates. */
export function viewBottom(): number {
  const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-inset-bottom')) || 0
  return Math.max(0, innerHeight - inset)
}

// Some parts of a page scroll on their own (a long chat's messages): what is scrolled out of such a
// part is out of view even while the part itself is on screen, and going to it scrolls the part too.

/** The parts around `el` that scroll on their own (overflow auto or scroll, with more than fits), innermost first. */
export function scrollersOf(el: Element): HTMLElement[] {
  const out: HTMLElement[] = []
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p)
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) out.push(p)
  }
  return out
}

/**
 * Where `el` is, and how much of it shows: its box, cut to the parts around it that scroll on their
 * own. Scrolled out of one of them, it is that part's edge it went out by, and `hidden` says which.
 */
export function shownRect(el: Element): { top: number; bottom: number; height: number; hidden?: 'above' | 'below' } {
  const r = el.getBoundingClientRect()
  let top = r.top
  let bottom = r.bottom
  for (const s of scrollersOf(el)) {
    const box = s.getBoundingClientRect()
    // out of it: where it went out, the part's edge
    if (r.bottom <= box.top) return { top: box.top, bottom: box.top, height: 0, hidden: 'above' }
    if (r.top >= box.bottom) return { top: box.bottom, bottom: box.bottom, height: 0, hidden: 'below' }
    top = Math.max(top, box.top)
    bottom = Math.min(bottom, box.bottom)
  }
  return { top, bottom, height: Math.max(0, bottom - top) }
}

/**
 * Scroll the parts around `el` that scroll on their own so it shows in them: its top `margin` below
 * theirs, or centred when it fits and `center` is asked. The page itself is left to the caller.
 */
export function revealInScrollers(el: Element, { margin = 12, center = false } = {}) {
  for (const s of scrollersOf(el)) {
    const box = s.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const by =
      center && r.height < box.height ? r.top + r.height / 2 - (box.top + box.height / 2) : r.top - box.top - margin
    s.scrollTop += by
  }
}
