// The chats' dock, at the bottom right of the window: a bubble for every chat on the page with talk
// in it (and every one the reader moved here), the newest first, with how many of its messages are
// unread; a click opens that chat as a panel above the bubbles. One panel at a time: each is the
// browser's own popover (auto), so opening another closes it, and Esc or a click outside closes it
// too. Nothing opens by itself: when the agent writes, the bubble's count goes up. What the reader
// asks for opens one: a chat they dock, or a chat's "n earlier" line.
//
// A chat is the chat plugin's window where its question is (plugins/chat/client.tsx, marked
// `.wp-chat-window[data-chat]`, its place in `data-place`: open or docked). Its messages and box
// (`.wp-chat`) are moved here whole while it is docked or its panel is open, and back into the
// window after: one element, so what is typed, what is read and what is new go along. The window
// says so with `data-wp-away`, and shows a line in its place. A chat no longer on the page (its form
// removed or renamed) has a bubble too, marked: its talk, read-only, a record (read.ts: nothing in it
// is unread). Something in a chat that doesn't show (in the dock with its
// panel closed, or a message earlier than the few its window shows: `data-earlier`), asked for by a
// link, a toast or a jump (wp-reveal), opens its panel; land() (scroll.ts) brings it into view there.
//
// A bubble's × takes the chat out of the dock: a docked chat goes back into the page, and the bubble
// stays away until the chat has a new message (remembered per reader, by the last message it had).
import type { Api, WpEvent } from '../../define.ts'
import { html } from '../../html.ts'
import { chatsNotShown } from '../../status.ts'
import { chatsShown } from '../read.ts'
import { land, scrollToTarget } from '../scroll'

const MESSAGE = 'chat:message'

/** A chat in the dock: its window on the page, or none (no longer on the page). */
interface Entry {
  name: string
  window: HTMLElement | null
  messages: WpEvent[]
  unread: number
}

const panelId = (name: string) => `wp-chat-panel:${name}`

let main: HTMLElement
let api: Api
let dock: HTMLElement
let row: HTMLElement
const panels = new Map<string, HTMLElement>()
const bubbles = new Map<string, HTMLButtonElement>()
// a chat's messages and box, and the window they belong in
const homeOf = new WeakMap<HTMLElement, HTMLElement>()
// what a reveal opened a panel for: land() takes it there, not the panel's own first place
let revealed: HTMLElement | null = null

const windows = () => [...main.querySelectorAll<HTMLElement>('.wp-chat-window[data-chat]')]
const windowOf = (name: string) => windows().find(w => w.dataset.chat === name) ?? null
const bodyIn = (el: Element) => el.querySelector<HTMLElement>(':scope > .wp-chat')
const dismissKey = (name: string) => `wp-chat-dismissed:${location.pathname}|${name}`
const lastId = (messages: WpEvent[]) => messages[messages.length - 1]?.id ?? ''
const dismissed = (name: string, messages: WpEvent[]) => {
  try {
    return localStorage.getItem(dismissKey(name)) === lastId(messages)
  } catch {
    return false
  }
}
const panelBody = (panel: HTMLElement) => panel.querySelector<HTMLElement>('.wp-chat-panel-body')!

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

/** The panel for a chat: a popover with its name, the way back into the page, and its messages. */
function panelFor(name: string): HTMLElement {
  let panel = panels.get(name)
  if (panel) return panel
  panel = document.createElement('section')
  panel.className = 'wp-chat-panel'
  panel.id = panelId(name)
  panel.popover = 'auto'
  panel.dataset.chat = name
  panel.setAttribute('aria-label', `chat ${name}`)
  panel.innerHTML = String(
    html`<header class="wp-chat-panel-bar">
        <span class="wp-chat-panel-name">${name}</span>
        <span class="wp-chat-panel-tools"></span>
        <button
          type="button"
          class="wp-chat-panel-close"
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
  panel.addEventListener('beforetoggle', e => {
    if ((e as ToggleEvent).newState === 'open') place(name, true)
    else place(name, false)
  })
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
    const target = e.target as HTMLElement
    // back into the page: no longer docked, and the reader taken to where it is
    if (target.closest('[data-wp-chat-undock]')) {
      const win = windowOf(name)
      win?.dispatchEvent(new CustomEvent('wp-chat-undock'))
      panel!.hidePopover()
      if (win) requestAnimationFrame(() => land(win))
    }
    // to its question
    const link = target.closest<HTMLAnchorElement>('a.wp-chat-panel-question')
    if (link) {
      e.preventDefault()
      panel!.hidePopover()
      scrollToTarget(document, decodeURIComponent(link.hash.slice(1)))
    }
  })
  dock.append(panel)
  panels.set(name, panel)
  return panel
}

/**
 * Where a chat's messages and box are: in its panel (`toPanel`) or in its window. Docked, they stay in
 * the panel while it is closed.
 */
function place(name: string, open: boolean) {
  const panel = panels.get(name)
  const win = windowOf(name)
  if (!panel || !win) return
  const host = panelBody(panel)
  const home = win.querySelector<HTMLElement>(':scope > .wp-chat-home')
  if (!home) return
  const toPanel = open || win.dataset.place === 'docked'
  // the window's own (a window drawn anew has a new one): what is in the panel of another goes
  for (const old of host.querySelectorAll<HTMLElement>(':scope > .wp-chat'))
    if (homeOf.get(old) !== win || !win.isConnected) old.remove()
  const body = bodyIn(home) ?? bodyIn(host)
  if (!body) return
  homeOf.set(body, win)
  if (toPanel && body.parentElement !== host) host.append(body)
  if (!toPanel && body.parentElement !== home) home.append(body)
  win.toggleAttribute('data-wp-away', toPanel)
}

/** An orphan's panel: its messages, read-only. Drawn again only when they changed. */
function drawOrphan(panel: HTMLElement, messages: WpEvent[]) {
  const host = panelBody(panel)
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

/** What a panel's bar offers: back into the page, and to a form's question; an orphan neither. */
function drawTools(panel: HTMLElement, entry: Entry) {
  const form = entry.window?.dataset.form
  const kind = !entry.window ? 'orphan' : form ? `form` : 'chat'
  const tools = panel.querySelector<HTMLElement>('.wp-chat-panel-tools')!
  if (tools.dataset.kind === kind) return
  tools.dataset.kind = kind
  panel.toggleAttribute('data-orphan', !entry.window)
  panel.querySelector<HTMLElement>('.wp-chat-panel-note')!.hidden = !!entry.window
  tools.innerHTML = String(
    kind === 'orphan'
      ? html``
      : html`${
            form
              ? html`<a class="wp-chat-panel-question" href="#form:${encodeURIComponent(form)}">↑ the question</a>`
              : ''
          }<button type="button" class="wp-chat-panel-button" data-wp-chat-undock title="Back into the page">
            ↖ page
          </button>`,
  )
  // an orphan's panel had its messages drawn by the dock; a chat's are its window's
  if (entry.window) delete panelBody(panel).dataset.drawn
  if (entry.window) panelBody(panel).querySelector(':scope > .wp-orphan')?.remove()
}

function draw() {
  const events = api.events()
  const chats = byChat(events)
  const unread = new Map<string, number>()
  for (const e of api.unread())
    if (e.type === MESSAGE) unread.set(String(e.data.chat), (unread.get(String(e.data.chat)) ?? 0) + 1)
  const entries: Entry[] = []
  for (const win of windows()) {
    const name = win.dataset.chat!
    if (entries.some(e => e.name === name)) continue
    const messages = chats.get(name) ?? []
    const open = panels.get(name)?.matches(':popover-open')
    const docked = win.dataset.place === 'docked'
    if (!docked && !open && dismissed(name, messages)) continue
    if (messages.length || docked || open)
      entries.push({ name, window: win, messages, unread: unread.get(name) ?? 0 })
  }
  for (const [name, messages] of chatsNotShown(events, chatsShown() ?? new Set()))
    if (messages.length && !entries.some(e => e.name === name) && !dismissed(name, messages))
      entries.push({ name, window: null, messages, unread: 0 })
  // the newest first: those with something unread, then by their latest message
  const latest = (e: Entry) => (e.messages.length ? Date.parse(e.messages[e.messages.length - 1].ts) : Infinity)
  entries.sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || latest(b) - latest(a))

  const names = new Set(entries.map(e => e.name))
  for (const [name, panel] of panels) {
    if (names.has(name)) continue
    if (panel.matches(':popover-open')) panel.hidePopover()
    place(name, false)
    panel.remove()
    panels.delete(name)
    bubbles.get(name)?.parentElement?.remove()
    bubbles.delete(name)
  }
  entries.forEach((entry, i) => {
    const panel = panelFor(entry.name)
    drawTools(panel, entry)
    if (entry.window) place(entry.name, panel.matches(':popover-open'))
    else drawOrphan(panel, entry.messages)
    const bubble = bubbleFor(entry.name)
    bubble.toggleAttribute('data-orphan', !entry.window)
    bubble.title = entry.window ? `open the chat ${entry.name}` : `${entry.name}: no longer on this page`
    bubble.querySelector('.wp-chat-dock-name')!.textContent = entry.window ? entry.name : `⚑ ${entry.name}`
    const badge = bubble.querySelector<HTMLElement>('.wp-chat-dock-badge')!
    badge.textContent = String(entry.unread)
    badge.hidden = !entry.unread
    bubble.setAttribute('aria-label', `chat ${entry.name}${entry.unread ? `, ${entry.unread} unread` : ''}`)
    bubble.nextElementSibling!.setAttribute('aria-label', `remove ${entry.name} from the dock`)
    // in their order, moving only what is out of it (a bubble with the focus keeps it otherwise)
    const item = bubble.parentElement!
    if (row.children[i] !== item) row.insertBefore(item, row.children[i] ?? null)
  })
  dock.hidden = !entries.length
}

function bubbleFor(name: string): HTMLButtonElement {
  let bubble = bubbles.get(name)
  if (bubble) return bubble
  bubble = document.createElement('button')
  bubble.type = 'button'
  bubble.className = 'wp-chat-dock-bubble'
  bubble.dataset.chat = name
  bubble.setAttribute('popovertarget', panelId(name))
  bubble.innerHTML = '<span class="wp-chat-dock-name"></span><span class="wp-chat-dock-badge" hidden></span>'
  // the bubble and its ×, side by side in one pill (a button can't hold another)
  const item = document.createElement('span')
  item.className = 'wp-chat-dock-item'
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'wp-chat-dock-close'
  close.title = 'Remove it from the dock'
  close.textContent = '×'
  close.addEventListener('click', () => dismiss(name))
  item.append(bubble, close)
  bubbles.set(name, bubble)
  return bubble
}

/** The ×: out of the dock, back into the page if it was docked, until a new message comes. */
function dismiss(name: string) {
  const panel = panels.get(name)
  if (panel?.matches(':popover-open')) panel.hidePopover()
  const messages = byChat(api.events()).get(name) ?? []
  try {
    localStorage.setItem(dismissKey(name), lastId(messages))
  } catch {}
  const win = windowOf(name)
  if (win?.dataset.place === 'docked') win.dispatchEvent(new CustomEvent('wp-chat-undock'))
  draw()
}

/**
 * Something asked for in a chat that doesn't show (in the dock with its panel closed, or a message
 * earlier than its window shows), or a docked chat itself (a link to it): its panel opens. land()
 * then scrolls to it there.
 */
function reveal(e: Event) {
  const target = e.target as HTMLElement
  const chatOwn = target.closest<HTMLElement>('.wp-chat')
  const win = chatOwn
    ? (homeOf.get(chatOwn) ?? chatOwn.closest<HTMLElement>('.wp-chat-window'))
    : target.matches('[data-block=chat-thread], .wp-chat-block')
      ? target.querySelector<HTMLElement>('.wp-chat-window')
      : null
  if (!win) return
  const name = win.dataset.chat!
  // shown where it is (a form's chat folded with its form opens there: waiting.ts), unless the
  // window leaves it out for being earlier than the few it shows
  const earlier = !!target.closest('[data-earlier]')
  if (win.dataset.place === 'open' && !win.hasAttribute('data-wp-away') && !earlier) return
  revealed = target
  openPanel(name)
}

/** A chat's panel, open: one the reader asked for (wp-chat-open: docked, its earlier ones), or a reveal. */
function openPanel(name: string) {
  draw()
  const panel = panels.get(name) ?? panelFor(name)
  if (!panel.matches(':popover-open')) panel.showPopover()
  // its bubble too, for a chat that had none (no talk yet, or taken out with ×)
  draw()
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
  dock.append(row)
  // in the page's root, after its content: what the core does with the page's forms and anchors (a
  // form in an agent's message, a link to a message) holds in a panel too; #wp-main alone is drawn
  // anew on an update
  ;(main.closest('#wp-root') ?? document.body).append(dock)
  // a window drawn, docked or brought back (plugins/chat)
  document.addEventListener('wp-chat-window', () => draw())
  // its panel asked for (plugins/chat: docked, or its "n earlier" line)
  document.addEventListener('wp-chat-open', e => {
    const name = (e.target as HTMLElement).dataset?.chat
    if (name) openPanel(name)
  })
  document.addEventListener('wp-reveal', reveal)
  api.events.on(() => draw())
  api.unread.on(() => draw())
  api.onRendered(() => draw())
  draw()
}
