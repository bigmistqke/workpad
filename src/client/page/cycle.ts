// A pill in the page's corner for one kind of thing that waits (open questions, unread, not received,
// new): it names the kind and says where the reader is among them ("2 of 5", "– of 5" before the
// first jump or once they scrolled away). A click goes to the next, a shift-click to the one before,
// round at either end. What the list is, top to bottom, and how to go to one, are the caller's.
import type { Api, Toast, ToastOptions } from '../../define.ts'
import { viewBottom } from './view'

const HINT = 'click: next · shift-click: previous'

export interface Cycle {
  toast: Toast
  /** show it with what the list holds now, or hide it when it is empty */
  refresh(): void
  /** go to the next one (or, `back`, the one before) */
  step(back?: boolean): void
}

/** Where an element is, top to bottom: one with no box (in the dock, or earlier than its chat's window shows) goes last. */
export const topOf = (el: Element) => (el.getClientRects().length ? el.getBoundingClientRect().top : Infinity)

export function cycle(
  api: Api,
  label: string,
  list: () => HTMLElement[],
  go: (el: HTMLElement) => void,
  {
    when = () => true,
    ...options
  }: Omit<ToastOptions, 'onClick' | 'title' | 'ms'> & {
    /** whether it may show at all (the unread pill: not while put away by its ✕) */
    when?: () => boolean
  } = {},
): Cycle {
  // what the last jump went to, and where the page was scrolled then: while the reader stays there,
  // the pill counts from it; once they scrolled themselves, it counts from where they are
  // (by its place too: one element can hold several of them, a comment's badge its unread replies)
  let current: HTMLElement | null = null
  let at = -1
  let scrolledTo = 0
  const here = (all: HTMLElement[]) => {
    const i = !current ? -1 : all[at] === current ? at : all.indexOf(current)
    return i >= 0 && Math.abs(scrollY - scrolledTo) < 40 ? i : -1
  }
  const toast = api.toast('', {
    ...options,
    ms: 0,
    title: HINT,
    onClick: e => step(e.shiftKey),
  })
  toast.hide()
  let shown = ''
  function refresh() {
    const all = when() ? list() : []
    if (!all.length) {
      current = null
      shown = ''
      return toast.hide()
    }
    const i = here(all)
    const meta = `${i < 0 ? '–' : i + 1} of ${all.length}`
    if (meta !== shown) toast.update(label, { meta })
    shown = meta
    toast.show()
  }
  function step(back = false) {
    const all = list()
    if (!all.length) return
    const i = here(all)
    const middle = viewBottom() / 2
    const j =
      i >= 0
        ? (i + (back ? all.length - 1 : 1)) % all.length
        : back
          ? (k => (k < 0 ? all.length - 1 : k))(all.findLastIndex(el => topOf(el) < middle))
          : Math.max(
              0,
              all.findIndex(el => topOf(el) > middle),
            )
    const to = all[j]
    current = to
    at = j
    go(to)
    scrolledTo = scrollY
    refresh()
  }
  // scrolled away: the pill no longer says where the reader is
  let frame = 0
  addEventListener(
    'scroll',
    () => {
      if (!shown) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(refresh)
    },
    { passive: true },
  )
  return { toast, refresh, step }
}
