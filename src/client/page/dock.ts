// The dock: one chat the reader lifted out of the page, in a panel above the page's bar at the bottom
// right (bar.ts), which stays while the page scrolls: to keep talking while reading elsewhere. Only
// on request: the ↘ in a chat's bar docks it. Nothing docks by itself: when the agent writes, the
// chat's counts go up where it is and in ☰ (outline.ts). One chat at a time: docking another puts
// the first back in its place; the panel's ✕ puts it back too, as does ↘ again. Which chat is docked
// is the reader's, kept per page in this browser.
//
// A chat is the chat plugin's window where its question is (plugins/chat/client.tsx), which says it
// can be docked (`data-wp-dockable`) and is named by its chat (`data-chat`). The dock's ↘ is not the
// chat's: the server renders it once on the page as a window button (src/pages/dock.ts), which the
// page copies into the bar of every such window (window-buttons.ts), naming the window with
// `commandfor`; a press sends `--dock` to that window, taken here. Docked, it stays there as a slim
// bar saying "in the dock" (marked `data-wp-docked`, its ↘ lit); a click on that bar brings it back. The panel holds a second drawing
// of the chat's messages and box, asked of the window with `wp-chat-view`, with the same draft. A
// finished question (page/waiting.ts) says it of its bar for the chat too (`data-wp-docked`).
//
// How many are unread is said the same everywhere a chat is named: the badge (`badge()`, base.css
// .wp-unread-badge), an accent pill with the number, only while there are any: on the panel's bar,
// a chat window's bar and a finished question's bar for it (right-aligned, left of its ↘).
import type { Api } from '../../define.ts'
import { html, raw } from '../../html.ts'
import { CHAT_ICON, CLOSE_ICON } from '../../icons.ts'
import { jumpTo } from '../scroll'
import { follow } from '../follow'
import { bottomBar } from './bar'
import { liftToasts } from './lift'
import { setAttr, setHidden, setText } from '../dom'
import { applyWindowButtons } from './window-buttons'
// (each needs the other only once the page runs: waiting.ts asks whether a chat is docked)
import { question } from './waiting'

let main: HTMLElement
let api: Api
let panel: HTMLElement
// the chat in the panel now, by name
let current: string | null = null
// ☰ is open over where the panel is: the panel waits under it (outline.ts)
let covered = false
// says where the panel's top is, for the toasts above it (lift.ts)
let lift: () => void = () => {}

// what can be docked: a window that says so (a chat's), named by its chat
const DOCKABLE = '[data-wp-dockable][data-chat]'
const windows = () => [...main.querySelectorAll<HTMLElement>(DOCKABLE)]
const windowOf = (name: string) => windows().find(w => w.dataset.chat === name) ?? null
const body = () => panel.querySelector<HTMLElement>('.wp-chat-panel-body')!

// the chat in the dock: per page, in this browser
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

/** A message as one line, for a settled question's box (waiting.ts): its words, without markdown's marks. */
export const oneLine = (text: string) =>
  text
    .replace(/^\s*:{2,}.*$/gm, '')
    .replace(/[`*_#>|~]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

/** Set a chat's unread badge (base.css .wp-unread-badge): its number, shown only while there are any. */
export function badge(el: HTMLElement, unread: number) {
  setText(el, unread ? String(unread) : '')
  setHidden(el, !unread)
}

/**
 * What a chat is called in the panel: a form's own chat by its question (waiting.ts), another
 * by its title (its block's label, plugins/chat), else its name.
 */
export function chatTitle(win: HTMLElement) {
  const form = win.closest('form')
  const own = form && win.dataset.form === form.getAttribute('name') && win.dataset.chat === win.dataset.form
  return (own && question(form)) || win.dataset.title || win.dataset.chat!
}

/** Whether a chat is in the dock. */
export const isDocked = (name: string) => current === name

/** How many of a chat's messages are unread. */
const unreadIn = (name: string) =>
  api.unread().filter(e => e.type === 'chat:message' && String(e.data.chat) === name).length

function draw() {
  // its window not on the page (not drawn yet, or its form removed): no panel, until it is
  const win = current ? windowOf(current) : null
  // its ↘ in each window's bar, to light: copied in now if the window is newer than it
  applyWindowButtons()
  for (const w of windows()) {
    const on = w === win
    w.toggleAttribute('data-wp-docked', on)
    const dockButton = w.querySelector(':scope > .wp-window-bar [data-wp-dock]')
    if (dockButton) setAttr(dockButton, 'aria-pressed', String(on))
  }
  // a finished question's bar for the chat (page/waiting.ts): in the dock too
  for (const bar of main.querySelectorAll<HTMLElement>('.wp-folded-chat[data-chat]'))
    bar.toggleAttribute('data-wp-docked', bar.dataset.chat === current && !!win)
  // on the page only while a chat is docked: above the bar, in the page's root
  panel.hidden = covered
  if (!win) {
    delete panel.dataset.chat
    panel.remove()
    lift()
    return
  }
  if (!panel.isConnected) bottomBar().el.before(panel)
  lift()
  panel.dataset.chat = current!
  panel.setAttribute('aria-label', `chat ${chatTitle(win)}`)
  panel.querySelector('.wp-window-title')!.textContent = chatTitle(win)
  badge(panel.querySelector<HTMLElement>(':scope > .wp-window-bar > .wp-unread-badge')!, unreadIn(current!))
  const ask = new CustomEvent<{ view?: HTMLElement }>('wp-chat-view', { detail: {} })
  win.dispatchEvent(ask)
  const view = ask.detail.view
  if (view && body().firstElementChild !== view) {
    body().replaceChildren(view)
    following?.()
    following = follow(view)
  }
}

// the panel keeps to the newest message as a chat does (../follow.ts): the chat in it now
let following: (() => void) | null = null

/** Opened, the panel shows the newest message, at its bottom, as a chat opens (the ones not read yet are marked). */
function scrollToLatest() {
  const scroller = body().firstElementChild as HTMLElement | null
  if (scroller) scroller.scrollTop = scroller.scrollHeight
}

/** Into the dock, in the place of the one there (which goes back to its own). */
export function dock(name: string) {
  const was = current
  current = name
  store(name)
  draw()
  if (was !== name) requestAnimationFrame(scrollToLatest)
}

/** ↘ on a chat: into the dock; when it is there, back. */
export function toggleDock(name: string) {
  if (current === name) undock()
  else dock(name)
}

/** Out of the dock, back where it is on the page. */
export function undock() {
  current = null
  store(null)
  body().replaceChildren()
  draw()
}

/** ☰ open over the panel: it waits under it until ☰ closes (outline.ts). */
export function coverDock(on: boolean) {
  covered = on
  draw()
}

/**
 * A message of the docked chat asked for by a link, a pill or a jump: the panel's drawing of it is
 * where to go (the event's detail: scroll.ts reveal), its window here being a slim bar.
 */
function reveal(e: Event) {
  const target = e.target as HTMLElement
  const win = target.closest?.<HTMLElement>(DOCKABLE)
  const id = target.closest?.<HTMLElement>('[data-wp-id]')?.dataset.wpId
  if (!win || !id || !target.closest('.wp-chat-home') || win.dataset.chat !== current) return
  // ☰ closes as its row is picked; the panel shows again
  coverDock(false)
  const copy = panel.querySelector<HTMLElement>(`[data-wp-id="${CSS.escape(id)}"]`)
  if (!copy) return
  const detail = (e as CustomEvent<{ to?: HTMLElement } | null>).detail
  if (detail) detail.to = copy
}

export function trackDock(root: HTMLElement, core: Api) {
  main = root
  api = core
  current = stored()
  panel = document.createElement('section')
  panel.id = 'wp-dock'
  panel.dataset.wpFrame = 'dock'
  // the page's window (base.css .wp-window), as the chat's own on the page
  panel.className = 'wp-window wp-chat-panel'
  panel.innerHTML = String(
    html`<header class="wp-window-bar">
        <span class="wp-chat-panel-icon" aria-hidden="true">${raw(CHAT_ICON)}</span
        ><span class="wp-window-name"><span class="wp-window-title"></span></span
        ><span class="wp-unread-badge" hidden></span>
        <button
          type="button"
          class="wp-window-button wp-chat-panel-goto"
          title="Back to the page, where it is"
          aria-label="go to it on the page"
        >
          ↖
        </button>
        <button
          type="button"
          class="wp-window-button wp-chat-panel-close"
          title="Put it back where it is on the page"
          aria-label="put it back"
        >
          ${raw(CLOSE_ICON)}
        </button>
      </header>
      <div class="wp-chat-panel-body"></div>`,
  )
  lift = liftToasts(panel, '--wp-dock-top')
  panel.querySelector('.wp-chat-panel-close')!.addEventListener('click', () => undock())
  // ↖: out of the dock and to the chat where it is on the page, as a link to it goes (scroll.ts)
  panel.querySelector('.wp-chat-panel-goto')!.addEventListener('click', () => {
    const name = current
    undock()
    const win = name && windows().find(w => w.dataset.chat === name)
    if (win) requestAnimationFrame(() => jumpTo(win))
  })
  // above the bar, in the page's root (draw() puts it there while a chat is docked): what the core
  // does with the page's forms and anchors (a form in an agent's message, a link to a message) holds
  // in the panel too
  bottomBar()
  // a window drawn (plugins/chat)
  document.addEventListener('wp-chat-window', () => draw())
  // a window's ↘ (src/pages/dock.ts, copied into its bar): `--dock`, sent to the window. A command
  // does not bubble: taken on its way down
  document.addEventListener(
    'command',
    e => {
      const win = e.target as HTMLElement
      if ((e as Event & { command?: string }).command !== '--dock' || !win.matches?.(DOCKABLE)) return
      toggleDock(win.dataset.chat!)
    },
    { capture: true },
  )
  // the slim bar a docked chat leaves in its place: a click brings it back
  main.addEventListener('click', e => {
    const target = e.target as HTMLElement
    if (target.closest('[data-wp-dock]')) return
    const win = target.closest<HTMLElement>(`${DOCKABLE}[data-wp-docked]`)
    if (win && target.closest('.wp-window-bar') && win.dataset.chat === current) undock()
  })
  document.addEventListener('wp-reveal', reveal)
  api.unread.on(() => draw())
  api.onRendered(() => draw())
  draw()
  if (current) requestAnimationFrame(scrollToLatest)
}
