// A pill in the page's bar at the bottom right (bar.ts) for one kind of thing that waits (open
// questions, unread, not received, new): its icon (or, without one, its name) and how many there
// are, as the overview's rows say it (base.css .wp-count-pill). Once the reader went to one, and
// while they stay there, the number says where they are among them ("2/5"); its title and what a
// screen reader hears say both ("open questions: 5, at 2"). A click goes to the next, a shift-click
// to the one before, round at either end. What the list is, top to bottom, and how to go to one,
// are the caller's.
import { CLOSE_ICON } from '../../icons.ts'
import { bare } from '../base'
import { bottomBar } from './bar'
import { viewBottom } from './view'

const HINT = 'click: next · shift-click: previous'

export interface Cycle {
  /** the pill (`data-pill` its name) */
  el: HTMLButtonElement
  /** show it with what the list holds now, or hide it when it is empty */
  refresh(): void
  /** go to the next one (or, `back`, the one before) */
  step(back?: boolean): void
}

export interface CycleOptions {
  /** its name (`data-pill`), for its styles and for tests */
  name: string
  /** what it counts, for its colour when its tone is the accent (`data-kind`): an open question or unread messages */
  kind?: 'question' | 'unread'
  /** an icon's SVG (src/icons.ts) before the number; none: its label is said before it */
  icon?: string
  /** its colour: the accent, the warning colour (not received) or the alert colour (new) */
  tone?: 'accent' | 'warn' | 'alert'
  /** where it is among the bar's pills: lower first */
  order?: number
  /** a ✕ on it that runs this and hides it */
  onDismiss?: () => void
  /** whether it may show at all (the unread pill: not while put away by its ✕) */
  when?: () => boolean
}

/** Where an element is, top to bottom: one with no box (a docked chat's, a finished question's) goes last. */
export const topOf = (el: Element) => (el.getClientRects().length ? el.getBoundingClientRect().top : Infinity)

export function cycle(
  label: string,
  list: () => HTMLElement[],
  go: (el: HTMLElement) => void,
  { name, kind, icon, tone = 'accent', order = 0, onDismiss, when = () => true }: CycleOptions,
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
  // a page without its chrome has no bar: the pill counts, and is nowhere
  const bar = bare() ? null : bottomBar()
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'wp-count-pill wp-bar-pill'
  el.dataset.pill = name
  el.dataset.tone = tone
  if (kind) el.dataset.kind = kind
  el.style.order = String(order)
  el.hidden = true
  el.innerHTML = `${icon ?? ''}<span class="wp-bar-pill-count"></span>`
  const count = el.querySelector<HTMLElement>('.wp-bar-pill-count')!
  if (onDismiss) {
    const x = document.createElement('span')
    x.className = 'wp-bar-pill-dismiss'
    x.innerHTML = CLOSE_ICON
    x.title = x.ariaLabel = 'Dismiss'
    el.append(x)
  }
  el.addEventListener('click', e => {
    if (onDismiss && (e.target as HTMLElement).closest('.wp-bar-pill-dismiss')) {
      hide()
      onDismiss()
      return
    }
    step(e.shiftKey)
  })
  bar?.pills.append(el)
  let shown = ''
  function hide() {
    current = null
    shown = ''
    el.hidden = true
    bar?.sync()
  }
  function refresh() {
    const all = when() ? list() : []
    if (!all.length) return hide()
    // where the reader is among them, only when there is more than one: "1/1" says nothing
    const i = all.length > 1 ? here(all) : -1
    const n = i < 0 ? String(all.length) : `${i + 1}/${all.length}`
    if (n !== shown) {
      const said = `${label}: ${all.length}${i < 0 ? '' : `, at ${i + 1}`}`
      count.textContent = icon ? n : `${label} ${n}`
      el.title = `${said} · ${HINT}`
      el.setAttribute('aria-label', said)
    }
    shown = n
    if (el.hidden) {
      el.hidden = false
      bar?.sync()
    }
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
  return { el, refresh, step }
}
