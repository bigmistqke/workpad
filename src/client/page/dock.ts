// The dock: one window the reader lifted out of the page to the bottom right, above the page's bar
// (bar.ts), where it stays while the page scrolls: to keep talking while reading elsewhere. Only on
// request: the ↘ in a chat's bar docks it. Nothing docks by itself: when the agent writes, the chat's
// counts go up where it is and in ☰ (outline.ts). One window at a time: docking another puts the
// first back in its place; ✕ in its bar puts it back too, as does ↘ again. Which is docked is the
// reader's, kept per page in this browser, by the window's name.
//
// What can be docked is a window that says so (`data-wp-dockable`), named by its chat (`data-chat`):
// the chat plugin's window where its question is (plugins/chat/client.tsx). The dock is that window
// itself, lifted into the browser's top layer: marked `data-wp-docked`, made a manual popover and
// shown (`showPopover()`), with no copy of it anywhere. It stays where it is in the page's DOM, so its
// messages, its box, its draft, its unread marks and every link to a message in it are the window's
// own, and nothing else has to know it moved. Where it sits and how large it is is CSS (base.css,
// `[data-wp-docked]:popover-open`). A popover opened after it (☰'s panel) is drawn above it by the
// browser. As a manual popover, Esc and a click outside leave it docked.
//
// The top layer ignores what its ancestors do to its place (a transform, overflow), but not an
// ancestor that hides what it holds: one with no box (`display: none`, a finished question's form)
// or whose content is skipped (a folded <details>, a tab hidden until found). So the way from the
// page to the docked window is marked (`data-wp-dock-path` on each of its ancestors), and where one
// of those hides it, base.css keeps that way drawn with no box of its own and hides all beside it.
//
// In its place on the page stays a slim bar of the dock's (`.wp-dock-place`): its title, "in the
// dock" and its unread count; a click on it brings the window back. Hidden with the rest where its
// place is hidden (a finished question has its own bar for the chat, page/waiting.ts, marked
// `data-wp-docked` too). The bar's buttons are the dock's window buttons (src/pages/dock.ts, copied
// in by window-buttons.ts): ↘ on every dockable window, ↖ and ✕ on the docked one.
//
// The rest of the page reaches the dock by commands sent to the window, never by importing this:
// ☰'s ↘ on a line with a chat (outline.ts) and a finished question's ↘ on its bar for a chat
// (waiting.ts) send `--dock`; a finished question's chat opened in place sends `--undock`, which puts
// it back only if it is here. Whether a chat is docked they read off its window (`data-wp-docked`).
import type { Api } from '../../define.ts'
import { CHAT_ICON, DOCK_ICON } from '../../icons.ts'
import { jumpTo } from '../scroll'
import { liftToasts } from './lift'
import { setAttr, setHidden, setText } from '../dom'
import { badge } from './badge'
import { applyWindowButtons } from './window-buttons'
import { applyFolds } from './window'
import { question } from './waiting'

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
 * What a docked chat is called in its bar: a form's own chat by its question (waiting.ts), another
 * by its title (its block's label, plugins/chat), else its name.
 */
function chatTitle(win: HTMLElement) {
  const form = win.closest('form')
  const own = form && win.dataset.form === form.getAttribute('name') && win.dataset.chat === win.dataset.form
  return (own && question(form)) || win.dataset.title || win.dataset.chat!
}

/** How many of a chat's messages are unread. */
const unreadIn = (name: string) =>
  api.unread().filter(e => e.type === 'chat:message' && String(e.data.chat) === name).length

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
  const fresh = unreadIn(win.dataset.chat!)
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
  // its buttons in the docked window's bar (↖ ✕, and the ↘ of a window newer than it), the ↘s lit
  // or not, its fold open while docked (window.ts), the way to it kept drawn
  applyWindowButtons()
  for (const w of windows()) {
    const dockButton = w.querySelector(':scope > .wp-window-bar [data-wp-dock]')
    if (dockButton) setAttr(dockButton, 'aria-pressed', String(w === win))
  }
  applyFolds()
  markPath(win)
  // a finished question's bar for the chat (page/waiting.ts): in the dock too
  for (const bar of main.querySelectorAll<HTMLElement>('.wp-folded-chat[data-chat]'))
    setAttr(bar, 'data-wp-docked', bar.dataset.chat === current && !!win)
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

export function trackDock(root: HTMLElement, core: Api) {
  // the reading area: the content, and what is no longer on it after it (page/gone.ts), whose chats
  // dock too
  main = root.closest<HTMLElement>('.wp-body') ?? root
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
  // A command sent to a dockable window. `--dock`, a ↘ (the window's own, src/pages/dock.ts copied
  // into its bar; ☰'s, outline.ts; a finished question's, waiting.ts): into the dock; again, back.
  // `--undock` (the docked window's ✕; a finished question's chat opened in place, waiting.ts): back,
  // if it is here. `--undock-to` (its ↖): back, and to it where it is on the page, as a link to it
  // goes (scroll.ts). A command does not bubble: taken on its way down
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
        requestAnimationFrame(() => jumpTo(win))
      }
    },
    { capture: true },
  )
  api.unread.on(() => draw())
  // the page drawn again: the window kept (lifted still where the browser moves it whole, shown
  // again where it took it out and put it back), or a new one in its place
  api.onRendered(() => draw())
  draw()
}
