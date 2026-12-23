/**
 * The comments plugin's browser side: commenting on a passage and reading threads.
 *
 * Comments on a page's text, on every page. The reader selects a passage
 * of the page's content (its <main>, else all of it), a "Comment" button appears next to it,
 * and what they write goes into the page's log; the agent replies in its thread (`workpad append`),
 * or edits the page. Threads stay until the reader closes them. In a code block, the reader can
 * also comment on whole lines: a "+" beside the line, pressed, or dragged over several.
 *
 * A thread is a chat: `comment-<the comment's id>`, its messages read through the chat's handle
 * (api.chat: what its badge counts, what is unread) and drawn bare by the chat's own block in the
 * thread's popover (`::chat-thread{chrome=bare}`, through api.blocks), so its messages are a chat's:
 * the agent's small pages, forms and all, named in the chat (`comment-<id>/<form>`). This plugin
 * adds only what a chat has not: the passage, found again and highlighted, its badge in the margin,
 * and the popover. Its events, named after the plugin:
 *   comments:new      { quote, before, after, block, at?, text }   the event's id is the thread's id
 *   comments:resolve  { replyTo }                             the reader closed the thread
 * and the chat's: its birth, `chat:new { chat, source: "comments", about: <the comment's id> }`
 * (the chat opens with the comment's text, and a reply in it handles the comment), and its
 * messages, `chat:message { chat, text }`, from the reader or from the command line.
 *
 * A block can say where its parts are from with `data-wp-at` (a diff's lines: `src/a.ts:12`); a
 * comment records those of the passage as `at` (the first, and the last when it differs), so the
 * agent knows what it is about.
 *
 * Passages are found again by their quote and the text around it, so they survive edits elsewhere
 * on the page, and highlighted with the CSS Highlight API: the page's own markup is never touched,
 * so updates and new-content marks don't see comments at all.
 */
import type { Api, ChatHandle, ChatMessage, PluginMount, PadHandle, WpEvent } from '../../src/define'
import { html, raw } from '../../src/html.ts'
import { unhide } from '../../src/client/scroll'
import { claimScroll, scrolledAround } from '../../src/client/trace.ts'
import { CLOSE_ICON, COMMENT_ICON, QUOTE_ICON } from '../../src/icons.ts'

const NEW = 'comments:new',
  RESOLVE = 'comments:resolve'

/** A thread's chat: `comment-<its id>` (a chat's name has no colon, as a task list's `task-<id>`). */
const chatOf = (id: string) => `comment-${id}`

interface Thread {
  id: string
  comment: WpEvent
  /** its chat (api.chat): born about the comment, which opens it */
  chat: ChatHandle
  /** the messages in its chat, in order, the comment first */
  messages: ChatMessage[]
  range: Range | null
  /** its passage hidden (folded, another tab): the data it was found by, to place its badge where the passage is */
  index?: ReturnType<typeof textIndex>
}

const CONTEXT = 32

let root: HTMLElement
let api: Api
// the page's content: its <main> when it has one. Looked up afresh, since a live update may replace it
let main: HTMLElement
let threads: Thread[] = []
let openThread: string | null = null

const layer = document.createElement('div')
layer.className = 'wp-comments'

const startButton = document.createElement('button')
startButton.type = 'button'
startButton.className = 'wp-comment-start'
startButton.hidden = true

// The open thread, above the page by its badge: a part for each open thread, drawn once and kept
// (its chat mounted, so a form or a message in it is on the page while the thread is closed: the
// page's pills and links go to it, and the thread opens for them, `wp-reveal`), only the open one shown
const popover = document.createElement('div')
popover.className = 'wp-thread'
popover.hidden = true
const parts = new Map<string, HTMLElement>()
// A thread's close: a button the page puts in its chat's input row, as the dock's in a bar
// (src/client/page/window-buttons.ts); the popover's click takes it (`data-close`)
const CLOSE_BUTTON = html`<template data-wp-window-button for=".wp-thread-chat .wp-chat-window"
  ><button type="button" class="wp-window-button" data-close title="Close thread" aria-label="Close thread">
    ${raw(CLOSE_ICON)}
  </button></template
>`
popover.insertAdjacentHTML('afterbegin', String(CLOSE_BUTTON))

// Comments whose passage is no longer on the page: no badge on the page, listed after the page's
// content, each with its quote. A section of its own, with its heading, in the page's place for what
// is no longer on it (data-wp-frame="gone"), which ☰ lists under Dangling and which shows once
// something in it is gone to; its badge beside its quote while it shows. Where the page has no such
// place, right after the content
const gone = document.createElement('section')
gone.className = 'wp-orphan-comments'
gone.hidden = true
let goneKey = ''

// ---- the page's text ---------------------------------------------------------------------------

/** The text of the page's content as one string, with where each text node starts in it. */
function textIndex() {
  const nodes: { node: Text; start: number }[] = []
  let text = ''
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT, {
    acceptNode: n =>
      n.parentElement?.closest('script, style, textarea') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    nodes.push({ node: n, start: text.length })
    text += n.data
  }
  return { text, nodes }
}

/** A position in the index → the text node and offset in it. */
function point(index: ReturnType<typeof textIndex>, at: number, end: boolean) {
  for (let i = 0; i < index.nodes.length; i++) {
    const { node, start } = index.nodes[i]
    const stop = start + node.data.length
    if (at < stop || (end && at === stop) || i === index.nodes.length - 1)
      return { node, offset: Math.min(Math.max(at - start, 0), node.data.length) }
  }
  return null
}

/** Where a range starts and ends in the index. */
function offsetsOf(index: ReturnType<typeof textIndex>, range: Range) {
  const find = (container: Node, offset: number) => {
    if (container.nodeType === Node.TEXT_NODE) {
      const hit = index.nodes.find(n => n.node === container)
      return hit ? hit.start + offset : null
    }
    // an element boundary: the end of the last text node before it
    const prefix = document.createRange()
    prefix.setStart(main, 0)
    prefix.setEnd(container, offset)
    let at = 0
    for (const { node, start } of index.nodes) if (prefix.intersectsNode(node)) at = start + node.data.length
    return at
  }
  const start = find(range.startContainer, range.startOffset)
  const end = find(range.endContainer, range.endOffset)
  return start == null || end == null ? null : { start, end }
}

/** The passage of a comment on the page as it is now: its quote, the occurrence whose surroundings match best. */
function locate(index: ReturnType<typeof textIndex>, data: Record<string, unknown>): Range | null {
  const quote = String(data.quote ?? '')
  if (!quote) return null
  const before = String(data.before ?? ''),
    after = String(data.after ?? '')
  let best = -1,
    bestScore = -1
  for (let at = index.text.indexOf(quote); at >= 0; at = index.text.indexOf(quote, at + 1)) {
    const b = index.text.slice(Math.max(0, at - before.length), at)
    const a = index.text.slice(at + quote.length, at + quote.length + after.length)
    let score = 0
    while (score < b.length && b[b.length - 1 - score] === before[before.length - 1 - score]) score++
    let s2 = 0
    while (s2 < a.length && a[s2] === after[s2]) s2++
    if (score + s2 > bestScore) {
      best = at
      bestScore = score + s2
    }
  }
  if (best < 0) return null
  const s = point(index, best, false),
    e = point(index, best + quote.length, true)
  if (!s || !e) return null
  const range = document.createRange()
  range.setStart(s.node, s.offset)
  range.setEnd(e.node, e.offset)
  return range
}

/**
 * Where a passage on the page that doesn't show (folded) is: right after the text that comes before
 * it, else right before the text that comes after it (each found again only if long enough to tell
 * apart), else the top of the block it is in. Where on screen, or null when none of that shows.
 */
function whereItWas(index: ReturnType<typeof textIndex>, data: Record<string, unknown>): number | null {
  const at = (from: number, to: number, end: boolean) => {
    const s = point(index, from, false),
      e = point(index, to, true)
    if (!s || !e) return null
    const range = document.createRange()
    range.setStart(s.node, s.offset)
    range.setEnd(e.node, e.offset)
    const rects = range.getClientRects()
    const rect = end ? rects[rects.length - 1] : rects[0]
    return rect ? rect.top : null
  }
  const before = String(data.before ?? '').trim(),
    after = String(data.after ?? '').trim()
  if (before.length >= 8) {
    const i = index.text.indexOf(before)
    if (i >= 0 && index.text.indexOf(before, i + 1) < 0) {
      const top = at(i, i + before.length, true)
      if (top != null) return top
    }
  }
  if (after.length >= 8) {
    const i = index.text.indexOf(after)
    if (i >= 0 && index.text.indexOf(after, i + 1) < 0) {
      const top = at(i, i + after.length, false)
      if (top != null) return top
    }
  }
  const block = typeof data.block === 'number' && data.block >= 0 ? main.children[data.block] : null
  return block ? block.getBoundingClientRect().top : null
}

// ---- threads -----------------------------------------------------------------------------------

function collect(): Thread[] {
  const events = api.events()
  const resolved = new Set(events.filter(e => e.type === RESOLVE).map(e => String(e.data.replyTo)))
  const index = textIndex()
  return events
    .filter(e => e.type === NEW && !resolved.has(e.id))
    .map(comment => {
      // its chat's messages as the chat has them (src/chat-model.ts: a replaced one left out), worked
      // out once for every thread
      const chat = threadChat(comment.id)
      return { id: comment.id, comment, chat, messages: chat.messages(), range: locate(index, comment.data), index }
    })
}

/** A thread's part in the popover, by its id: what its badge and its quote open (`aria-controls`, which ☰ reads). */
const partId = (id: string) => `wp-thread-${id}`

/** A thread's chat: born of this plugin, about the comment (src/chat-new.ts), which opens it. */
const threadChat = (id: string) => api.chat(chatOf(id), { source: 'comments', about: id })

const lastFromAgent = (t: Thread) => t.messages.at(-1)?.from === 'agent'

/** Highlight every open thread's passage, and put its badge in the margin beside it. */
function draw() {
  const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
  const HighlightCtor = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (highlights && HighlightCtor) {
    highlights.set(
      'wp-comment',
      new HighlightCtor(...threads.filter(t => t.range && t.id !== openThread).map(t => t.range!)),
    )
    const active = threads.find(t => t.id === openThread)?.range
    if (active) highlights.set('wp-comment-active', new HighlightCtor(active))
    else highlights.delete('wp-comment-active')
  }
  // a passage no longer on the page: in the list after the content; one that doesn't show (folded):
  // its badge where it is, if any of there shows
  const lost = threads.filter(t => !t.range)
  listGone(lost)
  // a reply in a thread whose passage is gone is dangling: not the reader's to read, the agent's to settle
  api.dangling(lost.map(t => `comment:${t.id}`))
  const was = new Map<string, number | null>()
  for (const t of threads)
    if (t.range && !t.range.getClientRects().length) was.set(t.id, t.index ? whereItWas(t.index, t.comment.data) : null)
  const column = main.getBoundingClientRect()
  // badges of passages that don't show, by where they are: a second one at a place goes below
  const detachedAt = new Map<number, number>()
  // the badges in their passages' order (☰ lists the comments in theirs)
  const inOrder = [...threads].sort((a, b) =>
    a.range && b.range ? a.range.compareBoundaryPoints(Range.START_TO_START, b.range) : a.range ? -1 : b.range ? 1 : 0,
  )
  layer.replaceChildren(
    ...inOrder.flatMap(t => {
      const rect = t.range?.getClientRects()[0]
      // its quote in the list after the content, while that shows; else none on the page
      const row = t.range ? null : gone.querySelector<HTMLElement>(`[data-row="${CSS.escape(t.id)}"]`)
      if (!rect && (t.range ? was.get(t.id) == null : !row?.checkVisibility())) return []
      const badge = document.createElement('button')
      badge.type = 'button'
      badge.className = 'wp-comment-badge'
      badge.dataset.thread = t.id
      // where its replies show on the page: their anchor in the page's attention (index.ts)
      badge.id = `comment:${t.id}`
      badge.setAttribute('aria-controls', partId(t.id))
      badge.toggleAttribute('data-agent', lastFromAgent(t))
      // the replies it holds, for the page to find an unread one here (data-wp-holds, see the page)
      badge.dataset.wpHolds = t.messages.flatMap(m => (m.opening ? [] : [m.id])).join(' ')
      const unread = t.chat.unread().length > 0
      badge.toggleAttribute('data-unread', unread)
      badge.title = unread ? 'the agent replied: unread' : lastFromAgent(t) ? 'the agent replied' : 'comment'
      // the comment and its replies (the chat opens with the comment, once its birth says so)
      badge.textContent = String(t.messages.length + (t.messages[0]?.opening ? 0 : 1))
      let top: number
      if (rect) top = rect.top + scrollY
      else if (row) top = row.getBoundingClientRect().top + scrollY
      else {
        const at = Math.round(was.get(t.id)!)
        const n = detachedAt.get(at) ?? 0
        detachedAt.set(at, n + 1)
        top = at + n * 30 + scrollY
      }
      const left = Math.min(column.right + 8 + scrollX, document.body.clientWidth - 36 + scrollX)
      badge.style.top = `${top}px`
      badge.style.left = `${left}px`
      if (!rect) badge.dataset.detached = ''
      return [badge]
    }),
  )
  if (openThread) placePopover()
}

/** The list of comments whose passage is gone: drawn again only when they change. */
function listGone(list: Thread[]) {
  const place = root.querySelector('[data-wp-frame="gone"]')
  if (place) {
    if (gone.parentElement !== place) place.append(gone)
  } else if (!gone.isConnected || gone.previousElementSibling !== main) main.after(gone)
  const key = list.map(t => t.id).join(' ')
  // the replies each holds, for the page to find an unread one here (data-wp-holds), as a badge does
  const holds = () => {
    for (const t of list) {
      const row = gone.querySelector<HTMLElement>(`[data-row="${CSS.escape(t.id)}"]`)
      const ids = t.messages.flatMap(m => (m.opening ? [] : [m.id])).join(' ')
      if (row && row.dataset.wpHolds !== ids) row.dataset.wpHolds = ids
    }
  }
  if (key === goneKey) return holds()
  goneKey = key
  gone.hidden = !list.length
  // built as elements: a quote keeps its whitespace (its style), so none may come from markup
  const title = document.createElement('h3')
  title.className = 'wp-orphan-comments-title'
  title.textContent = `${list.length} comment thread${list.length === 1 ? '' : 's'}`
  const note = document.createElement('p')
  note.className = 'wp-orphan-comments-note'
  note.textContent = `The text ${list.length === 1 ? 'it was' : 'they were'} on is no longer on this pad.`
  const quotes = list.map(t => {
    const quote = document.createElement('blockquote')
    quote.className = 'wp-thread-quote'
    quote.dataset.row = quote.dataset.thread = t.id
    quote.setAttribute('aria-controls', partId(t.id))
    quote.textContent = String(t.comment.data.quote ?? '')
    return quote
  })
  gone.replaceChildren(...(list.length ? [title, note, ...quotes] : []))
  holds()
}

/** Called after the page re-rendered, and whenever the log changed. */
function refreshComments() {
  if (!root) return
  main = root.querySelector('main') ?? root
  threads = collect()
  if (openThread && !threads.some(t => t.id === openThread)) closePopover()
  drawParts()
  draw()
}

// ---- the thread popover ------------------------------------------------------------------------

/**
 * A thread's chat as the chat block draws it, bare (its messages and box, no window of its own: the
 * popover is its frame). Its title names it to the dock's and the outline's lists.
 */
const chatBlock = (t: Thread) => {
  const quote = (s: string) => s.replace(/[&"\n]/g, c => (c === '&' ? '&amp;' : c === '"' ? '&quot;' : ' '))
  const said = String(t.comment.data.quote ?? t.comment.data.at ?? '').trim()
  const title = said.length > 60 ? `${said.slice(0, 60)}…` : said || 'Comment'
  return `::chat-thread{chat="${chatOf(t.id)}" title="${quote(title)}" anchor="chat:${chatOf(t.id)}" chrome="bare"}`
}

/**
 * Each open thread's part in the popover: the passage it is on and its chat, with the button that
 * closes it in the chat's input row (CLOSE_BUTTON). Made once per thread and kept (its chat keeps what the reader typed, and where it was
 * scrolled); a closed thread's goes. Only the passage's note changes after.
 */
function drawParts() {
  const open = new Set(threads.map(t => t.id))
  for (const [id, part] of parts)
    if (!open.has(id)) {
      part.remove()
      parts.delete(id)
    }
  for (const t of threads) {
    let part = parts.get(t.id)
    if (!part) {
      part = document.createElement('section')
      part.className = 'wp-thread-part'
      part.id = partId(t.id)
      part.dataset.thread = t.id
      part.hidden = t.id !== openThread
      part.innerHTML = String(
        html`<div class="wp-thread-head">
            <blockquote class="wp-thread-quote">${t.comment.data.quote ?? ''}</blockquote>
            ${t.comment.data.at && html`<p class="wp-thread-at">${t.comment.data.at}</p>`}
            <p class="wp-thread-detached" hidden>This passage is no longer on the pad.</p>
          </div>
          <div class="wp-thread-chat"></div>`,
      )
      parts.set(t.id, part)
      popover.append(part)
      const chat = part.querySelector<HTMLElement>('.wp-thread-chat')!
      api.blocks(chatBlock(t)).then(
        drawn => {
          if (parts.get(t.id) === part) chat.innerHTML = drawn
        },
        err => console.error('comments:', err),
      )
    }
    part.querySelector<HTMLElement>('.wp-thread-detached')!.hidden = !!t.range
  }
}

function placePopover() {
  const badge = layer.querySelector<HTMLElement>(`[data-thread="${openThread}"]`)
  if (!badge) return
  const top = parseFloat(badge.style.top) + 28
  const width = Math.min(360, document.body.clientWidth - 32)
  const left = Math.max(
    16 + scrollX,
    Math.min(parseFloat(badge.style.left) + 28 - width, document.body.clientWidth - width - 16 + scrollX),
  )
  popover.style.top = `${top}px`
  popover.style.left = `${left}px`
  popover.style.width = `${width}px`
}

function openPopover(id: string) {
  openThread = id
  popover.hidden = false
  for (const [thread, part] of parts) part.hidden = thread !== id
  draw()
  // the cursor in its chat's box, to reply at once
  parts.get(id)?.querySelector<HTMLElement>('textarea')?.focus({ preventScroll: true })
  // the thread and its reply box in view, not under the bar or the dock (its scroll-margin, style.css)
  const around = scrolledAround(popover)
  popover.scrollIntoView({ block: 'nearest' })
  for (const { scroller, top } of around) claimScroll(scroller, top, 'comments.popover', 'the thread in view')
}

function closePopover() {
  openThread = null
  popover.hidden = true
  draw()
}

// ---- starting a comment ------------------------------------------------------------------------

let pending: { quote: string; before: string; after: string; block: number; at?: string } | null = null

/**
 * What the pill and the composer are for: a comment on the page's text, or a quote of a chat
 * message, sent as a message in that chat.
 */
type Mode = 'comment' | 'quote'

/** A quote of a chat message: its chat, the message's id, the selection's text, and whether the chat is in the top layer (docked). */
let quoting: { chat: string; message: string; quote: string; above: boolean } | null = null

/** What was typed in the composer and not sent, for each mode: back in the box when it opens again. */
const drafts: Record<Mode, string> = { comment: '', quote: '' }

const elementOf = (n: Node) => (n instanceof Element ? n : n.parentElement)

/** The chat a node is in (its window, `data-chat`): on the page, docked, or in a thread. */
const chatAt = (n: Node) => elementOf(n)?.closest<HTMLElement>('.wp-chat-window[data-chat]') ?? null

/**
 * The bubble of the chat message a node is in the text of, if the message is in the log (the page
 * anchors it, `message:<id>`; one still sending has no id yet). Not in a control of it (a form's box).
 */
const bubbleAt = (n: Node) => {
  const el = elementOf(n)
  if (!el || el.closest('input, textarea, select, button')) return null
  const bubble = el.closest<HTMLElement>('.wp-chat-bubble')
  return bubble?.closest('[id^="message:"]') ? bubble : null
}

/** The pill, for a comment or a quote: its icon and its word. */
function pill(mode: Mode) {
  if (startButton.dataset.wpMode === mode) return
  startButton.dataset.wpMode = mode
  startButton.innerHTML = mode === 'quote' ? `${QUOTE_ICON}<span>Quote</span>` : `${COMMENT_ICON}<span>Comment</span>`
}

/**
 * Shown or hidden; shown `above`, in the browser's top layer, after what is there (a docked chat
 * is a popover: the pill and the composer for a quote of it are drawn over it only as popovers
 * shown after it).
 */
function show(el: HTMLElement, on: boolean, above = false) {
  el.hidden = !on
  if (on && above) {
    el.setAttribute('popover', 'manual')
    if (el.matches(':popover-open')) el.hidePopover()
    el.showPopover()
  } else if (el.hasAttribute('popover')) {
    if (el.matches(':popover-open')) el.hidePopover()
    el.removeAttribute('popover')
  }
}

/** The pill under the end of `range`. */
function under(range: Range) {
  const rects = range.getClientRects()
  const last = rects[rects.length - 1] ?? range.getBoundingClientRect()
  startButton.style.top = `${last.bottom + scrollY + 6}px`
  startButton.style.left = `${Math.min(last.right + scrollX - 40, document.body.clientWidth - 110 + scrollX)}px`
}

/** The text of a selection as the quote keeps it: its lines, no blank lines on end or more than one in a row. */
const quoteText = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/**
 * The message a quote sends: the quoted lines each marked `> `, the link to the message it is from
 * on the line after them (the chat shows it as "↩ from <who>"), a blank line, the reply.
 */
const quoteMessage = (q: { message: string; quote: string }, reply: string) =>
  `${q.quote
    .split('\n')
    .map(line => (line ? `> ${line}` : '>'))
    .join('\n')}\n[from](#message:${q.message})\n\n${reply}`

/**
 * A selection → the pill under it. In a chat (either end in one): Quote, when it starts and ends in
 * the text of one message, else nothing; a comment is on the page's text, not a chat's. Elsewhere in
 * the page's text, Comment. A form's prose and options are text like any other (a highlight never
 * touches the markup); only its controls and its bar aren't: selecting in a box is editing it, and
 * the bar folds the form.
 */
function onSelection() {
  main = root.querySelector('main') ?? root
  const sel = getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) {
    if (!startButton.matches(':focus')) show(startButton, false)
    return
  }
  const range = sel.getRangeAt(0)
  const chat = chatAt(range.startContainer) ?? chatAt(range.endContainer)
  if (chat) {
    const bubble = bubbleAt(range.startContainer)
    const quote = quoteText(sel.toString())
    if (!bubble || bubble !== bubbleAt(range.endContainer) || !quote) return show(startButton, false)
    const window = bubble.closest<HTMLElement>('.wp-chat-window[data-chat]')!
    quoting = {
      chat: window.dataset.chat!,
      message: bubble.closest('[id^="message:"]')!.id.slice('message:'.length),
      quote,
      above: !!window.closest(':popover-open'),
    }
    pill('quote')
    under(range)
    return show(startButton, true, quoting.above)
  }
  const inPage = (n: Node) =>
    main.contains(n) && !elementOf(n)?.closest('input, textarea, select, button, .wp-window-bar')
  if (!inPage(range.startContainer) || !inPage(range.endContainer)) return show(startButton, false)
  pill('comment')
  show(startButton, prepare(range))
}

/**
 * What a comment on `range` records (`pending`), and the Comment button put under its end. False
 * when there is nothing to comment on.
 */
function prepare(range: Range): boolean {
  const quote = range.toString().trim()
  if (!quote) return false
  const index = textIndex()
  const at = offsetsOf(index, range)
  if (!at) return false
  // the quote as it appears in the page's text, trimmed of the whitespace the selection had around it
  const start = index.text.indexOf(quote, at.start)
  const s = start >= 0 && start <= at.end ? start : at.start
  let block: Element | null =
    range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
  while (block && block.parentElement !== main) block = block.parentElement
  pending = {
    quote,
    before: index.text.slice(Math.max(0, s - CONTEXT), s),
    after: index.text.slice(s + quote.length, s + quote.length + CONTEXT),
    block: block ? [...main.children].indexOf(block) : -1,
  }
  // where the passage is from, when its block says (see the top of this file)
  const places = [...main.querySelectorAll<HTMLElement>('[data-wp-at]')]
    .filter(el => range.intersectsNode(el) && el.textContent)
    .map(el => el.dataset.wpAt!)
  if (places.length)
    pending.at = places.length > 1 && places.at(-1) !== places[0] ? `${places[0]} – ${places.at(-1)}` : places[0]
  under(range)
  return true
}

// ---- comments on lines of code -----------------------------------------------------------------

// A code block's lines (Shiki writes each as a .line): hovering one shows "+" at its left; pressing
// it comments on the line, dragging it down or up takes the lines it passes over.
const lineButton = document.createElement('button')
lineButton.type = 'button'
lineButton.className = 'wp-line-comment'
lineButton.textContent = '+'
lineButton.title = 'Comment on this line (drag for several)'
lineButton.hidden = true

let hovered: HTMLElement | null = null
let drag: { pre: HTMLElement; from: HTMLElement; to: HTMLElement } | null = null

const codeLine = (el: EventTarget | null) => {
  const line = el instanceof Element ? el.closest<HTMLElement>('pre .line') : null
  return line && main.contains(line) ? line : null
}

/** The lines from `a` to `b`, either way round, as one range. */
function linesRange(a: HTMLElement, b: HTMLElement): Range {
  const [first, last] = a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? [b, a] : [a, b]
  const range = document.createRange()
  range.setStart(first, 0)
  range.setEnd(last, last.childNodes.length)
  return range
}

function showLineButton(line: HTMLElement) {
  hovered = line
  const rect = line.getBoundingClientRect()
  const pre = line.closest('pre')!.getBoundingClientRect()
  lineButton.style.top = `${rect.top + scrollY + rect.height / 2 - 10}px`
  lineButton.style.left = `${Math.max(scrollX + 2, pre.left + scrollX - 24)}px`
  lineButton.hidden = false
}

function onLinePointer(e: MouseEvent) {
  if (drag) {
    // the line at the pointer's height, inside the block the drag started in
    const pre = drag.pre.getBoundingClientRect()
    const x = drag.from.getBoundingClientRect().left + 4
    const line = codeLine(document.elementFromPoint(x, Math.min(Math.max(e.clientY, pre.top + 1), pre.bottom - 1)))
    if (line && drag.pre.contains(line) && line !== drag.to) {
      drag.to = line
      const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
      const HighlightCtor = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
      if (highlights && HighlightCtor)
        highlights.set('wp-comment-active', new HighlightCtor(linesRange(drag.from, drag.to)))
    }
    return
  }
  if (e.target === lineButton) return
  const line = codeLine(e.target)
  if (line) return showLineButton(line)
  if (lineButton.hidden || !hovered) return
  // on the way to the "+" (through the block's padding, or diagonally across other lines): the "+"
  // is for the line at the pointer's height, as long as the pointer is between the "+" and the
  // block's right edge
  const pre = hovered.closest('pre')!
  const box = pre.getBoundingClientRect()
  const plus = lineButton.getBoundingClientRect()
  const inside = e.clientX >= plus.left - 4 && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom
  const atHeight = inside
    ? codeLine(document.elementFromPoint(hovered.getBoundingClientRect().left + 4, e.clientY))
    : null
  if (atHeight && pre.contains(atHeight)) showLineButton(atHeight)
  else if (!inside || !(e.clientY >= plus.top - 4 && e.clientY <= plus.bottom + 4)) {
    lineButton.hidden = true
    hovered = null
  }
}

const composer = document.createElement('form')
composer.className = 'wp-thread wp-comment-new'
composer.hidden = true
composer.innerHTML = String(
  html`<blockquote class="wp-thread-quote"></blockquote>
    <textarea rows="3" placeholder="Your comment (Shift+Enter for a new line)"></textarea>
    <div class="wp-thread-actions">
      <button type="submit" class="wp-comment-button wp-comment-primary">Comment</button
      ><button type="button" class="wp-comment-button" data-cancel>Cancel</button>
    </div>`,
)

const box = composer.querySelector('textarea')!

/**
 * The composer, where the pill was: for a comment on the passage (`pending`), or for a reply to a
 * quote of a chat message (`quoting`), which goes to that chat. The same box, its words and its draft
 * the mode's.
 */
function openComposer(mode: Mode) {
  const quote = mode === 'quote' ? quoting?.quote : pending && (pending.at ? `${pending.at}\n${pending.quote}` : pending.quote)
  if (quote == null) return
  if (!composer.hidden) closeComposer()
  composer.dataset.wpMode = mode
  composer.querySelector('blockquote')!.textContent = quote
  composer.querySelector('[type=submit]')!.textContent = mode === 'quote' ? 'Send' : 'Comment'
  box.placeholder = `${mode === 'quote' ? 'Your reply' : 'Your comment'} (Shift+Enter for a new line)`
  box.value = drafts[mode]
  composer.style.top = startButton.style.top
  const width = Math.min(360, document.body.clientWidth - 32)
  composer.style.width = `${width}px`
  composer.style.left = `${Math.max(16 + scrollX, Math.min(parseFloat(startButton.style.left), document.body.clientWidth - width - 16 + scrollX))}px`
  show(startButton, false)
  show(composer, true, mode === 'quote' && !!quoting?.above)
  box.focus({ preventScroll: true })
}

/** The composer closed, what was typed in it kept for the next time it opens in that mode. */
function closeComposer() {
  drafts[(composer.dataset.wpMode as Mode | undefined) ?? 'comment'] = box.value
  show(composer, false)
}

const startComment = () => openComposer('comment')

/**
 * Sends the quote and its reply as one message in the quote's chat, through the chat's own sending
 * (Api.chat: shown at once, in the log once the server has it). Never got there: back in the box.
 */
async function sendQuote() {
  const reply = box.value.trim()
  if (!reply || !quoting) return
  const q = quoting
  const sent = api.chat(q.chat).send(quoteMessage(q, reply))
  box.value = drafts.quote = ''
  show(composer, false)
  quoting = null
  getSelection()?.removeAllRanges()
  try {
    await sent
  } catch (err) {
    console.error('comments:', err)
    quoting = q
    drafts.quote = reply
    openComposer('quote')
    api.toast("Couldn't send the quote", { kind: 'alert', name: 'quote-failed', details: "It's back in the box: send it again." })
  }
}

// ---- entry -------------------------------------------------------------------------------------

const mount: PluginMount = (el: HTMLElement, handle: PadHandle, core: Api) => {
  // the overview and folders are lists, not text to comment on
  if (handle.kind !== 'pad' && handle.kind !== 'file') return
  root = el
  main = root.querySelector('main') ?? root
  api = core
  // over the page, in document coordinates: its element in the overlay slot is laid out as if these
  // were at the end of <body>
  core.slot('overlay', place => {
    place.append(layer, startButton, lineButton, popover, composer)
    return () => {
      for (const part of [layer, startButton, lineButton, popover, composer]) part.remove()
    }
  })

  document.addEventListener('mousemove', onLinePointer)
  // the pointer left the page: no line is hovered any more (a drag keeps its lines until mouseup)
  document.documentElement.addEventListener('mouseleave', () => {
    if (drag) return
    lineButton.hidden = true
    hovered = null
  })
  lineButton.addEventListener('mousedown', e => {
    if (!hovered || e.button !== 0) return
    e.preventDefault()
    const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
    const HighlightCtor = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
    if (highlights && HighlightCtor)
      highlights.set('wp-comment-active', new HighlightCtor(linesRange(hovered, hovered)))
    drag = { pre: hovered.closest('pre')!, from: hovered, to: hovered }
  })
  document.addEventListener('mouseup', () => {
    if (!drag) return
    const { from, to } = drag
    drag = null
    lineButton.hidden = true
    if (prepare(linesRange(from, to))) startComment()
    else draw()
  })

  let selTimer = 0
  document.addEventListener('selectionchange', () => {
    clearTimeout(selTimer)
    selTimer = window.setTimeout(onSelection, 150)
  })
  // keep the selection when the button is pressed
  startButton.addEventListener('mousedown', e => e.preventDefault())
  startButton.addEventListener('click', () => openComposer(startButton.dataset.wpMode === 'quote' ? 'quote' : 'comment'))

  // as in a chat: Enter sends the comment, Shift+Enter starts a new line; not while an input method
  // is composing (a reply is the thread's chat's, which does the same)
  composer.addEventListener('keydown', e => {
    const box = e.target as HTMLElement
    if (box.tagName !== 'TEXTAREA' || e.key !== 'Enter' || e.shiftKey || e.isComposing) return
    e.preventDefault()
    composer.requestSubmit()
  })
  composer.addEventListener('submit', async e => {
    e.preventDefault()
    if (composer.dataset.wpMode === 'quote') return sendQuote()
    const text = composer.querySelector('textarea')!.value.trim()
    if (!text || !pending) return
    // optimistic: the thread is on the page at once (append puts the comment in the events), open
    const where = pending
    const sent = api.append(NEW, { ...where, text })
    const shown = api.events().findLast(e => e.type === NEW && e.sending && e.data.text === text)
    // its thread's birth: a chat about the comment (it opens with its text, and a reply in it handles it)
    if (shown) threadChat(shown.id).birth().catch(err => console.error('comments:', err))
    box.value = drafts.comment = ''
    show(composer, false)
    pending = null
    getSelection()?.removeAllRanges()
    refreshComments()
    if (shown) openPopover(shown.id)
    try {
      await sent
    } catch (err) {
      console.error('comments:', err)
      // it never got there: the composer again, with the passage and the text
      if (!composer.hidden) return
      pending = where
      drafts.comment = text
      openComposer('comment')
      api.toast("Couldn't send the comment", {
        kind: 'alert',
        name: 'comment-failed',
        details: "It's back in the box: send it again.",
      })
    }
  })
  composer.querySelector('[data-cancel]')!.addEventListener('click', () => {
    closeComposer()
    pending = null
  })
  // a quote's composer closes on a click outside it, as on Escape, keeping what was typed
  document.addEventListener('mousedown', e => {
    if (composer.hidden || composer.dataset.wpMode !== 'quote' || composer.contains(e.target as Node)) return
    closeComposer()
  })

  gone.addEventListener('click', e => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-thread]')?.dataset.thread
    if (id) openThread === id ? closePopover() : openPopover(id)
  })
  layer.addEventListener('click', e => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-thread]')?.dataset.thread
    if (id) openThread === id ? closePopover() : openPopover(id)
  })
  popover.addEventListener('click', async e => {
    if (!(e.target as HTMLElement).closest('[data-close]') || !openThread) return
    const id = openThread
    closePopover()
    // closed, the thread's messages ask nothing of the reader any more
    threads.find(t => t.id === id)?.chat.markRead()
    // optimistic: the thread leaves the page at once; should that not get through, it comes back
    const sent = api.append(RESOLVE, { replyTo: id })
    refreshComments()
    sent.catch(err => {
      console.error('comments:', err)
      api.toast("Couldn't close the thread", { kind: 'alert', name: 'comment-failed', details: "It's open again." })
    })
  })
  // The page goes to a thread: to its badge (an unread message no thread drew yet), or to something
  // in its chat while the thread is closed (an unread message, a question, a link to the chat, ☰'s
  // line). What folds its passage (a closed details, a folded window, another tab) unfolds: the badge
  // and the thread are over the page, not in the passage, so the passage is told too; a passage that
  // is gone, its quote in the place after the content, which shows. Then the thread opens
  let revealing = false
  const opening = (e: Event) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-thread]')?.dataset.thread
    if (!id) return null
    const range = threads.find(t => t.id === id)?.range
    const at = range?.commonAncestorContainer
    const passage = (at instanceof Element ? at : at?.parentElement) as HTMLElement | null | undefined
    const shows = range ? passage : gone.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)
    if (shows && !layer.contains(shows) && !popover.contains(shows) && !revealing) {
      revealing = true
      try {
        unhide(shows)
      } finally {
        revealing = false
      }
      for (let d = shows.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true
    }
    if (openThread !== id) openPopover(id)
    else draw()
    return id
  }
  popover.addEventListener('wp-reveal', opening)
  gone.addEventListener('wp-reveal', opening)
  layer.addEventListener('wp-reveal', e => {
    const id = opening(e)
    // the badges were drawn again: the page goes to the new one
    const badge = id && layer.querySelector<HTMLElement>(`[data-thread="${CSS.escape(id)}"]`)
    if (badge) (e as CustomEvent<{ to?: HTMLElement }>).detail.to = badge
  })
  // a double-click outside the open thread closes it (a single click selects, to comment)
  document.addEventListener('dblclick', e => {
    const target = e.target as Node
    if (!openThread || popover.contains(target) || layer.contains(target)) return
    closePopover()
  })
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return
    // taken, so nothing else does it too (a chat folding, src/client/page/window.ts)
    if (!composer.hidden || openThread) e.preventDefault()
    if (!composer.hidden) {
      closeComposer()
      pending = null
    } else if (openThread) closePopover()
  })

  api.events.on(refreshComments)
  // where the reader's messages went: who received them, one turned late
  api.delivery.on(refreshComments)
  api.onRendered(refreshComments)
  new ResizeObserver(() => draw()).observe(root)
  addEventListener('resize', () => draw())
  refreshComments()
}

export default mount
