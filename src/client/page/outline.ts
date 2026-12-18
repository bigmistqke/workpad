/**
 * The page's table of contents panel, opened from the bar, with its questions and chats.
 *
 * ☰ in the page's bar (bar.ts) opens the page's table of contents above it, numbered as the page is
 * (base.css counts the page's own headings): a line per `##` and `###`, its number (2, 2.1) in a
 * column of its own and its text in the page's serif, a `##` in the strong weight. Under a heading,
 * a line per question (a form) and per chat that is not a question's own, muted, starting where the
 * heading's text starts. A question's own chat is on the question's line: its unread as a pill, or
 * how many messages it holds. At a line's end, flush with the panel's edge, the page's pills: a
 * unread messages; before a question's title a little box: empty while it waits (its row bright), ticked once decided. The page's own chat last. The
 * section the reader is reading is lit at the panel's left edge, following the scroll
 * while the panel is open.
 *
 * At its foot, All | Questions & chats | Needs you: All, every heading; Questions & chats, only the
 * headings that hold a question or a chat, and those; Needs you (the default), only what waits for
 * the reader (an open question, unread messages) and its headings. Which one is the reader's, kept
 * in this browser.
 *
 * A heading's line goes to the heading. A question's line goes to the question (as the bar's pill
 * does: waiting.ts jumpToWaiting); its chat's count, and a chat's line, to the chat, open in place (a
 * finished question opens again around it), the messages they came for marked. A docked chat's
 * line shows it in the dock. On hover of a line with a chat, its ↘ docks that chat, or puts it
 * back, as the chat's own ↘ on the page does: it is a button that sends `--dock` to the chat's window
 * (plugins/dock takes it), and whether the chat is docked is read off its window (`data-wp-docked`). The
 * panel closes on a pick. It is the browser's own popover (auto): Esc and a click outside close it.
 * Opened after the docked chat, which is a popover too (plugins/dock), it is drawn above it.
 */
import type { Api, FormState } from '../../define.ts'
import { html, raw } from '../../html.ts'
import { BOX_ICON, CHAT_ICON, QUESTION_ICON } from '../../icons.ts'
import { jumpTo } from '../scroll'
import { bottomBar } from './bar'
import { liftToasts } from './lift'
import { chatsOf, openInPlace } from './waiting'
import { question } from './question'
import { unfoldTo } from './window'
import { windowId } from './window-buttons'

const ID = 'wp-outline'
const FILTER_KEY = 'wp-outline-filter'
// the chat at the bottom of every page (plugins/chat PAGE_CHAT)
const PAGE_CHAT = 'page'

type Filter = 'all' | 'talk' | 'needs'
const FILTERS: { which: Filter; label: string }[] = [
  { which: 'all', label: 'All' },
  { which: 'talk', label: 'Questions & chats' },
  { which: 'needs', label: 'Needs you' },
]

let main: HTMLElement
let api: Api
let panel: HTMLElement
let rows: HTMLElement

function filter(): Filter {
  try {
    const kept = localStorage.getItem(FILTER_KEY)
    return kept === 'all' || kept === 'talk' ? kept : 'needs'
  } catch {
    return 'needs'
  }
}
function setFilter(to: Filter) {
  try {
    if (to === 'needs') localStorage.removeItem(FILTER_KEY)
    else localStorage.setItem(FILTER_KEY, to)
  } catch {
    /* storage unavailable */
  }
}

type Chat = { kind: 'chat'; win: HTMLElement; unread: number; messages: number; needs: boolean; page?: boolean }

/** A line of the contents, before it is drawn. */
type Line =
  | { kind: 'heading'; el: HTMLElement; level: 2 | 3; number: string; text: string }
  | {
      kind: 'form'
      form: HTMLFormElement
      state: FormState | undefined
      needs: boolean
      /** its own chat, drawn on its line: a question's talk is the question's, not a line of its own */
      own?: Chat
    }
  | Chat

const DONE: FormState[] = ['received', 'handled', 'settled']

/** Not inside a chat's messages (a question an agent asked in one is its chat's). */
const ofPage = (el: Element) => !el.closest('.wp-chat')

const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

const textOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/** The page's own `##` and `###` (direct children of main, as base.css numbers them). */
const readingArea = () => main.closest<HTMLElement>('.wp-body') ?? main
const headingEls = () => [...main.querySelectorAll<HTMLElement>(':scope > h2, :scope > h3')]

/** The page's own `##` and `###`, with their numbers as the page shows them. */
function headings(): Extract<Line, { kind: 'heading' }>[] {
  let h2 = 0
  let h3 = 0
  return headingEls().map(el => {
    if (el.tagName === 'H2') {
      h2++
      h3 = 0
      return { kind: 'heading', el, level: 2, number: String(h2), text: textOf(el) }
    }
    h3++
    return { kind: 'heading', el, level: 3, number: `${h2}.${h3}`, text: textOf(el) }
  })
}

/** The page's contents, top to bottom, with what needs the reader marked; the page's chat last. */
function contents(): Line[] {
  const states = new Map(api.forms().map(f => [f.form as Element, f.state]))
  const messages = new Map<string, number>()
  for (const e of api.events())
    if (e.type === 'chat:message' && !e.data.replaces)
      messages.set(String(e.data.chat), (messages.get(String(e.data.chat)) ?? 0) + 1)
  const chatLine = (win: HTMLElement): Chat => {
    // what waits for the reader in its window: its unread messages
    const n = api.attentionIn(win).length
    return { kind: 'chat', win, unread: n, messages: messages.get(win.dataset.chat!) ?? 0, needs: n > 0 }
  }
  // headings, questions and chats of their own, in the page's order
  const items: { el: HTMLElement; line?: Line }[] = [
    ...headings().map(line => ({ el: line.el, line })),
    // in the reading area: the content, and what is no longer on it after it (page/gone.ts)
    ...[...readingArea().querySelectorAll<HTMLElement>('form[name], .wp-chat-window[data-chat]:not([data-form])')]
      .filter(ofPage)
      .map(el => ({ el })),
  ]
  items.sort((a, b) => (a.el === b.el ? 0 : before(a.el, b.el) ? -1 : 1))
  const out: Line[] = []
  let pageChat: Chat | null = null
  for (const { el, line } of items) {
    if (line) out.push(line)
    else if (el instanceof HTMLFormElement) {
      const state = states.get(el)
      const chats = chatsOf(el).map(chatLine)
      const own = chats.find(c => c.win.dataset.chat === el.getAttribute('name'))
      const others = chats.filter(c => c !== own)
      out.push({ kind: 'form', form: el, state, own, needs: state === 'open' || !!own?.needs }, ...others)
    } else if (el.dataset.chat === PAGE_CHAT) pageChat = { ...chatLine(el), page: true }
    else out.push(chatLine(el))
  }
  if (pageChat) out.push(pageChat)
  return out
}

/**
 * What a filter keeps: with All, everything; else the questions and chats it keeps (with Needs you,
 * only those that wait for the reader) and the headings above them, a `##` with its `###`.
 */
function kept(all: Line[], which: Filter): Line[] {
  if (which === 'all') return all
  const out: Line[] = []
  let h2: Line | null = null
  let h3: Line | null = null
  for (const line of all) {
    if (line.kind === 'heading') {
      if (line.level === 2) [h2, h3] = [line, null]
      else h3 = line
      continue
    }
    if (which === 'needs' && !line.needs) continue
    // the page's chat is under none of them
    if (!(line.kind === 'chat' && line.page)) {
      if (h2) out.push(h2)
      if (h3) out.push(h3)
      h2 = h3 = null
    }
    out.push(line)
  }
  return out
}

/** A chat's name in the contents: its title, else its name. */
const chatName = (win: HTMLElement) => win.dataset.title || win.dataset.chat!

/** A chat's count at a line's end: its unread messages as the page's pill, else how many it holds, muted. */
const chatCount = (chat: Chat) =>
  chat.unread
    ? html`<span class="wp-count-pill" data-kind="unread" title="${`${chat.unread} unread`}"
        >${raw(CHAT_ICON)}${String(chat.unread)}</span
      >`
    : chat.messages
      ? html`<span class="wp-outline-note" title="${`${chat.messages} messages`}"
          >${raw(CHAT_ICON)}${String(chat.messages)}</span
        >`
      : ''

/**
 * The ↘ of a line with a chat: docks it, or puts it back, sending `--dock` to its window as the
 * window's own ↘ does (plugins/dock); shown on hover, or while it is docked.
 */
function dockButton(chat: Chat | undefined) {
  if (!chat) return html`<span></span>`
  const docked = chat.win.hasAttribute('data-wp-docked')
  return html`<button
    type="button"
    class="wp-outline-dock"
    data-dock="${chat.win.dataset.chat!}"
    command="--dock"
    commandfor="${windowId(chat.win)}"
    aria-pressed="${String(docked)}"
    title="${docked ? 'Put it back on the page' : 'Dock it: keep it at the bottom right while you scroll'}"
    aria-label="${docked ? 'put back' : 'dock'}"
  >
    ↘
  </button>`
}

/** A line: its number (a heading's), its text, its ↘, and what it says at its end. */
function drawLine(line: Line, i: number) {
  if (line.kind === 'heading') {
    const id = line.el.id
    return html`<div
      class="wp-outline-line"
      data-row="${String(i)}"
      data-kind="heading"
      data-level="${String(line.level)}"
    >
      <span class="wp-outline-no">${line.number}</span
      ><a class="wp-outline-title" ${id ? html`href="${`#${id}`}"` : ''} title="${line.text}">${line.text}</a>
    </div>`
  }
  if (line.kind === 'form') {
    const done = !!line.state && DONE.includes(line.state)
    const open = line.state === 'open'
    const own = line.own && (line.own.unread || line.own.messages) ? line.own : undefined
    const title = question(line.form)
    return html`<div
      class="wp-outline-line"
      data-row="${String(i)}"
      data-kind="form"
      data-form="${line.form.getAttribute('name') ?? ''}"
      ${done && !open ? html`data-done` : ''}
    >
      ${
        open
          ? html`<span class="wp-outline-open" title="waiting for your answer">${raw(BOX_ICON)}</span>`
          : done
            ? html`<span class="wp-outline-done" title="decided">${raw(QUESTION_ICON)}</span>`
            : ''
      }<button type="button" class="wp-outline-title" title="${title}">${title}</button>${dockButton(own)}<span
        class="wp-outline-end"
        >${
          own
            ? html`<button
                type="button"
                class="wp-outline-talk"
                title="${own.unread ? 'Open its chat at what you haven’t read' : 'Open its chat'}"
              >
                ${chatCount(own)}
              </button>`
            : ''
        }</span
      >
    </div>`
  }
  const name = chatName(line.win)
  return html`<div class="wp-outline-line" data-row="${String(i)}" data-kind="chat" data-chat="${line.win.dataset.chat!}">
      <button type="button" class="wp-outline-title" title="${name}">${name}</button>${dockButton(line)}<span
        class="wp-outline-end"
        >${chatCount(line)}</span
      >
    </div>`
}

let shown: Line[] = []

/** The heading the reader is reading: the last whose top is in the view's top quarter, or above it. */
function reading(): HTMLElement | null {
  const nav = document.querySelector<HTMLElement>('.wp-nav')?.getBoundingClientRect().height ?? 0
  const top = Math.max(nav + 24, innerHeight / 4)
  let at: HTMLElement | null = null
  for (const h of headingEls()) {
    if (h.getBoundingClientRect().top > top) break
    at = h
  }
  return at
}

/** The section being read, lit; when its line is not shown (a filter), the `##` it is under. */
function light() {
  for (const l of rows.querySelectorAll('.wp-outline-line[data-here]')) l.removeAttribute('data-here')
  let h = reading()
  while (h) {
    const at = shown.findIndex(l => l.kind === 'heading' && l.el === h)
    if (at >= 0) return rows.querySelector(`.wp-outline-line[data-row="${at}"]`)?.setAttribute('data-here', '')
    if (h.tagName !== 'H3') return
    let up = h.previousElementSibling
    while (up && up.tagName !== 'H2') up = up.previousElementSibling
    h = up as HTMLElement | null
  }
}

/** Drawn while it is open, and as it opens (`opening`: not open yet). */
function draw(opening = false) {
  if (!opening && !panel.matches(':popover-open')) return
  const which = filter()
  shown = kept(contents(), which)
  rows.innerHTML = String(
    shown.length
      ? html`${shown.map(drawLine)}`
      : html`<p class="wp-outline-empty">
          ${which === 'needs' ? 'Nothing waits for you here.' : 'No questions or chats on this page.'}
        </p>`,
  )
  for (const b of panel.querySelectorAll<HTMLElement>('.wp-outline-filter button'))
    b.setAttribute('aria-pressed', String(b.dataset.filter === which))
  light()
}

/** A chat open where it is, the messages the reader came for marked; the page at its question. */
function goToChat(win: HTMLElement) {
  if (win.hasAttribute('data-wp-docked')) return
  openInPlace(win)
  // folded by the reader (page/window.ts), and the form it is in: unfolded, to read it
  unfoldTo(win)
  const unread = new Set(api.attentionIn(win).map(i => i.id))
  for (const m of document.querySelectorAll('.wp-chat-message.wp-chat-fresh')) m.classList.remove('wp-chat-fresh')
  const fresh = [...win.querySelectorAll<HTMLElement>('.wp-chat-home [data-wp-message]')].filter(m =>
    unread.has(m.dataset.wpMessage!),
  )
  for (const m of fresh) m.classList.add('wp-chat-fresh')
  // its question whole when it fits in the view with it; else the chat, from its first new message
  const form = win.closest<HTMLFormElement>('form')
  const room = innerHeight - (document.querySelector<HTMLElement>('.wp-nav')?.getBoundingClientRect().height ?? 0) - 80
  // (a finished question: to its card, which doesn't unfold it as going to the question does)
  if (form && form.getBoundingClientRect().height <= room)
    jumpTo(form.querySelector<HTMLElement>(':scope > .wp-folded') ?? form)
  else jumpTo(fresh[0] ?? win)
}

export function trackOutline(root: HTMLElement, core: Api) {
  main = root
  api = core
  const bar = bottomBar()
  panel = document.createElement('section')
  panel.id = ID
  panel.dataset.wpFrame = 'outline'
  panel.className = 'wp-outline'
  panel.popover = 'auto'
  panel.setAttribute('aria-label', "the page's contents")
  panel.innerHTML = String(
    html`<nav class="wp-outline-rows"></nav>
      <div class="wp-outline-foot">
        <div class="wp-outline-filter" role="group" aria-label="Show">
          ${FILTERS.map(f => html`<button type="button" data-filter="${f.which}">${f.label}</button>`)}
        </div>
      </div>`,
  )
  rows = panel.querySelector('.wp-outline-rows')!
  bar.el.before(panel)
  bar.menu.setAttribute('popovertarget', ID)
  bar.menu.setAttribute('aria-expanded', 'false')
  // the lit section follows the page's scroll while it is open, once a frame at most
  let frame = 0
  const follow = () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        light()
      })
  }
  // before it shows or goes (toggle comes a task later)
  panel.addEventListener('beforetoggle', e => {
    const open = (e as ToggleEvent).newState === 'open'
    bar.menu.setAttribute('aria-expanded', String(open))
    bar.menu.toggleAttribute('data-open', open)
    if (open) {
      draw(true)
      addEventListener('scroll', follow, { passive: true })
    } else removeEventListener('scroll', follow)
  })
  // the toasts sit above it while it is open (lift.ts)
  const lift = liftToasts(panel, '--wp-outline-top')
  panel.addEventListener('toggle', e => {
    lift()
    // the lit line in view in a long contents
    const here = rows.querySelector<HTMLElement>('[data-here]')
    if ((e as ToggleEvent).newState !== 'open' || !here) return
    const [r, h] = [rows.getBoundingClientRect(), here.getBoundingClientRect()]
    if (h.top < r.top || h.bottom > r.bottom) rows.scrollTop += h.top - r.top - (r.height - h.height) / 2
  })
  panel.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const pick = target.closest<HTMLElement>('.wp-outline-filter button')
    if (pick) {
      setFilter(pick.dataset.filter as Filter)
      return draw()
    }
    // a line's ↘: the panel closes on the dock, and the press goes on to send `--dock` to the chat's
    // window (not cancelled: the command is the click's default)
    if (target.closest('.wp-outline-dock')) return panel.hidePopover()
    const line = shown[Number(target.closest<HTMLElement>('.wp-outline-line')?.dataset.row)]
    if (!line) return
    e.preventDefault()
    panel.hidePopover()
    // a question's chat count: its chat, open in place
    if (line.kind === 'form' && line.own && target.closest('.wp-outline-talk')) return goToChat(line.own.win)
    if (line.kind === 'heading') jumpTo(line.el)
    else if (line.kind === 'form') jumpTo(line.form)
    else goToChat(line.win)
  })
  api.forms.on(() => draw())
  api.attention.on(() => draw())
  api.events.on(() => draw())
  api.onRendered(() => draw())
}
