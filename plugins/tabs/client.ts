// Tabs in the browser: which item shows, by its tab, the ‹ › buttons and ← →, and kept across the
// page's updates (which write the block anew): the block by its place among the page's tabs, the item
// by its key (an item the agent adds before it doesn't move what you see). What it changes is state,
// which a block's signature leaves out (src/client/page/fresh.ts): data-wp-* marks, and the tabs'
// aria-selected and tabindex. Switching tabs is not a change to the page. The pane is as tall as the
// item showing (style.css), so a switch can change the page's length; where the page is then is the
// browser's (its scroll anchoring, and the end of a page that got shorter), never moved from here.
import type { Api, PageHandle, PluginMount } from '../../src/define'
import { setAttr } from '../../src/client/dom'

const windows = () => [...document.querySelectorAll<HTMLElement>('#wp-main .wp-tabs-window')]
const items = (win: HTMLElement) => [
  ...win.querySelectorAll<HTMLElement>(':scope > .wp-window-body > .wp-tabs > .wp-tabs-item'),
]
const tabsOf = (win: HTMLElement) => [...win.querySelectorAll<HTMLElement>(':scope > .wp-window-bar .wp-tabs-tab')]

/** which item shows, by the block's place: its key (Item.key), so an item added before it keeps it showing, and where it was */
const at = new Map<number, { key: string | null; index: number }>()

/** Where the item it showed is now: the one with its key, else the same place. */
function current(win: HTMLElement, place: number): number {
  const was = at.get(place)
  if (!was) return 0
  const byKey = was.key ? items(win).findIndex(item => item.dataset.key === was.key) : -1
  return byKey >= 0 ? byKey : was.index
}

function show(win: HTMLElement, place: number, i: number, focus = false) {
  const all = items(win)
  const n = Math.max(all.length, 1)
  i = Math.min(Math.max(i, 0), n - 1)
  at.set(place, { key: all[i]?.dataset.key ?? null, index: i })
  setAttr(win, 'data-wp-tab', String(i))
  all.forEach((item, k) => item.toggleAttribute('data-wp-current', k === i))
  const tabs = tabsOf(win)
  tabs.forEach((tab, k) => {
    setAttr(tab, 'aria-selected', String(k === i))
    // one tab in the page's tab order: the one showing (ARIA's roving tabindex)
    setAttr(tab, 'tabindex', k === i ? '0' : '-1')
  })
  // the tab showing in view, in a row too long for the header: the row scrolls, never the page
  const tab = tabs[i]
  const row = tab?.parentElement
  if (tab && row) {
    if (tab.offsetLeft < row.scrollLeft) row.scrollLeft = tab.offsetLeft
    else if (tab.offsetLeft + tab.offsetWidth > row.scrollLeft + row.clientWidth)
      row.scrollLeft = tab.offsetLeft + tab.offsetWidth - row.clientWidth
  }
  if (focus) tabs[i]?.focus()
  win.toggleAttribute('data-wp-first', i === 0)
  win.toggleAttribute('data-wp-last', i === n - 1)
}

const apply = () => windows().forEach((win, place) => show(win, place, current(win, place)))

/** Shows another item. */
function step(win: HTMLElement, to: 'prev' | 'next' | number, focus = false) {
  const place = windows().indexOf(win)
  if (place < 0) return
  const now = current(win, place)
  show(win, place, to === 'prev' ? now - 1 : to === 'next' ? now + 1 : to, focus)
}

const typing = (el: Element | null) =>
  !!el?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')

let listening = false
const mount: PluginMount = (_el: HTMLElement, _handle: PageHandle, core: Api) => {
  apply()
  core.onRendered(apply)
  if (listening) return
  listening = true
  document.addEventListener('click', e => {
    const button = (e.target as Element).closest?.<HTMLElement>('[data-tabs]')
    const win = button?.closest<HTMLElement>('.wp-tabs-window')
    if (!button || !win) return
    const to = button.dataset.tabs!
    step(win, to === 'prev' || to === 'next' ? to : Number(to))
  })
  // a link to an item, or to something in one, that doesn't show: that item shows
  document.addEventListener('wp-reveal', e => {
    const item = (e.target as Element).closest?.<HTMLElement>('.wp-tabs-item')
    const win = item?.closest<HTMLElement>('.wp-tabs-window')
    if (item && win) step(win, items(win).indexOf(item))
  })
  document.addEventListener('keydown', e => {
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.metaKey || e.ctrlKey || e.altKey) return
    const target = e.target as Element
    if (typing(target)) return
    // the tabs that have the focus, or the one filling the window
    const win =
      target.closest?.<HTMLElement>('.wp-tabs-window') ??
      document.querySelector<HTMLElement>('#wp-main .wp-tabs-window[data-wp-maximized]')
    if (!win) return
    e.preventDefault()
    // on a tab, the focus moves with it, as ARIA's tabs do
    step(win, e.key === 'ArrowLeft' ? 'prev' : 'next', target.matches?.('[role=tab]'))
  })
}
export default mount
