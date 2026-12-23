/**
 * The page's table of contents panel.
 *
 * ☰ in the page's bar (bar.ts) opens the page's table of contents above it, numbered as the page is
 * (base.css counts the page's own headings): a line per `##` and `###`, its number (2, 2.1) in a
 * column of its own and its text in the page's serif, a `##` in the strong weight. Under a heading,
 * a line per question (a form), per chat that is not a question's own and per comment, muted,
 * starting where the heading's text starts, its icon before it: a question's box (ticked once
 * decided), a chat's bubble, a comment's bubble with two lines; in the accent while it waits for the
 * reader (an open question, unread messages). No counts. A
 * question's own chat is on the question's line, a bubble at its end. The page's own chat last. The
 * section the reader is reading is lit at the panel's left edge, following the scroll
 * while the panel is open.
 *
 * A comment is a chat about a place on the page, drawn in a slot beside the content (a comment's
 * thread, plugins/comments): it is listed where the element that opens it (`aria-controls`) is. What is no longer on the page (a chat whose block is gone, a
 * comment whose passage is) is in the folded place after the content (gone.ts): it is listed under
 * Dangling only, not under Needs You even while it waits (the bar's pills still count it).
 *
 * At its foot, All · Forms · Chats · Needs You · Dangling (outline-filter.ts): All, every heading
 * and what is on the page; Forms, the questions; Chats, the chats and comments, with two toggles
 * above the lines that hide either kind; Needs You (the default, a dot on it while something waits),
 * only what waits for the reader; Dangling, shown only while something dangles, what is no longer on
 * the page. The headings above what a filter keeps go with it. Which one is the reader's, and the
 * toggles, kept in this browser.
 *
 * A heading's line goes to the heading. A question's line goes to the question (as the bar's pill
 * does: waiting.ts jumpToWaiting); its chat's bubble, and a chat's or a comment's line, to the chat,
 * open in place (a finished question opens again around it, a comment's thread by its passage, what
 * dangles in its place after the content), the messages they came for marked. A docked chat's
 * line shows it in the dock. On hover of a line with a chat, its ↘ docks that chat, or puts it
 * back, as the chat's own ↘ on the page does: it is a button that sends `--dock` to the chat's window
 * (plugins/dock takes it), and whether the chat is docked is read off its window (`data-wp-docked`). The
 * panel closes on a pick. It is the browser's own popover (auto): Esc and a click outside close it.
 * Opened after the docked chat, which is a popover too (plugins/dock), it is drawn above it.
 */
import type { Api, AttentionItem, FormState } from '../../define.ts'
import { isVersion } from '../../status.ts'
import { html, raw } from '../../html.ts'
import { BOX_ICON, CHAT_ICON, COMMENT_ICON, QUESTION_ICON } from '../../icons.ts'
import { jumpTo } from '../scroll'
import { moveScroll } from '../trace.ts'
import { followItem } from '../destination'
import { bottomBar } from './bar'
import { liftToasts } from './lift'
import { chatsOf, openInPlace } from './waiting'
import { FILTERS, keptKinds, kept, readFilter, readKinds, showing, type Filter, type Kinds } from './outline-filter'
import { question } from './question'
import { unfoldTo } from './window'
import { windowId } from './window-buttons'

const ID = 'wp-outline'
const FILTER_KEY = 'wp-outline-filter'
const KINDS_KEY = 'wp-outline-chats'
// the chat at the bottom of every page (plugins/chat PAGE_CHAT)
const PAGE_CHAT = 'page'
// the place after the content for what is no longer on the page (gone.ts)
const GONE = '[data-wp-frame="gone"]'

let main: HTMLElement
let api: Api
let panel: HTMLElement
let rows: HTMLElement

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* storage unavailable */
  }
}
const filter = () => readFilter(stored(FILTER_KEY))
const setFilter = (to: Filter) => store(FILTER_KEY, to === readFilter(null) ? null : to)
const kinds = () => readKinds(stored(KINDS_KEY))
const setKinds = (to: Kinds) => store(KINDS_KEY, keptKinds(to))

type Chat = {
  kind: 'chat'
  win: HTMLElement
  unread: number
  messages: number
  needs: boolean
  page?: boolean
  /** a comment's thread: a chat about a passage */
  comment?: boolean
  /** no longer on the page: in the place after its content */
  dangling?: boolean
}

/**
 * A chat the page has no window for until its view is followed (a task list's, docked): its unread
 * messages, gone to by following their destination (src/client/destination.ts).
 */
type Away = { kind: 'away'; name: string; unread: number; first: AttentionItem; needs: true }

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
  | Away

const DONE: FormState[] = ['received', 'handled', 'settled']

/** Not inside a chat's messages (a question an agent asked in one is its chat's). */
const ofPage = (el: Element) => !el.closest('.wp-chat')

const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

const textOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

const isGone = (el: Element) => !!el.closest(GONE)

/** What opens a chat drawn in a slot (a comment's thread): the elements whose `aria-controls` names it or a box around it. */
function openersOf(win: HTMLElement): HTMLElement[] {
  const ids = new Set<string>()
  for (let el: HTMLElement | null = win; el && !el.hasAttribute('data-wp-slot'); el = el.parentElement) if (el.id) ids.add(el.id)
  return [...document.querySelectorAll<HTMLElement>('[aria-controls]')].filter(el =>
    el.getAttribute('aria-controls')!.split(/\s+/).some(id => ids.has(id)),
  )
}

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
  const out: { el: HTMLElement; line: Line }[] = []
  const dangling: Line[] = []
  let pageChat: Chat | null = null
  for (const { el, line } of items) {
    if (line) out.push({ el, line })
    else if (el instanceof HTMLFormElement) {
      const state = states.get(el)
      const chats = chatsOf(el).map(chatLine)
      const own = chats.find(c => c.win.dataset.chat === el.getAttribute('name'))
      const others = chats.filter(c => c !== own)
      out.push(
        { el, line: { kind: 'form', form: el, state, own, needs: state === 'open' || !!own?.needs } },
        ...others.map(line => ({ el: line.win, line })),
      )
    } else if (isGone(el)) dangling.push({ ...chatLine(el), dangling: true })
    else if (el.dataset.chat === PAGE_CHAT) pageChat = { ...chatLine(el), page: true }
    else out.push({ el, line: chatLine(el) })
  }
  // comments: chats drawn in a slot, opened from a place on the page; each listed where that is,
  // after the last line above it; one opened from the place after the content: dangling
  const placed: { el: HTMLElement; line: Chat; top: number }[] = []
  for (const win of document.querySelectorAll<HTMLElement>('[data-wp-slot] .wp-chat-window[data-chat]')) {
    const openers = openersOf(win)
    if (!openers.length) continue
    if (openers.some(isGone)) dangling.push({ ...chatLine(win), comment: true, dangling: true })
    else {
      const top = Math.round(openers[0].getBoundingClientRect().top)
      placed.push({ el: openers[0], line: { ...chatLine(win), comment: true }, top })
    }
  }
  // in the order their openers are on the page (the comments plugin draws its badges in their
  // passages' order); one never before the one listed before it, on the same line a little higher
  let after = 0
  for (const { el, line, top } of placed.sort((a, b) => (before(a.el, b.el) ? -1 : 1))) {
    let at = out.length
    while (at > after && Math.round(out[at - 1].el.getBoundingClientRect().top) > top) at--
    out.splice(at, 0, { el, line })
    after = at + 1
  }
  // unread messages whose place needs a view followed first: a line each for the chats they are in
  const away = new Map<string, Away>()
  for (const item of api.attention()) {
    if (item.kind !== 'read' || isVersion(item.id) || !item.view || !Object.keys(item.view).length) continue
    if (document.querySelector(`[data-wp-message="${CSS.escape(item.id)}"]`)) continue
    const key = JSON.stringify(item.view)
    const line = away.get(key)
    if (line) line.unread++
    else away.set(key, { kind: 'away', name: Object.values(item.view).join(' '), unread: 1, first: item, needs: true })
  }
  return [...out.map(o => o.line), ...(pageChat ? [pageChat] : []), ...dangling, ...away.values()]
}

/** A chat's name in the contents: its title, else its name; a comment's, the passage it is on, quoted. */
const chatName = (chat: Chat) => {
  const name = chat.win.dataset.title || chat.win.dataset.chat!
  return chat.comment ? `“${name}”` : name
}

/** What a chat's line says on hover: its unread, else how many messages it holds. */
const chatSays = (chat: Chat) =>
  chat.unread ? `${chat.unread} unread` : chat.messages ? `${chat.messages} message${chat.messages === 1 ? '' : 's'}` : ''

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
      ${line.needs ? html`data-needs` : ''}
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
                ${own.unread ? html`data-needs` : ''}
                title="${`${own.unread ? 'Open its chat at what you haven’t read' : 'Open its chat'} (${chatSays(own)})`}"
              >
                ${raw(CHAT_ICON)}
              </button>`
            : ''
        }</span
      >
    </div>`
  }
  if (line.kind === 'away')
    return html`<div class="wp-outline-line" data-row="${String(i)}" data-kind="chat" data-away>
      <button type="button" class="wp-outline-title" title="${line.name}">${line.name}</button><span></span
      ><span class="wp-outline-end"
        ><span class="wp-count-pill" data-kind="unread" title="${`${line.unread} unread`}"
          >${raw(CHAT_ICON)}${String(line.unread)}</span
        ></span
      >
    </div>`
  const name = chatName(line)
  const says = chatSays(line)
  return html`<div
    class="wp-outline-line"
    data-row="${String(i)}"
    data-kind="chat"
    data-chat="${line.win.dataset.chat!}"
    ${line.comment ? html`data-comment` : ''}
    ${line.dangling ? html`data-dangling` : ''}
    ${line.needs ? html`data-needs` : ''}
  >
    <span class="wp-outline-icon" title="${line.comment ? 'comment' : 'chat'}">${raw(line.comment ? COMMENT_ICON : CHAT_ICON)}</span
    ><button type="button" class="wp-outline-title" title="${says ? `${name}: ${says}` : name}">${name}</button>${dockButton(
      line.comment ? undefined : line,
    )}<span class="wp-outline-end"></span>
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

/** What a filter says when it keeps nothing. */
const EMPTY: Record<Filter, string> = {
  all: 'No questions or chats on this page.',
  forms: 'No questions on this page.',
  chats: 'No chats on this page.',
  needs: 'Nothing waits for you here.',
  dangling: 'Nothing is gone from this page.',
}

/** Drawn while it is open, and as it opens (`opening`: not open yet). */
function draw(opening = false) {
  if (!opening && !panel.matches(':popover-open')) return
  const all = contents()
  const dangles = all.some(l => l.kind === 'chat' && l.dangling)
  const which = showing(filter(), dangles)
  const showKinds = kinds()
  shown = kept(all, which, showKinds)
  rows.innerHTML = String(
    shown.length ? html`${shown.map(drawLine)}` : html`<p class="wp-outline-empty">${EMPTY[which]}</p>`,
  )
  for (const b of panel.querySelectorAll<HTMLElement>('.wp-outline-filter button'))
    b.setAttribute('aria-pressed', String(b.dataset.filter === which))
  panel.querySelector<HTMLElement>('.wp-outline-filter [data-filter=dangling]')!.hidden = !dangles
  // the dot says Needs You lists something: what dangles isn't in it
  panel.querySelector<HTMLElement>('.wp-outline-filter .wp-outline-dot')!.hidden = !all.some(
    l => l.kind !== 'heading' && l.needs && !(l.kind === 'chat' && l.dangling),
  )
  const toggles = panel.querySelector<HTMLElement>('.wp-outline-kinds')!
  toggles.hidden = which !== 'chats'
  for (const b of toggles.querySelectorAll<HTMLElement>('button'))
    b.setAttribute('aria-pressed', String(showKinds[b.dataset.kind as keyof Kinds]))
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
    html`<div class="wp-outline-kinds" role="group" aria-label="Show in Chats" hidden>
        <button type="button" data-kind="chats" title="Chats" aria-label="chats">${raw(CHAT_ICON)}</button
        ><button type="button" data-kind="comments" title="Comments" aria-label="comments">${raw(COMMENT_ICON)}</button>
      </div>
      <nav class="wp-outline-rows"></nav>
      <div class="wp-outline-foot">
        <div class="wp-outline-filter" role="group" aria-label="Show">
          ${FILTERS.map(
            f =>
              html`<button type="button" data-filter="${f.which}">${f.label}${
                f.which === 'needs' ? html`<span class="wp-outline-dot" title="something waits for you" hidden></span>` : ''
              }</button>`,
          )}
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
    if (h.top < r.top || h.bottom > r.bottom)
      moveScroll(rows, h.top - r.top - (r.height - h.height) / 2, 'outline', 'the lit line in view')
  })
  panel.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const pick = target.closest<HTMLElement>('.wp-outline-filter button')
    if (pick) {
      setFilter(pick.dataset.filter as Filter)
      return draw()
    }
    const kind = target.closest<HTMLElement>('.wp-outline-kinds button')?.dataset.kind as keyof Kinds | undefined
    if (kind) {
      const now = kinds()
      setKinds({ ...now, [kind]: !now[kind] })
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
    else if (line.kind === 'away') followItem(line.first)
    else if (line.kind === 'form') jumpTo(line.form)
    else goToChat(line.win)
  })
  api.forms.on(() => draw())
  api.attention.on(() => draw())
  api.events.on(() => draw())
  api.onRendered(() => draw())
}
