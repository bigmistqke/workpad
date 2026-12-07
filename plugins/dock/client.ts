// The dock (index.ts), in the browser: one window the reader lifted out of the page to the bottom
// right, above the page's bar, where it stays while the page scrolls: to keep talking while reading
// elsewhere. Only on request: the ↘ in a chat's bar docks it. Nothing docks by itself: when the agent
// writes, the chat's counts go up where it is and in ☰. One window at a time: docking another puts
// the first back in its place; ✕ in its bar puts it back too, as does ↘ again. Which is docked is the
// reader's, kept per page in this browser, by the window's name.
//
// What can be docked is a window that says so (`data-wp-dockable`), named by its chat (`data-chat`):
// the chat plugin's window where its question is (plugins/chat/client.tsx). The dock is that window
// itself, lifted into the browser's top layer: marked `data-wp-docked`, made a manual popover and
// shown (`showPopover()`), with no copy of it anywhere. It stays where it is in the page's DOM, so its
// messages, its box, its draft, its unread marks and every link to a message in it are the window's
// own, and nothing else has to know it moved. Where it sits and how large it is is CSS (style.css,
// `[data-wp-docked]:popover-open`). A popover opened after it (☰'s panel) is drawn above it by the
// browser. As a manual popover, Esc and a click outside leave it docked.
//
// The top layer ignores what its ancestors do to its place (a transform, overflow), but not an
// ancestor that hides what it holds: one with no box (`display: none`, a finished question's form)
// or whose content is skipped (a folded <details>, a tab hidden until found). So the way from the
// page to the docked window is marked (`data-wp-dock-path` on each of its ancestors), and where one
// of those hides it, style.css keeps that way drawn with no box of its own and hides all beside it.
//
// In its place on the page stays a slim bar of the dock's (`.wp-dock-place`): its title, "in the
// dock" and its unread count; a click on it brings the window back. Hidden with the rest where its
// place is hidden (a finished question has its own bar for the chat, src/client/page/waiting.ts,
// which reads the window's `data-wp-docked`). The bar's buttons are the dock's window buttons
// (buttons.ts, copied in by src/client/page/window-buttons.ts): ↘ on every dockable window, ↖ and ✕
// on the docked one.
//
// The rest of the page reaches the dock by commands sent to the window, never by importing this:
// ☰'s ↘ on a line with a chat and a finished question's ↘ on its bar for a chat send `--dock`; a
// finished question's chat opened in place sends `--undock`, which puts it back only if it is here.
// Whether a chat is docked they read off its window (`data-wp-docked`). The core knows only those
// names and `--wp-dock-top`: as `data-wp-docked` changes, it shows the window's fold open
// (page/window.ts) and copies the buttons in (window-buttons.ts).
//
// Bundled on its own, as every plugin's browser code is, so it takes from the core only modules that
// hold nothing; the page's state it reaches through the api and the DOM.
import type { Api, PluginMount } from '../../src/define.ts'
import { CHAT_ICON, DOCK_ICON } from '../../src/icons.ts'
import { liftToasts } from '../../src/client/page/lift.ts'
import { setAttr, setHidden, setText } from '../../src/client/dom.ts'
import { badge } from '../../src/client/page/badge.ts'
import { question } from '../../src/client/page/question.ts'

let main: HTMLElement
let api: Api
// the docked window, by its name
let current: string | null = null
// says where the docked window's top is, for the toasts above it (lift.ts)
let lift: (panel?: HTMLElement | null) => void = () => {}
// the slim bar in the docked window's place
let place: HTMLElement
// the docked window's ancestors, marked
let path = new Set<HTMLElement>()

// what can be docked: a window that says so (a chat's), named by its chat
const DOCKABLE = '[data-wp-dockable][data-chat]'
const windows = () => [...main.querySelectorAll<HTMLElement>(DOCKABLE)]
const windowOf = (name: string) => windows().find(w => w.dataset.chat === name) ?? null

// the docked window: per page, in this browser
const dockKey = () => `wp-chat-dock:${location.pathname}`
function stored(): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(dockKey()) ?? 'null')
    return typeof v === 'string' ? v : null
  } catch {
    return null
  }
}
function store(name: string | null) {
  try {
    if (name) localStorage.setItem(dockKey(), JSON.stringify(name))
    else localStorage.removeItem(dockKey())
  } catch {
    /* storage unavailable */
  }
}

/**
 * What a docked chat is called in its bar: a form's own chat by its question, another by its title
 * (its block's label, plugins/chat), else its name.
 */
function chatTitle(win: HTMLElement) {
  const form = win.closest('form')
  const own = form && win.dataset.form === form.getAttribute('name') && win.dataset.chat === win.dataset.form
  return (own && question(form)) || win.dataset.title || win.dataset.chat!
}

/** How many things wait for the reader in a window: its unread messages, whatever else is in it. */
const unreadIn = (win: HTMLElement) => api.attentionIn(win).length

/** In the top layer, or out of it: a popover only while docked (a closed one is `display: none`). */
function lifted(win: HTMLElement, on: boolean) {
  if (on) {
    setAttr(win, 'popover', 'manual')
    if (win.isConnected && !win.matches(':popover-open')) win.showPopover()
  } else if (win.hasAttribute('popover')) {
    if (win.matches(':popover-open')) win.hidePopover()
    win.removeAttribute('popover')
  }
}

/** Mark the way from the page to `win` (none: unmark it), writing only what changed. */
function markPath(win: HTMLElement | null) {
  const next = new Set<HTMLElement>()
  for (let el = win?.parentElement; el && el !== main; el = el.parentElement) next.add(el)
  for (const el of path) if (!next.has(el)) el.removeAttribute('data-wp-dock-path')
  for (const el of next) if (!path.has(el)) el.setAttribute('data-wp-dock-path', '')
  path = next
}

/** The slim bar where the docked window is on the page: its title, "in the dock", its unread count. */
function drawPlace(win: HTMLElement) {
  const own = !!win.dataset.form
  setAttr(place, 'class', `wp-window wp-dock-place${win.classList.contains('wp-window-band') ? ' wp-window-band' : ''}`)
  setHidden(place.querySelector<HTMLElement>('.wp-dock-place-icon')!, !own)
  const title = place.querySelector<HTMLElement>('.wp-window-title')!
  setText(title, own ? '' : (win.dataset.title ?? win.dataset.chat!))
  const fresh = unreadIn(win)
  badge(place.querySelector<HTMLElement>('.wp-unread-badge')!, fresh)
  setAttr(
    place.querySelector('.wp-dock-place-bar')!,
    'aria-label',
    `chat ${chatTitle(win)}${fresh ? `, ${fresh} unread` : ''}, in the dock: bring it back`,
  )
  if (win.previousElementSibling !== place) win.before(place)
}

function draw() {
  // its window not on the page (not drawn yet, or its form removed): nothing docked, until it is
  const win = current ? windowOf(current) : null
  for (const w of windows()) {
    const on = w === win
    setAttr(w, 'data-wp-docked', on)
    // named in its bar as in ☰: a form's own chat by its question
    const name = w.querySelector(':scope > .wp-window-bar > .wp-window-name')
    if (name) setAttr(name, 'data-wp-dock-title', on ? chatTitle(w) : null)
    lifted(w, on)
  }
  // the ↘s lit or not; the docked window's buttons (↖ ✕) and its fold, open while docked, the page
  // draws as `data-wp-docked` changes; the way to it kept drawn
  for (const w of windows()) {
    const dockButton = w.querySelector(':scope > .wp-window-bar [data-wp-dock]')
    if (dockButton) setAttr(dockButton, 'aria-pressed', String(w === win))
  }
  markPath(win)
  if (win) drawPlace(win)
  else place.remove()
  lift(win)
}

/** Into the dock, in the place of the one there (which goes back to its own). */
function dock(name: string) {
  current = name
  store(name)
  draw()
}

/** Out of the dock, back where it is on the page. */
function undock() {
  current = null
  store(null)
  draw()
}

const mount: PluginMount = (root, page, core) => {
  // a page, not a list of pages
  if (page.kind === 'pages' || page.kind === 'folder') return
  // the reading area: the content, and what is no longer on it after it (page/gone.ts), whose chats
  // dock too
  main = root.closest<HTMLElement>('.wp-body') ?? root.querySelector<HTMLElement>('.wp-body') ?? root
  api = core
  current = stored()
  place = document.createElement('div')
  place.innerHTML =
    '<button type="button" class="wp-window-bar wp-dock-place-bar" title="In the dock: bring it back">' +
    `<span class="wp-window-name"><span class="wp-dock-place-icon" aria-hidden="true">${CHAT_ICON}</span>` +
    '<span class="wp-window-title"></span><span class="wp-dock-place-note">in the dock</span></span>' +
    `<span class="wp-unread-badge" hidden></span><span class="wp-window-button" aria-hidden="true">${DOCK_ICON}</span></button>`
  place.addEventListener('click', () => undock())
  lift = liftToasts(null, '--wp-dock-top')
  // a window drawn (plugins/chat)
  document.addEventListener('wp-chat-window', () => draw())
  // a ↘ copied into a window's bar (the page does that as windows come: window-buttons.ts), lit or
  // not; once for a batch of changes
  let queued = false
  new MutationObserver(records => {
    if (queued) return
    const ours = (n: Node) =>
      n instanceof Element && (n.matches('[data-wp-dock], [data-wp-dockable]') || !!n.querySelector('[data-wp-dock], [data-wp-dockable]'))
    if (!records.some(r => [...r.addedNodes].some(ours) || [...r.removedNodes].some(ours))) return
    queued = true
    queueMicrotask(() => {
      queued = false
      draw()
    })
  }).observe(main, { childList: true, subtree: true })
  // A command sent to a dockable window. `--dock`, a ↘ (the window's own, buttons.ts copied into its
  // bar; ☰'s; a finished question's): into the dock; again, back. `--undock` (the docked window's ✕;
  // a finished question's chat opened in place): back, if it is here. `--undock-to` (its ↖): back,
  // and to it where it is on the page, as a link to it goes. A command does not bubble: taken on its
  // way down
  document.addEventListener(
    'command',
    e => {
      const win = e.target as HTMLElement
      const { command } = e as CommandEvent
      if (!win.matches?.(DOCKABLE)) return
      const here = win.dataset.chat === current
      if (command === '--dock') return here ? undock() : dock(win.dataset.chat!)
      if (!here) return
      if (command === '--undock') undock()
      else if (command === '--undock-to') {
        undock()
        requestAnimationFrame(() => api.jumpTo(win))
      }
    },
    { capture: true },
  )
  // A link's #fragment to something in the docked window (`#message:…`): the browser shows what is
  // hidden until found around it, the way to the window's place too (a tab not showing), though the
  // window is drawn above the page whatever hides its place. That way stays as it was: its owner is
  // not told (`beforematch`, taken before it on its way down), and its `hidden` is put back once the
  // browser has taken it off. What it hides that is not in the window, the browser still shows.
  document.addEventListener(
    'beforematch',
    e => {
      const el = e.target as HTMLElement
      if (!el.hasAttribute?.('data-wp-dock-path')) return
      const win = current ? windowOf(current) : null
      let id = ''
      try {
        id = decodeURIComponent(location.hash.slice(1))
      } catch {
        return
      }
      const target = id && document.getElementById(id)
      if (!win || !target || !win.contains(target)) return
      e.stopImmediatePropagation()
      const hidden = el.getAttribute('hidden')
      if (hidden) queueMicrotask(() => el.hasAttribute('hidden') || el.setAttribute('hidden', hidden))
    },
    { capture: true },
  )
  api.attention.on(() => draw())
  // the page drawn again: the window kept (lifted still where the browser moves it whole, shown
  // again where it took it out and put it back), or a new one in its place
  api.onRendered(() => draw())
  draw()
}

export default mount
