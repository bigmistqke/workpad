// The chats' dock, at the bottom right of the window: a bubble for every chat the reader put there,
// the newest first, with how many of its messages are unread; a click opens that chat as a panel
// above the bubbles. One panel at a time: each is the browser's own popover (auto), so opening
// another closes it, and Esc or a click outside closes it too. Nothing opens by itself: when the
// agent writes, the bubble's count goes up. A bubble's × takes its chat out of the dock. Which chats
// are in it is the reader's, kept per page in this browser.
//
// At the end of the row, a pill with a speech bubble opens a list of every chat on the page, each with its title and
// how many of its messages are unread; a click on one adds it to the dock and opens its panel.
// The pill counts what is unread in the chats not in the dock: while there are any, it is the
// overview's count pill (base.css .wp-count-pill), solid, the number beside the speech bubble.
//
// How many are unread is said the same everywhere a chat is named: the badge (`badge()`, base.css
// .wp-unread-badge), an accent pill with the number, only while there are any: on a bubble, a row
// of the list, a panel's bar, a chat window's bar and a finished question's bar for it
// (right-aligned, left of its ↘). A bar names its chat by its title only: no count, no last line.
//
// A chat is the chat plugin's window where its question is (plugins/chat/client.tsx, marked
// `.wp-chat-window[data-chat]`). It stays there while the chat is in the dock (marked
// `data-wp-docked`, its ↘ lit); its panel holds a second drawing of the chat's messages and box,
// asked of the window with `wp-chat-view`. The window's ↘, and its "n earlier" line, add it to the
// dock and open its panel (`wp-chat-dock`). A chat no longer on the page (its form removed or
// renamed) is in the list too, marked: its talk, read-only, a record (read.ts: nothing in it is
// unread). A finished question (page/waiting.ts) hides its chats' windows, and the bar at its
// foot for each docks it as the ↘ does (lit as the ↘ is: marked `data-wp-docked` here too). A message the window leaves out (earlier than the few it shows,
// `data-earlier`, or any, in a finished question's box), asked for
// by a link, a toast or a jump (wp-reveal), adds its chat to the dock and opens its panel, and land()
// (scroll.ts) brings that message into view in there.
import type { Api, WpEvent } from '../../define.ts'
import { html } from '../../html.ts'
import { CHAT_ICON } from '../../icons.ts'
import { chatsNotShown } from '../../status.ts'
import { chatsShown } from '../read.ts'
import { land, scrollToTarget } from '../scroll'

const MESSAGE = 'chat:message'
const LIST = 'wp-chat-list'

/** A chat on the page, or one no longer on it (`window` none). */
interface Entry {
  name: string
  window: HTMLElement | null
  messages: WpEvent[]
  unread: number
}

const panelId = (name: string) => `wp-chat-panel:${name}`

/** What a chat is called where it shows: its title (its block's label, plugins/chat), else its name. */
const titleOf = (e: Entry) => e.window?.dataset.title || e.name

let main: HTMLElement
let api: Api
let dock: HTMLElement
let row: HTMLElement
let more: HTMLButtonElement
let list: HTMLElement
const panels = new Map<string, HTMLElement>()
const bubbles = new Map<string, HTMLButtonElement>()
// what a reveal opened a panel for: land() takes it there, not the panel's own first place
let revealed: HTMLElement | null = null

const windows = () => [...main.querySelectorAll<HTMLElement>('.wp-chat-window[data-chat]')]
const windowOf = (name: string) => windows().find(w => w.dataset.chat === name) ?? null
const panelBody = (panel: HTMLElement) => panel.querySelector<HTMLElement>('.wp-chat-panel-body')!

// the chats in the dock, the last added first: per page, in this browser
const dockKey = () => `wp-chat-dock:${location.pathname}`
function docked(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(dockKey()) ?? '[]')
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : []
  } catch {
    return []
  }
}
function setDocked(names: string[]) {
  try {
    if (names.length) localStorage.setItem(dockKey(), JSON.stringify(names))
    else localStorage.removeItem(dockKey())
  } catch {
    /* storage unavailable */
  }
}

/** Each chat's messages as shown: a correction in the place of what it corrects. */
function byChat(events: WpEvent[]) {
  const all = events.filter(e => e.type === MESSAGE && typeof e.data?.chat === 'string')
  const replaced = new Set(
    all
      .map(e => e.data.replaces)
      .filter(Boolean)
      .map(String),
  )
  const chats = new Map<string, WpEvent[]>()
  for (const e of all) {
    if (replaced.has(e.id)) continue
    const chat = String(e.data.chat)
    chats.set(chat, [...(chats.get(chat) ?? []), e])
  }
  return chats
}

/** Every chat: those on the page in their order, then those no longer on it. */
function entries(): Entry[] {
  const events = api.events()
  const chats = byChat(events)
  const unread = new Map<string, number>()
  for (const e of api.unread())
    if (e.type === MESSAGE) unread.set(String(e.data.chat), (unread.get(String(e.data.chat)) ?? 0) + 1)
  const out: Entry[] = []
  for (const win of windows()) {
    const name = win.dataset.chat!
    if (out.some(e => e.name === name)) continue
    out.push({ name, window: win, messages: chats.get(name) ?? [], unread: unread.get(name) ?? 0 })
  }
  for (const [name, messages] of chatsNotShown(events, chatsShown() ?? new Set()))
    if (messages.length && !out.some(e => e.name === name)) out.push({ name, window: null, messages, unread: 0 })
  return out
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
  el.textContent = unread ? String(unread) : ''
  el.hidden = !unread
}

/** The panel for a chat: a popover with its name, the way to it on the page, and its messages. */
function panelFor(name: string): HTMLElement {
  let panel = panels.get(name)
  if (panel) return panel
  panel = document.createElement('section')
  // the page's window (base.css .wp-window), as the chat's own on the page
  panel.className = 'wp-window wp-chat-panel'
  panel.id = panelId(name)
  panel.popover = 'auto'
  panel.dataset.chat = name
  panel.setAttribute('aria-label', `chat ${name}`)
  panel.innerHTML = String(
    html`<header class="wp-window-bar">
        <span class="wp-window-name"><span class="wp-window-title">${name}</span></span
        ><span class="wp-unread-badge" hidden></span>
        <button
          type="button"
          class="wp-window-button"
          data-wp-chat-goto
          title="Go to where it is on the page"
          aria-label="go to it on the page"
        >
          ↖
        </button>
        <button
          type="button"
          class="wp-window-button"
          popovertarget="${panelId(name)}"
          popovertargetaction="hide"
          title="Close (Esc)"
          aria-label="Close"
        >
          ✕
        </button>
      </header>
      <p class="wp-chat-panel-note" hidden>⚑ Its question is no longer on this page. The talk is kept here.</p>
      <div class="wp-chat-panel-body"></div>`,
  )
  panel.addEventListener('toggle', e => {
    if ((e as ToggleEvent).newState !== 'open') return
    // where to read from: the first message not read yet, else the latest
    const scroller = panel.querySelector<HTMLElement>('.wp-chat-panel-body > *')
    const asked = revealed && panel.contains(revealed)
    revealed = null
    if (!scroller || asked) return
    const unread = new Set(api.unread().map(m => m.id))
    const first = [...scroller.querySelectorAll<HTMLElement>('[data-wp-message]')].find(m =>
      unread.has(m.dataset.wpMessage!),
    )
    if (first) scroller.scrollTop += first.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8
    else scroller.scrollTop = scroller.scrollHeight
  })
  panel.addEventListener('click', e => {
    if (!(e.target as HTMLElement).closest('[data-wp-chat-goto]')) return
    panel!.hidePopover()
    goTo(name)
  })
  dock.append(panel)
  panels.set(name, panel)
  return panel
}

/** To where a chat is on the page: a form's chat to its question, another to its window. */
function goTo(name: string) {
  const win = windowOf(name)
  if (!win) return
  if (win.dataset.form) scrollToTarget(document, `form:${win.dataset.form}`)
  else land(win)
}

/** What is in a chat's panel: its window's drawing of it (asked for, `wp-chat-view`), or an orphan's talk. */
function fill(panel: HTMLElement, entry: Entry) {
  const host = panelBody(panel)
  panel.toggleAttribute('data-orphan', !entry.window)
  panel.querySelector<HTMLElement>('.wp-chat-panel-note')!.hidden = !!entry.window
  panel.querySelector<HTMLElement>('[data-wp-chat-goto]')!.hidden = !entry.window
  badge(panel.querySelector<HTMLElement>(':scope > .wp-window-bar > .wp-unread-badge')!, entry.unread)
  panel.querySelector('.wp-window-title')!.textContent = titleOf(entry)
  if (!entry.window) return drawOrphan(host, entry.messages)
  delete host.dataset.drawn
  const ask = new CustomEvent<{ view?: HTMLElement }>('wp-chat-view', { detail: {} })
  entry.window.dispatchEvent(ask)
  const view = ask.detail.view
  if (view && host.firstElementChild !== view) host.replaceChildren(view)
}

/** An orphan's panel: its messages, read-only. Drawn again only when they changed. */
function drawOrphan(host: HTMLElement, messages: WpEvent[]) {
  const key = messages.map(m => `${m.id}:${String(m.data.text ?? '')}`).join('\n')
  if (host.dataset.drawn === key) return
  host.dataset.drawn = key
  host.innerHTML = String(
    html`<div class="wp-orphan">
      ${messages.map(m => {
        const who = m.from === 'cli' ? 'agent' : 'you'
        return html`<div class="wp-orphan-message" data-from="${who}">
          <span class="wp-orphan-who">${who}</span><span class="wp-orphan-text">${String(m.data.text ?? '')}</span>
        </div>`
      })}
    </div>`,
  )
}

/**
 * The list of every chat (the (…) pill's): its title, and how many are unread or that it is in the
 * dock; a click on it docks it. Beside it a ↖, as a panel's, to where it is on the page (none for a
 * chat no longer on it).
 */
function drawList(all: Entry[], inDock: Set<string>) {
  const rows = list.querySelector<HTMLElement>('.wp-chat-list-rows')!
  const key = JSON.stringify(all.map(e => [e.name, titleOf(e), !!e.window, inDock.has(e.name), e.unread]))
  if (rows.dataset.drawn === key) return
  rows.dataset.drawn = key
  rows.innerHTML = String(
    html`${all.map(e => {
      const status = inDock.has(e.name) ? html`<span class="wp-chat-list-in">in the dock</span>` : ''
      const unread = e.unread ? html`<span class="wp-unread-badge">${String(e.unread)}</span>` : ''
      // the ↖ first, before the title, so the eye finds it at the start of every row; a chat no
      // longer on the page has nowhere to go: an empty slot keeps the titles in line
      return html`<div class="wp-chat-list-item">
        ${
          e.window
            ? html`<button
                type="button"
                class="wp-window-button wp-chat-list-goto"
                data-chat="${e.name}"
                title="Go to where it is on the page"
                aria-label="go to ${titleOf(e)} on the page"
              >
                ↖
              </button>`
            : html`<span class="wp-chat-list-goto" aria-hidden="true"></span>`
        }<button
          type="button"
          class="wp-chat-list-row"
          data-chat="${e.name}"
          ${e.window ? '' : html`data-orphan`}
          title="${e.window ? 'Add it to the dock' : `${e.name}: no longer on this page`}"
        >
          <span class="wp-chat-list-title">${e.window ? titleOf(e) : `⚑ ${e.name}`}</span>${status}${unread}
        </button>
      </div>`
    })}`,
  )
}

function draw() {
  const all = entries()
  const known = new Map(all.map(e => [e.name, e]))
  const inDock = docked().filter(name => known.has(name))
  const dockSet = new Set(inDock)
  // the dock's own: those with something unread, then by their latest message
  const latest = (e: Entry) => (e.messages.length ? Date.parse(e.messages[e.messages.length - 1].ts) : Infinity)
  const shown = inDock.map(name => known.get(name)!)
  shown.sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || latest(b) - latest(a))

  for (const [name, panel] of panels) {
    if (known.has(name)) continue
    if (panel.matches(':popover-open')) panel.hidePopover()
    panel.remove()
    panels.delete(name)
  }
  for (const [name, bubble] of bubbles) {
    if (dockSet.has(name)) continue
    bubble.parentElement?.remove()
    bubbles.delete(name)
  }
  for (const win of windows()) {
    const on = dockSet.has(win.dataset.chat!)
    win.toggleAttribute('data-wp-docked', on)
    win.querySelector('[data-wp-chat-dock]')?.setAttribute('aria-pressed', String(on))
  }
  // a finished question's bar for the chat (page/waiting.ts): its ↘ lit too
  for (const bar of main.querySelectorAll<HTMLElement>('.wp-folded-chat[data-chat]'))
    bar.toggleAttribute('data-wp-docked', dockSet.has(bar.dataset.chat!))
  for (const [name, panel] of panels) fill(panel, known.get(name)!)
  shown.forEach((entry, i) => {
    const panel = panelFor(entry.name)
    fill(panel, entry)
    const bubble = bubbleFor(entry.name)
    bubble.toggleAttribute('data-orphan', !entry.window)
    bubble.title = entry.window ? `open the chat ${entry.name}` : `${entry.name}: no longer on this page`
    bubble.querySelector('.wp-chat-dock-name')!.textContent = entry.window ? titleOf(entry) : `⚑ ${entry.name}`
    badge(bubble.querySelector<HTMLElement>('.wp-unread-badge')!, entry.unread)
    bubble.setAttribute('aria-label', `chat ${entry.name}${entry.unread ? `, ${entry.unread} unread` : ''}`)
    bubble.nextElementSibling!.setAttribute('aria-label', `remove ${entry.name} from the dock`)
    // in their order after the (…), moving only what is out of it (a bubble with the focus keeps it
    // otherwise)
    const item = bubble.parentElement!
    if (row.children[i + 1] !== item) row.insertBefore(item, row.children[i + 1] ?? null)
  })
  // the (…): what is unread in the chats not in the dock
  const elsewhere = all.filter(e => !dockSet.has(e.name)).reduce((n, e) => n + e.unread, 0)
  badge(more.querySelector<HTMLElement>('.wp-chat-more-count')!, elsewhere)
  more.classList.toggle('wp-count-pill', elsewhere > 0)
  more.setAttribute('aria-label', `all chats${elsewhere ? `, ${elsewhere} unread elsewhere` : ''}`)
  drawList(all, dockSet)
  dock.hidden = !all.length
}

function bubbleFor(name: string): HTMLButtonElement {
  let bubble = bubbles.get(name)
  if (bubble) return bubble
  bubble = document.createElement('button')
  bubble.type = 'button'
  bubble.className = 'wp-chat-dock-bubble'
  bubble.dataset.chat = name
  bubble.setAttribute('popovertarget', panelId(name))
  bubble.innerHTML = '<span class="wp-chat-dock-name"></span><span class="wp-unread-badge" hidden></span>'
  // the bubble and its ×, side by side in one pill (a button can't hold another)
  const item = document.createElement('span')
  item.className = 'wp-chat-dock-item'
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'wp-chat-dock-close'
  close.title = 'Remove it from the dock'
  close.textContent = '×'
  close.addEventListener('click', () => undock(name))
  item.append(bubble, close)
  bubbles.set(name, bubble)
  return bubble
}

/** Into the dock (first), its panel open; the list closes as it opens (one popover at a time). */
function add(name: string) {
  setDocked([name, ...docked().filter(n => n !== name)])
  draw()
  const panel = panels.get(name)
  if (panel && !panel.matches(':popover-open')) panel.showPopover()
}

/** The ×: out of the dock. */
function undock(name: string) {
  const panel = panels.get(name)
  if (panel?.matches(':popover-open')) panel.hidePopover()
  setDocked(docked().filter(n => n !== name))
  draw()
}

/**
 * A message the window leaves out (earlier than the few it shows), asked for by a link, a pill or a
 * jump: its chat into the dock, its panel open, and the panel's drawing of the message is what to
 * land on (the event's detail: scroll.ts reveal).
 */
function reveal(e: Event) {
  const target = e.target as HTMLElement
  // or any of its messages, when the window is in a finished question's box, which shows none of them
  // (page/waiting.ts)
  if (!target.closest?.('.wp-chat-home [data-earlier], form[data-wp-folded] .wp-chat-home [data-wp-id]')) return
  const win = target.closest<HTMLElement>('.wp-chat-window[data-chat]')
  const id = target.closest<HTMLElement>('[data-wp-id]')?.dataset.wpId
  if (!win || !id) return
  const name = win.dataset.chat!
  add(name)
  const copy = panels.get(name)?.querySelector<HTMLElement>(`[data-wp-id="${CSS.escape(id)}"]`)
  if (!copy) return
  revealed = copy
  const detail = (e as CustomEvent<{ land?: HTMLElement } | null>).detail
  if (detail) detail.land = copy
}

export function trackDock(root: HTMLElement, core: Api) {
  main = root
  api = core
  dock = document.createElement('div')
  dock.id = 'wp-chat-dock'
  dock.hidden = true
  row = document.createElement('nav')
  row.className = 'wp-chat-dock-row'
  row.setAttribute('aria-label', 'chats')
  // the (…): first in the row, so at its end, in the corner (the row runs from the right)
  const item = document.createElement('span')
  item.className = 'wp-chat-dock-item'
  more = document.createElement('button')
  more.type = 'button'
  more.className = 'wp-chat-dock-bubble wp-chat-more'
  more.title = 'All the chats on this page'
  more.setAttribute('popovertarget', LIST)
  more.innerHTML = `<span class="wp-chat-dock-name wp-chat-more-icon">${CHAT_ICON}</span><span class="wp-chat-more-count" hidden></span>`
  item.append(more)
  row.append(item)
  list = document.createElement('section')
  list.id = LIST
  list.className = 'wp-chat-list'
  list.popover = 'auto'
  list.setAttribute('aria-label', 'chats on this page')
  list.innerHTML = '<h2 class="wp-chat-list-head">Chats on this page</h2><div class="wp-chat-list-rows"></div>'
  list.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const goto = target.closest<HTMLElement>('.wp-chat-list-goto')
    if (goto) {
      list.hidePopover()
      return goTo(goto.dataset.chat!)
    }
    const pick = target.closest<HTMLElement>('.wp-chat-list-row')
    if (pick) add(pick.dataset.chat!)
  })
  dock.append(row, list)
  // in the page's root, after its content: what the core does with the page's forms and anchors (a
  // form in an agent's message, a link to a message) holds in a panel too; #wp-main alone is drawn
  // anew on an update
  ;(main.closest('#wp-root') ?? document.body).append(dock)
  // a window drawn (plugins/chat)
  document.addEventListener('wp-chat-window', () => draw())
  // a window's ↘ or "n earlier": into the dock, its panel open
  document.addEventListener('wp-chat-dock', e => {
    const name = (e.target as HTMLElement).dataset?.chat
    if (name) add(name)
  })
  document.addEventListener('wp-reveal', reveal)
  api.events.on(() => draw())
  api.unread.on(() => draw())
  api.onRendered(() => draw())
  draw()
}
