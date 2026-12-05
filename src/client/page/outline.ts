// ☰ in the page's bar (bar.ts) opens the page's structure above it: its sections (its h2s), the
// questions in each (a form's title, and a pill while it waits for the reader; its own chat's count
// in its row, any other chat of it under it), and the page's own chat under "Page" at the end.
// At its foot, Needs you | All: Needs you (the default) leaves out the questions that are settled
// and the chats with nothing unread; All shows them too, muted, a finished question with ✓. Which one
// is the reader's, kept in this browser.
//
// A row takes the reader to the thing where it is: the panel closes, the page goes to the question
// (as the bar's pill does: waiting.ts jumpTo), or to a chat's question with the chat open in place
// (a finished question opens again around it) and the messages they came for marked. A docked chat's
// row shows it in the dock. Beside a row with a chat, its ↘ docks that chat, or puts it back, as the
// chat's own ↘ on the page does. The panel is the browser's own popover (auto): Esc and a click outside
// close it. While it is open the docked chat waits under it (dock.ts).
import type { Api, FormState } from '../../define.ts'
import { html, raw } from '../../html.ts'
import { CHAT_ICON, QUESTION_ICON } from '../../icons.ts'
import { land } from '../scroll'
import { bottomBar } from './bar'
import { liftToasts } from './lift'
import { coverDock, dock, isDocked, undock } from './dock'
import { chatsOf, jumpTo, openInPlace, question } from './waiting'
import { unfoldTo } from './window'

const ID = 'wp-outline'
const FILTER_KEY = 'wp-outline-filter'
// the chat at the bottom of every page (plugins/chat PAGE_CHAT)
const PAGE_CHAT = 'page'

type Filter = 'needs' | 'all'

let main: HTMLElement
let api: Api
let panel: HTMLElement
let rows: HTMLElement

function filter(): Filter {
  try {
    return localStorage.getItem(FILTER_KEY) === 'all' ? 'all' : 'needs'
  } catch {
    return 'needs'
  }
}
function setFilter(to: Filter) {
  try {
    if (to === 'all') localStorage.setItem(FILTER_KEY, 'all')
    else localStorage.removeItem(FILTER_KEY)
  } catch {
    /* storage unavailable */
  }
}

/** A row of the structure, before it is drawn. */
type Row =
  | { kind: 'section'; text: string }
  | {
      kind: 'form'
      form: HTMLFormElement
      state: FormState | undefined
      needs: boolean
      /** its own chat, drawn in its row: a question's talk is the question's, not a row of its own */
      own?: Extract<Row, { kind: 'chat' }>
    }
  | { kind: 'chat'; win: HTMLElement; unread: number; messages: number; nested: boolean; needs: boolean }

const DONE: FormState[] = ['received', 'handled', 'settled']

/** Not inside a chat's messages (a question an agent asked in one is its chat's). */
const ofPage = (el: Element) => !el.closest('.wp-chat')

const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

/** The page's structure, top to bottom, with what needs the reader marked. */
function structure(): Row[] {
  const states = new Map(api.forms().map(f => [f.form as Element, f.state]))
  const unread = new Map<string, number>()
  for (const e of api.unread())
    if (e.type === 'chat:message') unread.set(String(e.data.chat), (unread.get(String(e.data.chat)) ?? 0) + 1)
  const messages = new Map<string, number>()
  for (const e of api.events())
    if (e.type === 'chat:message' && !e.data.replaces)
      messages.set(String(e.data.chat), (messages.get(String(e.data.chat)) ?? 0) + 1)
  const chatRow = (win: HTMLElement, nested: boolean): Extract<Row, { kind: 'chat' }> => {
    const n = unread.get(win.dataset.chat!) ?? 0
    return { kind: 'chat', win, unread: n, messages: messages.get(win.dataset.chat!) ?? 0, nested, needs: n > 0 }
  }
  // headings, questions and chats of their own, in the page's order
  const items = [
    ...main.querySelectorAll<HTMLElement>('h2, form[name], .wp-chat-window[data-chat]:not([data-form])'),
  ].filter(ofPage)
  items.sort((a, b) => (a === b ? 0 : before(a, b) ? -1 : 1))
  const out: Row[] = []
  let pageChat: HTMLElement | null = null
  for (const el of items) {
    if (el.tagName === 'H2') out.push({ kind: 'section', text: (el.textContent ?? '').replace(/\s+/g, ' ').trim() })
    else if (el instanceof HTMLFormElement) {
      const state = states.get(el)
      const chats = chatsOf(el).map(win => chatRow(win, true))
      const own = chats.find(c => c.win.dataset.chat === el.getAttribute('name'))
      const others = chats.filter(c => c !== own)
      out.push({ kind: 'form', form: el, state, own, needs: state === 'open' || chats.some(c => c.needs) }, ...others)
    } else if (el.dataset.chat === PAGE_CHAT) pageChat = el
    else out.push(chatRow(el, false))
  }
  if (pageChat) out.push({ kind: 'section', text: 'Page' }, chatRow(pageChat, true))
  return out
}

/** What a filter keeps: with Needs you, only what needs the reader, and the sections that hold it. */
function kept(all: Row[], which: Filter): Row[] {
  if (which === 'all') return all
  const out: Row[] = []
  let section: Row | null = null
  for (const row of all) {
    if (row.kind === 'section') section = row
    else if (row.needs) {
      if (section) out.push(section)
      section = null
      out.push(row)
    }
  }
  return out
}

/** A chat's name in the structure: its title, else its name. */
const chatName = (win: HTMLElement) => win.dataset.title || win.dataset.chat!

/** A chat's count at a row's end: its unread messages as a pill, else how many it holds, muted. */
const chatCount = (row: Extract<Row, { kind: 'chat' }>, icon = false) =>
  row.unread
    ? html`<span class="wp-count-pill" data-kind="unread" title="${`${row.unread} unread`}">${raw(CHAT_ICON)}${String(row.unread)}</span>`
    : row.messages
      ? html`<span class="wp-outline-note" title="messages">${icon ? raw(CHAT_ICON) : ''}${String(row.messages)}</span>`
      : ''

/**
 * A row, and beside it what its chat takes: a question's row goes to the question; its own chat's
 * count, beside it, to that chat; the ↘ docks the chat (a chat's, or a question's own chat with
 * messages), as the chat's ↘ on the page does, and puts it back.
 */
function drawRow(row: Row, i: number) {
  if (row.kind === 'section') return rowButton(row, i)
  const chat = row.kind === 'chat' ? row : row.own?.messages ? row.own : undefined
  if (!chat) return html`<div class="wp-outline-item">${rowButton(row, i)}</div>`
  const name = chat.win.dataset.chat!
  const docked = isDocked(name)
  const talk =
    row.kind === 'form' && row.own && (row.own.unread || row.own.messages)
      ? html`<button
          type="button"
          class="wp-outline-talk"
          data-row="${String(i)}"
          title="${row.own.unread ? 'Open its chat at what you haven’t read' : 'Open its chat'}"
        >
          ${chatCount(row.own, true)}
        </button>`
      : ''
  return html`<div class="wp-outline-item">
    ${rowButton(row, i)}${talk}<button
      type="button"
      class="wp-outline-dock"
      data-dock="${name}"
      aria-pressed="${String(docked)}"
      title="${docked ? 'Put it back on the page' : 'Dock it: keep it at the bottom right while you scroll'}"
      aria-label="${docked ? 'put back' : 'dock'}"
    >
      ↘
    </button>
  </div>`
}

function rowButton(row: Row, i: number) {
  if (row.kind === 'section') return html`<div class="wp-outline-section">${row.text}</div>`
  if (row.kind === 'form') {
    const done = !!row.state && DONE.includes(row.state)
    const open = row.state === 'open'
    return html`<button
      type="button"
      class="wp-outline-row"
      data-row="${String(i)}"
      data-kind="form"
      data-form="${row.form.getAttribute('name') ?? ''}"
      ${open ? '' : html`data-quiet`}
    >
      <span class="wp-outline-icon"
        >${open
          ? html`<span class="wp-count-pill" data-kind="question" title="waiting for your answer">${raw(QUESTION_ICON)}</span>`
          : raw(QUESTION_ICON)}</span
      ><span class="wp-outline-title">${question(row.form)}</span>
      ${done && !open ? html`<span class="wp-outline-done" title="decided">✓</span>` : ''}
    </button>`
  }
  const docked = isDocked(row.win.dataset.chat!)
  return html`<button
    type="button"
    class="wp-outline-row"
    data-row="${String(i)}"
    data-kind="chat"
    data-chat="${row.win.dataset.chat!}"
    ${row.nested ? html`data-nested` : ''}
    ${row.unread ? '' : html`data-quiet`}
  >
    <span class="wp-outline-icon"
      >${row.unread
        ? html`<span class="wp-count-pill" data-kind="unread" title="${`${row.unread} unread`}">${raw(CHAT_ICON)}${String(row.unread)}</span>`
        : raw(CHAT_ICON)}</span
    ><span class="wp-outline-title">${chatName(row.win)}</span>
    ${docked ? html`<span class="wp-outline-note">in the dock</span>` : ''}
    ${!row.unread && row.messages ? html`<span class="wp-outline-note" title="messages">${String(row.messages)}</span>` : ''}
  </button>`
}

let shown: Row[] = []

/** Drawn while it is open, and as it opens (`opening`: not open yet). */
function draw(opening = false) {
  if (!opening && !panel.matches(':popover-open')) return
  const which = filter()
  shown = kept(structure(), which)
  rows.innerHTML = String(
    shown.length
      ? html`${shown.map(drawRow)}`
      : html`<p class="wp-outline-empty">
          ${which === 'needs' ? 'Nothing waits for you here.' : 'No questions or chats on this page.'}
        </p>`,
  )
  for (const b of panel.querySelectorAll<HTMLElement>('.wp-outline-filter button'))
    b.setAttribute('aria-pressed', String(b.dataset.filter === which))
}

/** A chat open where it is, the messages the reader came for marked; the page at its question. */
function goToChat(win: HTMLElement) {
  if (isDocked(win.dataset.chat!)) return
  openInPlace(win)
  // folded by the reader (page/window.ts), and the form it is in: unfolded, to read it
  unfoldTo(win)
  const unread = new Set(api.unread().map(e => e.id))
  for (const m of document.querySelectorAll('.wp-chat-message.wp-chat-fresh')) m.classList.remove('wp-chat-fresh')
  const fresh = [...win.querySelectorAll<HTMLElement>('.wp-chat-home [data-wp-message]')].filter(m =>
    unread.has(m.dataset.wpMessage!),
  )
  for (const m of fresh) m.classList.add('wp-chat-fresh')
  // its question whole when it fits in the view with it; else the chat, from its first new message
  const form = win.closest<HTMLFormElement>('form')
  const room = innerHeight - (document.querySelector<HTMLElement>('.wp-nav')?.getBoundingClientRect().height ?? 0) - 80
  if (form && form.getBoundingClientRect().height <= room) land(form)
  else land(fresh[0] ?? win)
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
  panel.setAttribute('aria-label', "the page's structure")
  panel.innerHTML = String(
    html`<div class="wp-outline-rows"></div>
      <div class="wp-outline-foot">
        <div class="wp-outline-filter" role="group" aria-label="Show">
          <button type="button" data-filter="needs">Needs you</button
          ><button type="button" data-filter="all">All</button>
        </div>
      </div>`,
  )
  rows = panel.querySelector('.wp-outline-rows')!
  bar.el.before(panel)
  bar.menu.setAttribute('popovertarget', ID)
  bar.menu.setAttribute('aria-expanded', 'false')
  // before it shows or goes (toggle comes a task later): the docked chat under it at once
  panel.addEventListener('beforetoggle', e => {
    const open = (e as ToggleEvent).newState === 'open'
    bar.menu.setAttribute('aria-expanded', String(open))
    bar.menu.toggleAttribute('data-open', open)
    coverDock(open)
    if (open) draw(true)
  })
  // the toasts sit above it while it is open (lift.ts)
  const lift = liftToasts(panel, '--wp-outline-top')
  panel.addEventListener('toggle', lift)
  panel.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const pick = target.closest<HTMLElement>('.wp-outline-filter button')
    if (pick) {
      setFilter(pick.dataset.filter === 'all' ? 'all' : 'needs')
      return draw()
    }
    // a row's ↘: the chat into the dock, or back; the panel closes on the dock
    const dockIt = target.closest<HTMLElement>('.wp-outline-dock')
    if (dockIt) {
      const name = dockIt.dataset.dock!
      panel.hidePopover()
      if (isDocked(name)) undock()
      else dock(name)
      return
    }
    // a question's chat count: its chat, open in place
    const talk = target.closest<HTMLElement>('.wp-outline-talk')
    const talked = talk && shown[Number(talk.dataset.row)]
    if (talked && talked.kind === 'form' && talked.own) {
      panel.hidePopover()
      return goToChat(talked.own.win)
    }
    const row = shown[Number(target.closest<HTMLElement>('.wp-outline-row')?.dataset.row)]
    if (!row || row.kind === 'section') return
    panel.hidePopover()
    if (row.kind === 'form') jumpTo(row.form)
    else goToChat(row.win)
  })
  api.forms.on(() => draw())
  api.unread.on(() => draw())
  api.events.on(() => draw())
  api.onRendered(() => draw())
}
