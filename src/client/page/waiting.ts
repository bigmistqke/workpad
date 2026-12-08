// How the page shows what waits for the reader: its open questions and the agent's messages they
// haven't read (status.ts). The core marks each named form with where it stands (open, pending, received,
// handled, settled; see `api.forms.on`); the page styles those marks (base.css), folds a finished
// form's window to its question, its answer and a bar for each of its chats, counts them in the tab title, and puts two pills in the page's bar
// at the bottom right (cycle.ts, bar.ts), as the overview's rows show them: a box with a tick and how many forms wait for an
// answer ("open questions"), and a speech bubble and how many messages are unread, each going from
// one to the next (shift-click: the one before) and saying where the reader is among them ("2/5");
// the second has a ✕ that puts it away until another message comes. A message is found on the page by its
// element (`data-wp-message`), or, when it isn't shown, by the element that holds it
// (`data-wp-holds`: a comment's badge), which is sent `wp-reveal` to show it. Arriving by a link that
// ends in `#wp-waiting` (the header's menu, the overview), the page goes to the first. Where an
// answer went is said beside it (api.delivery: forms.ts, the chat, the comments); one no agent
// received for long (late) is counted in a third pill, a clock in the warning colour ("not
// received"), which goes to each: an element marked `data-wp-delivery="late"`.
import type { Api, FormState, FormStatus, WpEvent } from '../../define.ts'
import { CHAT_ICON, FOLD_ICON, LATE_ICON, QUESTION_ICON } from '../../icons.ts'
import { fromReader, isQuestionName, isVersion, settleOf } from '../../status.ts'
import { answerParts, dropDraft, fillAnswer, hasDraft, readForm } from '../forms'
import { setAttr, setHidden, setText } from '../dom'
import { jumpTo } from '../scroll'
import { cycle, topOf, type Cycle } from './cycle'
import { badge } from './badge'
import { applyFolds, decidedOpen, setDecidedOpen } from './window'
import { sendCommand, windowId } from './window-buttons'
import { ago } from './time'
import { QUESTIONS_HASH, UNREAD_HASH, WAITING_HASH } from './elsewhere'
import { question } from './question'

let main: HTMLElement
let api: Api
let forms: FormStatus[] = []

/** A message as one line, for a settled question's box: its words, without markdown's marks. */
const oneLine = (text: string) =>
  text
    .replace(/^\s*:{2,}.*$/gm, '')
    .replace(/[`*_#>|~]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()


/**
 * The questions waiting for an answer, as the page's attention list has them (`form:<name>`, see
 * status.ts): their forms on the page.
 */
function waitingForms(): HTMLFormElement[] {
  const open = new Set(api.attention().flatMap(i => (i.kind === 'answer' ? [i.id] : [])))
  return forms.filter(f => open.has(`form:${f.name}`) && f.form.isConnected).map(f => f.form)
}

/** The agent's messages the reader hasn't read, by id: what of the attention list is to read, but a block's version. */
const unreadIds = () => api.attention().flatMap(i => (i.kind === 'read' && !isVersion(i.id) ? [i.id] : []))

/**
 * Where an unread message is on the page: its own element (also one its chat's window leaves out, or one
 * of the docked chat, which the dock shows: plugins/dock), else the one holding it.
 */
function messageTarget(id: string): HTMLElement | null {
  const own = document.querySelector<HTMLElement>(`[data-wp-message="${CSS.escape(id)}"]`)
  if (own && (own.getClientRects().length || own.closest('.wp-chat'))) return own
  return (
    [...document.querySelectorAll<HTMLElement>('[data-wp-holds]')].find(el =>
      el.dataset.wpHolds!.split(' ').includes(id),
    ) ?? null
  )
}

/** What waits for the reader, top to bottom: open forms and unread messages, or one of the two. */
function targets(kind: 'all' | 'questions' | 'messages' = 'all'): HTMLElement[] {
  // one for each message: an element holding several (a comment's badge) is there for each
  const list = [
    ...(kind !== 'messages' ? waitingForms() : []),
    ...(kind === 'questions' ? lateTargets().filter(el => el.matches('form')) : []),
    ...(kind !== 'questions'
      ? unreadIds()
          .map(id => messageTarget(id))
          .filter((el): el is HTMLElement => !!el)
      : []),
  ]
  return list.sort((a, b) => topOf(a) - topOf(b))
}

// the bar's pills: the questions waiting, the agent's messages unread, and the reader's answers
// no agent received for long; each goes to the next
let questionsPill: Cycle
let unreadPill: Cycle
let latePill: Cycle
let toastTimer = 0
let unreadShown = false
// closed by its ✕: the messages unread then, by id. The toast stays away until one more comes; they
// stay unread (the tab title still counts them)
let dismissed: Set<string> | null = null

// A finished question folds, whether the reader answered it with the form (an agent received it, or
// handled it) or it was settled in its chat (or elsewhere: `workpad settle`). The form is a window
// (plugins/form); folded, it shows instead its card: a bar (the chevron, ✓, the question's first
// sentence, how it was decided when that says more than the ✓, "received by …"),
// the answer after a ↳, and a bar at its foot for each of its chats (base.css .wp-window-foot): its
// name and how many of its messages are unread, or "in the dock" while it is docked (plugins/dock
// marks it). The window holds none of their messages: the chats stay in the form, hidden, so an
// agent's new message counts on its bar and in ☰, as for any chat, and opens nothing. A click on a
// chat's bar opens that chat under the card, there to read and answer (docked: back from the dock).
//
// The chevron, or a click anywhere else on the card, unfolds it: the question again, its answer
// picked, its chats at its foot as on an open question (`decided`). Unfolded it is still decided: it
// counts nowhere as waiting, and the agent hears nothing. Its bar keeps the decision in a word
// ("✓ decided", who and when in its tooltip), the given answer is marked (data-wp-given), the options not picked step
// back; decided in the chat, the deciding message is quoted at its top instead, nothing picked.
// Another option picked is a change: the bar says it ("● changing"), and two buttons
// send it (Change: a new answer, as any) or put the answer back (Keep). The chevron,
// or a click on the bar, folds it again, an unsent change dropped. Which the reader unfolded is kept
// with the page's other folds (page/window.ts), until a newer decision; going to it (☰, a pill, a
// link: wp-reveal) unfolds it. What it shows (.wp-folded, the unfolded marks and lines) is the
// page's, put back in the form after each update.

/** What decided a finished form, so it stays unfolded until a newer one: its answer, or its settle. */
function decidedBy(name: string, state: FormState, last: WpEvent | null | undefined): string | null {
  if (state === 'settled') return settleOf(name, api.events())?.id ?? 'settled'
  return last?.id ?? null
}

/** A form's chats, in their order in it: its own and those written in it (plugins/form). */
export const chatsOf = (form: HTMLFormElement) => [
  ...form.querySelectorAll<HTMLElement>(`.wp-chat-window[data-form="${CSS.escape(form.getAttribute('name') ?? '')}"]`),
]

/**
 * The message that settled a form, as the chat draws it (an agent's as a small page, a reader's as
 * markdown: Api.message, Api.markdown), in place of the answer's line. Drawn again only when its
 * text changed (`workpad edit`), so what its islands mounted stays.
 */
function showMessage(el: HTMLElement, event: WpEvent | undefined) {
  setHidden(el, !event)
  if (!event) return void delete el.dataset.key
  const text = String(event.data.text ?? '')
  const key = `${event.id}\0${text}`
  if (el.dataset.key === key) return
  el.dataset.key = key
  const own = fromReader(event)
  const now = own ? api.markdownNow(text) : api.messageNow(event)
  const put = (html: string) => {
    // a newer text asked for meanwhile wins
    if (el.dataset.key === key && el.innerHTML !== html) el.innerHTML = html
  }
  if (now !== undefined) return put(now)
  ;(own ? api.markdown(text) : api.message(event)).then(put, () => {})
}

function card(form: HTMLFormElement, name: string, last: WpEvent | null | undefined, state: FormState) {
  let el = form.querySelector<HTMLElement>(':scope > .wp-folded')
  if (!el) {
    el = document.createElement('div')
    el.className = 'wp-folded'
    el.innerHTML =
      // the window's bar: the chevron that unfolds it (a span acting as a button, as the form's own:
      // plugins/form), ✓ (it is decided), the question, and how, when that says more
      '<div class="wp-window-bar wp-folded-bar"><span role="button" tabindex="0" class="wp-window-button wp-window-fold" ' +
      `data-wp-unfold aria-expanded="false" title="Unfold" aria-label="Unfold">${FOLD_ICON}</span>` +
      '<span class="wp-folded-tick" aria-hidden="true">✓</span>' +
      '<span class="wp-window-name"><span class="wp-window-title wp-folded-question"></span></span>' +
      '<span class="wp-window-state wp-folded-how"></span></div>' +
      // the answer, after a ↳, as a reply to it
      '<div class="wp-folded-answer"><span class="wp-folded-arrow" aria-hidden="true">↳</span><div class="wp-folded-what">' +
      '<div class="wp-folded-choice"></div><div class="wp-folded-message" data-md hidden></div><ul class="wp-folded-choices"></ul><div class="wp-folded-text"></div></div></div>'
    form.prepend(el)
  }
  const chats = chatsOf(form)
  setText(el.querySelector('.wp-folded-question')!, question(form))
  // The answer. One answer and no button: it is the answer. Else the button it was sent with (or
  // "answered"), and each answer a line under it. Nothing chosen, only written: the text, said once.
  // Settled: the message that settled it, else where it was settled.
  let head: string
  let list: string[] = []
  let written: string[] = []
  let how: string
  // the message that settled it, shown whole as markdown (not as `head`)
  let deciding: WpEvent | undefined
  if (state === 'settled') {
    const events = api.events()
    const id = settleOf(name, events)?.data?.message
    const by = id ? events.find(e => e.id === id) : undefined
    if (by && oneLine(String(by.data.text ?? ''))) deciding = by
    head = deciding ? '' : chats.length ? 'settled in the chat' : 'answered elsewhere'
    // that it was decided in its chat goes without saying: the card's first line is the message
    how = ''
  } else {
    const parts = answerParts(last!.data, last!.action, form)
    written = parts.written
    list = parts.action || parts.chosen.length > 1 ? parts.chosen : []
    head = parts.action ?? (parts.chosen.length > 1 ? 'answered' : (parts.chosen[0] ?? written.shift() ?? 'answered'))
    // who has it, while one has it ("received by …"); handled, the ✓ says it all
    how = state === 'received' ? (api.delivery().get(last!.id)?.text ?? 'received') : ''
  }
  setText(el.querySelector('.wp-folded-how')!, how)
  setText(el.querySelector('.wp-folded-choice')!, head)
  setHidden(el.querySelector<HTMLElement>('.wp-folded-choice')!, !head)
  showMessage(el.querySelector<HTMLElement>('.wp-folded-message')!, deciding)
  const choices = el.querySelector<HTMLElement>('.wp-folded-choices')!
  // the lines in place: the list is rebuilt only when they differ
  if (choices.children.length !== list.length || list.some((c, i) => choices.children[i].textContent !== c))
    choices.replaceChildren(...list.map(c => Object.assign(document.createElement('li'), { textContent: c })))
  setHidden(choices, !list.length)
  const text = el.querySelector<HTMLElement>('.wp-folded-text')!
  setText(text, written.join('\n\n'))
  setHidden(text, !written.length)
  // a bar at its foot for each of its chats, in their order; none without a chat
  const bars = chats.map(win => {
    const chat = win.dataset.chat!
    let bar = el.querySelector<HTMLElement>(`:scope > .wp-folded-chat[data-chat="${CSS.escape(chat)}"]`)
    if (!bar) {
      // the bar opens the chat here; its ↘ docks it, sending `--dock` to the chat's window as the
      // window's own ↘ does (plugins/dock) (a button can't hold another: two, side by side)
      bar = document.createElement('div')
      bar.className = 'wp-window-foot wp-folded-chat'
      bar.dataset.chat = chat
      bar.innerHTML =
        '<button type="button" class="wp-folded-chat-open" title="Open it here">' +
        `<span class="wp-window-name"><span class="wp-folded-chat-icon" aria-hidden="true">${CHAT_ICON}</span>` +
        '<span class="wp-window-title"></span><span class="wp-chat-docked-note">in the dock</span></span>' +
        '<span class="wp-unread-badge" hidden></span></button>' +
        '<button type="button" class="wp-window-button wp-folded-chat-dock" data-wp-dock data-wp-frame="dock-button" command="--dock" ' +
        'title="Dock it: keep it at the bottom right while you scroll" aria-label="dock">↘</button>'
    }
    const fresh = api.attentionIn(win).length
    // its title, as its window names it (plugins/chat), and how many are unread: the chats' badge
    // the form's own chat: the speech bubble alone, as in the open form's bar, and how much was said;
    // another chat goes by its title
    const own = chat === win.dataset.form
    const said = api.events().filter(e => e.type === 'chat:message' && e.data.chat === chat).length
    const title = own ? (said ? `${said} message${said === 1 ? '' : 's'}` : '') : win.dataset.title || chat
    setText(bar.querySelector('.wp-window-title')!, title)
    // the count of the question's own chat reads as a note, not as a title (base.css)
    bar.toggleAttribute('data-wp-own', own)
    badge(bar.querySelector<HTMLElement>('.wp-unread-badge')!, fresh)
    // "in the dock" while it is there, as its window says it (plugins/dock marks both)
    const docked = win.hasAttribute('data-wp-docked')
    bar.toggleAttribute('data-wp-docked', docked)
    // open here: its window shows under the card instead (base.css)
    bar.toggleAttribute('data-wp-unfolded', unfolded.has(chat))
    setAttr(
      bar.querySelector('.wp-folded-chat-open')!,
      'aria-label',
      `chat${own ? ' about this question' : ` ${title}`}${fresh ? `, ${fresh} unread` : ''}${docked ? ', in the dock: bring it back' : ': open it here'}`,
    )
    const dockButton = bar.querySelector('.wp-folded-chat-dock')!
    setAttr(dockButton, 'aria-pressed', String(docked))
    setAttr(dockButton, 'commandfor', windowId(win))
    return bar
  })
  for (const old of el.querySelectorAll(':scope > .wp-folded-chat'))
    if (!bars.includes(old as HTMLElement)) old.remove()
  bars.forEach((bar, i) => {
    if (el.children[2 + i] !== bar) el.insertBefore(bar, el.children[2 + i] ?? null)
  })
}

// a finished question's chats the reader opened under it, by name: each shows there, every message
// and its box, until its bar is clicked again (or the question is unfolded)
const unfolded = new Set<string>()

/**
 * The way from a finished question to the chats opened under it, marked (`data-wp-path`), so they
 * show while the rest of the form stays folded (base.css); drawn again after each update.
 */
function markUnfolded(form: HTMLFormElement) {
  for (const el of form.querySelectorAll('[data-wp-path]')) el.removeAttribute('data-wp-path')
  const folded = form.hasAttribute('data-wp-folded')
  for (const win of chatsOf(form)) {
    const on = folded && unfolded.has(win.dataset.chat!)
    win.toggleAttribute('data-wp-unfolded', on)
    if (on) for (let p = win.parentElement; p && p !== form; p = p.parentElement) setAttr(p, 'data-wp-path', true)
  }
}

/**
 * A chat shown where it is, to read and answer there: a finished question's chat opened under it (☰'s
 * rows, a finished question's bar for it, a link to it). The page is left where it is.
 */
export function openInPlace(win: HTMLElement) {
  const form = win.closest<HTMLFormElement>('form[data-wp-folded]')
  if (!form || !chatsOf(form).includes(win)) return
  unfolded.add(win.dataset.chat!)
  show(forms)
}

/** A finished question's chat opened under it, folded back into its bar. */
function foldChat(win: HTMLElement) {
  unfolded.delete(win.dataset.chat!)
  show(forms)
}

/** How a question was decided: answered with the form, settled by a chat message, or settled without one. */
type Kind = 'answer' | 'chat' | 'settled'

/** A finished question's decision, as it shows unfolded. */
interface Decision {
  /** its id (decidedBy): a newer one folds the question again */
  by: string
  kind: Kind
  /** the answer it put in the form; none decided in the chat */
  data: Record<string, unknown> | null
  /** the answer in a few words, as the bar says it: "pino", "decided in the chat", "settled" */
  said: string
  /** who decided it, "you" or an agent's name; when */
  who: string | null
  ts: number | null
  /** the chat message that decided it */
  message: { id: string; text: string } | null
}

/** Who wrote an event: "you", or an agent as its chat names it (plugins/chat/authors.ts). */
const whoWrote = (e: WpEvent) => (fromReader(e) ? 'you' : (e.byName ?? e.by?.slice(0, 4) ?? 'agent'))

/** Words for a bar or a button, cut short. */
const short = (text: string, n = 60) => (text.length > n ? `${text.slice(0, n)}…` : text)

/** An answer in a few words: what was chosen, else what was written, else its button; "nothing". */
function inWords(data: Record<string, unknown>, action: string | null, form: HTMLFormElement) {
  const parts = answerParts(data, action, form)
  const words = parts.chosen.length
    ? parts.chosen.join(', ')
    : parts.written.length
      ? oneLine(parts.written[0])
      : (parts.action ?? '')
  return short(words) || 'nothing'
}

function decisionOf(
  form: HTMLFormElement,
  name: string,
  state: FormState,
  last: WpEvent | null | undefined,
  by: string,
): Decision {
  if (state !== 'settled' && last)
    return {
      by,
      kind: 'answer',
      data: last.data,
      said: inWords(last.data, last.action, form),
      who: 'you',
      ts: Date.parse(last.ts),
      message: null,
    }
  const events = api.events()
  const settle = settleOf(name, events)
  const id = settle?.data?.message
  const message = typeof id === 'string' ? events.find(e => e.id === id) : undefined
  if (message)
    return {
      by,
      kind: 'chat',
      data: null,
      said: 'decided in the chat',
      who: whoWrote(message),
      ts: Date.parse(message.ts),
      message: { id: message.id, text: oneLine(String(message.data.text ?? '')) },
    }
  return {
    by,
    kind: 'settled',
    data: null,
    said: 'settled',
    who: settle ? whoWrote(settle) : null,
    ts: settle ? Date.parse(settle.ts) : null,
    message: null,
  }
}

// what each unfolded question reads with its decision in its fields, and which of its options that
// picks (by their place among its elements): worked out once a decision, on a copy of it
const bases = new WeakMap<HTMLFormElement, { by: string; read: string; given: number[] }>()

const isOption = (el: Element): el is HTMLInputElement =>
  el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')

function baseOf(form: HTMLFormElement, d: Decision) {
  let base = bases.get(form)
  if (base?.by === d.by) return { base, fresh: false }
  const copy = form.cloneNode(true) as HTMLFormElement
  fillAnswer(copy, d.data)
  base = {
    by: d.by,
    read: JSON.stringify(readForm(copy)),
    given: d.data ? [...copy.elements].flatMap((el, i) => (isOption(el) && el.checked ? [i] : [])) : [],
  }
  bases.set(form, base)
  return { base, fresh: true }
}

/** Whether a form has fields the reader answers with: named, or an other-option's box (not a chat's box in it). */
const hasFields = (form: HTMLFormElement) =>
  ([...form.elements] as HTMLInputElement[]).some(
    el =>
      el.form === form &&
      (el.name || el.hasAttribute('data-wp-other-text')) &&
      !['submit', 'button', 'hidden', 'reset', 'file'].includes(el.type),
  )

/** The buttons a form sends its answer with, as written (not the page's Change). */
const sendsOf = (form: HTMLFormElement) =>
  [...form.elements].filter(
    (el): el is HTMLButtonElement | HTMLInputElement =>
      (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) &&
      el.type === 'submit' &&
      el.form === form &&
      !el.closest('.wp-decided-actions'),
  )

/** The form's own elements of `selector` (not those of a form in a chat message in it). */
const ownOf = (form: HTMLFormElement, selector: string) =>
  [...form.querySelectorAll<HTMLElement>(selector)].filter(el => el.closest('form') === form)

/** A decided question holds its decision again: its answer in its fields, its draft dropped. */
function putBack(form: HTMLFormElement, d: Decision) {
  fillAnswer(form, d.data)
  dropDraft(form)
}

/**
 * A decided question as it shows unfolded (`d`), or as any other (null): the decision in its bar, its
 * answer marked, the deciding message quoted, and its buttons: none until another answer is picked,
 * then Change and Keep.
 */
function drawDecided(form: HTMLFormElement, d: Decision | null) {
  const marks = form.querySelector<HTMLElement>(':scope > .wp-fold > .wp-form-bar > .wp-form-marks')
  const body = form.querySelector<HTMLElement>(':scope > .wp-fold > .wp-form-body') ?? form
  const sends = sendsOf(form)
  let changing = false
  let given: number[] = []
  let next = ''
  if (d) {
    const { base, fresh } = baseOf(form, d)
    // first drawn (after a reload, or a page update that made it anew): its decision in it, unless
    // the reader left a change in it
    if (fresh && !hasDraft(form)) fillAnswer(form, d.data)
    given = base.given
    const read = readForm(form)
    changing = JSON.stringify(read) !== base.read
    next = inWords(read, null, form)
  }
  setAttr(form, 'data-wp-changing', changing)

  // the bar: the decision, or the change
  let line = marks?.querySelector<HTMLElement>(':scope > .wp-form-decision') ?? null
  if (!d || !marks) line?.remove()
  else {
    if (!line) {
      line = document.createElement('span')
      line.className = 'wp-window-state wp-form-decision'
      line.setAttribute('data-wp-quiet', '')
      line.innerHTML = '<span class="wp-form-decision-text"></span>'
      // where the form's state is said, under the title's badges
      const state = marks.querySelector(':scope > .wp-form-state')
      if (state) state.before(line)
      else marks.append(line)
    }
    // one word, as an open form's "● unanswered": what the answer was, who and when, are in the
    // question below it (the answer marked, the quote) and in the word's tooltip
    const word = changing ? '● changing' : d.kind === 'settled' ? '✓ settled' : '✓ decided'
    setText(line.querySelector('.wp-form-decision-text')!, word)
    const by = d.kind === 'answer' ? 'by you' : d.who ? `by ${d.who}` : ''
    const when = d.ts ? `${ago(d.ts)} (${new Date(d.ts).toLocaleString()})` : ''
    const said = d.kind === 'answer' ? d.said : d.kind === 'chat' ? 'decided in the chat' : 'settled'
    setAttr(line, 'title', [changing ? `changing: ${said} → ${next}` : said, by, when].filter(Boolean).join(', '))
  }

  // the answer given: its options marked, as many as it picked (base.css)
  const labels = new Set<Element>(given.flatMap(i => form.elements[i]?.closest('label') ?? []))
  for (const label of ownOf(form, 'label[data-wp-given]')) if (!labels.has(label)) label.removeAttribute('data-wp-given')
  for (const label of labels) setAttr(label, 'data-wp-given', true)

  // decided in the chat: the message that decided it, at its top, as the answer, with a way to it
  let quote = body.querySelector<HTMLElement>(':scope > .wp-form-decided-quote')
  if (!d?.message) quote?.remove()
  else {
    if (!quote) {
      quote = document.createElement('blockquote')
      quote.className = 'wp-form-decided-quote'
      quote.setAttribute('data-wp-quiet', '')
      quote.innerHTML =
        '<div class="wp-form-decided-text"></div><a class="wp-form-decided-link" title="The message in the chat" aria-label="the message in the chat">↗</a>'
      body.prepend(quote)
    }
    showMessage(quote.querySelector<HTMLElement>('.wp-form-decided-text')!, api.events().find(e => e.id === d.message!.id))
    setAttr(quote.querySelector('a')!, 'href', `#message:${d.message.id}`)
  }

  // its buttons: none until a change (a form of buttons alone keeps them: pressing one is the
  // change); then Change and Keep, or for a form of several buttons, those and Keep
  const onlyButtons = !hasFields(form)
  const many = sends.length > 1
  const hide = !!d && !onlyButtons && !(changing && many)
  for (const b of sends) setAttr(b, 'data-wp-send-hidden', hide)
  let actions = ownOf(form, '.wp-decided-actions')[0] ?? null
  if (!d || onlyButtons) actions?.remove()
  else {
    if (!actions) {
      actions = document.createElement('span')
      actions.className = 'wp-decided-actions'
      actions.setAttribute('data-wp-quiet', '')
      actions.innerHTML =
        '<button type="submit" class="wp-primary wp-decided-change"></button><button type="button" class="wp-decided-keep"></button>'
    }
    const after = sends.at(-1)
    if (after && actions.previousElementSibling !== after) after.after(actions)
    else if (!after && actions.parentElement !== body) body.append(actions)
    setHidden(actions, !changing)
    const change = actions.querySelector<HTMLButtonElement>('.wp-decided-change')!
    setHidden(change, many)
    // sent as the form's own button sends it
    const own = sends[0]
    setAttr(change, 'value', (own && (own.value || own.textContent?.trim())) || 'Send')
    // a word each, as a form's Send: what is picked shows above them, what it was in their tooltips
    const was = d.kind === 'answer' ? d.said : d.kind === 'chat' ? "the chat's decision" : 'it settled'
    setText(change, d.kind === 'answer' ? 'Change' : 'Answer')
    setAttr(change, 'title', `${d.kind === 'answer' ? 'Change to' : 'Answer'} ${next}`)
    const keep = actions.querySelector<HTMLElement>('.wp-decided-keep')!
    setText(keep, 'Keep')
    setAttr(keep, 'title', `Keep ${was}`)
  }
  // the line its buttons stand in, with nothing else to show: hidden too
  const row = sends.at(-1)?.parentElement
  if (row && row !== body && row !== form)
    setAttr(
      row,
      'data-wp-send-hidden',
      hide &&
        !changing &&
        [...row.children].every(
          c => c.hasAttribute('data-wp-send-hidden') || c.matches('.wp-decided-actions, .wp-form-status'),
        ),
    )
}

/** Its decision's id, while it is finished. */
function decidedOf({ name, state, last }: FormStatus) {
  const done = state === 'received' || state === 'handled' || state === 'settled'
  return done ? decidedBy(name, state, last) : null
}

/** Unfold a decided question: the question again, its answer in it. */
function unfold(form: HTMLFormElement) {
  const status = forms.find(f => f.form === form)
  const by = status ? decidedOf(status) : null
  if (!status || !by) return
  setDecidedOpen(form, by)
  for (const win of chatsOf(form)) unfolded.delete(win.dataset.chat!)
  putBack(form, decisionOf(form, status.name, status.state, status.last, by))
  show(forms)
}

/** Fold an unfolded decided question back to its card: a change not sent is dropped. */
function fold(form: HTMLFormElement) {
  const status = forms.find(f => f.form === form)
  const by = status ? decidedOf(status) : null
  setDecidedOpen(form, null)
  if (status && by) putBack(form, decisionOf(form, status.name, status.state, status.last, by))
  // folded at once, also with something left in its chat's box (kept there for when it unfolds)
  form.toggleAttribute('data-wp-folded', true)
  show(forms)
}

/** A form's chat being written in: its box has the focus, or text not sent yet. It doesn't fold from under that. */
function writing(form: HTMLFormElement) {
  return chatsOf(form).some(win => {
    const box = win.querySelector<HTMLTextAreaElement>('.wp-chat-home textarea')
    return !!box && (document.activeElement === box || box.value.trim() !== '')
  })
}

function show(list: FormStatus[] = forms) {
  forms = list
  for (const status of forms) {
    const { form, name, state, last } = status
    const by = decidedOf(status)
    const d = by ? decisionOf(form, name, state, last, by) : null
    setAttr(form, 'data-wp-decided', d?.kind ?? null)
    // unfolded by the reader, for this decision; else folded, unless its chat is being written in
    const folded = !!by && !decidedOpen(form, by) && (form.hasAttribute('data-wp-folded') || !writing(form))
    setAttr(form, 'data-wp-folded', folded)
    if (folded) card(form, name, last, state)
    else form.querySelector(':scope > .wp-folded')?.remove()
    drawDecided(form, folded ? null : d)
    markUnfolded(form)
  }
  // a question decided, or open again: its window's fold as kept (page/window.ts)
  applyFolds()
  // (the tab's title counts them too: the runtime, from the same list)
  const unread = unreadIds().length
  questionsPill.refresh()
  latePill.refresh()
  // the agent's messages: a pill while there are any. It comes a moment late: a message that
  // arrives in view (an open thread) is read before it would show.
  clearTimeout(toastTimer)
  const ids = unreadIds()
  if (dismissed && (!unread || ids.some(id => !dismissed!.has(id)))) dismissed = null
  if (!unread) unreadShown = false
  if (dismissed || !unread || unreadShown) unreadPill.refresh()
  else
    toastTimer = window.setTimeout(() => {
      if (!unreadIds().length) return
      unreadShown = true
      unreadPill.refresh()
    }, 1000)
  // once what draws them has (a chat's messages, their delivery lines), counted again
  requestAnimationFrame(() => {
    questionsPill.refresh()
    latePill.refresh()
    unreadPill.refresh()
  })
  // arrived to answer: the first thing of the kind waiting, once the page knows (the log loads after
  // the page: until then something else may count as waiting, an unread message whose chat isn't
  // drawn, with no form to go to yet, so what was asked for is waited for, not given up)
  const first = arriving ? targets(arriving)[0] : undefined
  if (first) {
    arriving = false
    history.replaceState(history.state, '', location.pathname + location.search)
    // the page's own hash gives way to the anchor of where it went
    requestAnimationFrame(() => jumpToPill(first))
  }
}

/**
 * The reader's answers no agent received for long (late): each of a form only its latest (an older
 * answer was overtaken by it), every chat message and comment.
 */
function lateAnswers(): WpEvent[] {
  const delivery = api.delivery()
  return api
    .events()
    .filter(e => delivery.get(e.id)?.state === 'late' && (!isQuestionName(e.type) || api.last(e.type)?.id === e.id))
}

/**
 * Where the late answers are on the page, top to bottom: a form's line goes to its form; one in a chat
 * that doesn't show it (a finished question's) to itself, which shows it, and so does one in the
 * docked chat, where it is (plugins/dock).
 */
function lateTargets(): HTMLElement[] {
  return [
    ...new Set(
      [...document.querySelectorAll<HTMLElement>('[data-wp-delivery=late]')]
        .filter(el => el.getClientRects().length || el.closest('.wp-chat'))
        .map(el =>
          el.getClientRects().length && !el.closest(':popover-open') ? (el.closest<HTMLElement>('form') ?? el) : el,
        ),
    ),
  ].sort((a, b) => topOf(a) - topOf(b))
}

// arrived by a link to what waits (the header's menu, the overview's pills): which of it to go to
const ARRIVING = { [WAITING_HASH]: 'all', [QUESTIONS_HASH]: 'questions', [UNREAD_HASH]: 'messages' } as const
let arriving: 'all' | 'questions' | 'messages' | false = ARRIVING[location.hash as keyof typeof ARRIVING] ?? false
// a page whose questions were answered meanwhile has none left to go to
setTimeout(() => {
  arriving = false
}, 5000)

/** The core's jumpTo (a form the reader folded unfolds on its reveal); a form that is open takes the focus. */
export function jumpToWaiting(target: HTMLElement) {
  jumpTo(target)
  // an open question: the keyboard on its first field, to answer it. Never on a button: Space (to
  // scroll on) or Enter would press it, and send an answer the reader never chose
  if (target instanceof HTMLFormElement && target.hasAttribute('data-wp-open'))
    target.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select')?.focus({ preventScroll: true })
}

/**
 * A pill's or an arrival's jump (jumpToWaiting): where it went is the URL's anchor (its id:
 * `form:<name>`, `message:<id>`), as the heading numbers set it: replaced, no history entry, and
 * no hashchange, so the page doesn't scroll again. The outline's jump is not this one.
 */
function jumpToPill(target: HTMLElement) {
  jumpToWaiting(target)
  const at = target.id ? target : target.closest<HTMLElement>('[id^="form:"], [id^="message:"]')
  if (at?.id) {
    const url = new URL(location.href)
    url.hash = at.id
    history.replaceState(history.state, '', url)
  }
}

export function trackWaiting(root: HTMLElement, core: Api) {
  main = root
  api = core
  questionsPill = cycle('open questions', waitingForms, jumpToPill, {
    name: 'questions',
    kind: 'question',
    order: -2,
    icon: QUESTION_ICON,
  })
  unreadPill = cycle('unread', () => targets('messages'), jumpToPill, {
    name: 'unread',
    kind: 'unread',
    icon: CHAT_ICON,
    order: -1,
    when: () => !dismissed && unreadShown,
    onDismiss: () => {
      dismissed = new Set(unreadIds())
      unreadShown = false
    },
  })
  latePill = cycle('not received', lateTargets, jumpToPill, {
    tone: 'warn',
    name: 'not-received',
    icon: LATE_ICON,
    order: -1,
    when: () => lateAnswers().length > 0,
  })
  // a finished form: a chat's bar opens that chat in its place, every message and its box (back from the
  // dock when it is there), its ↘ docks it; the chat's own bar, clicked, folds it again. Anywhere else
  // on the card (its chevron too) unfolds it
  main.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const form = target.closest<HTMLFormElement>('form[data-wp-folded]')
    if (!form) return
    // only the form's own chats count: a form in a chat message sits inside that chat's window too
    const chat = target.closest<HTMLElement>('.wp-chat-window')
    const own = chat && form.contains(chat) ? chat : null
    if (own?.hasAttribute('data-wp-unfolded')) {
      // its bar folds it back, but not its buttons that do something else (dock it, maximize it)
      if (target.closest('.wp-window-bar') && !target.closest('[data-wp-dock], [data-wp-chat-maximize]')) foldChat(own)
      return
    }
    if (own) return
    // a chat's ↘: its press sends `--dock` to the chat's window (not cancelled: the command is the
    // click's default)
    if (target.closest('.wp-folded-chat-dock')) return
    e.preventDefault()
    const bar = target.closest<HTMLElement>('.wp-folded-chat')
    const win = bar ? chatsOf(form).find(w => w.dataset.chat === bar.dataset.chat) : undefined
    if (bar && !win) return
    if (win) {
      // out of the dock first, if it is there (plugins/dock)
      sendCommand(win, '--undock')
      // it opens where its bar was, under the reader's pointer: the page doesn't move
      openInPlace(win)
      return
    }
    unfold(form)
  })
  // an unfolded decided question: its chevron, or a click on its bar (not on a link or another of its
  // controls), folds it back to its card; Keep puts its answer back
  main.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const keep = target.closest('.wp-decided-keep')
    const form = (keep ?? target.closest('.wp-form-bar'))?.closest<HTMLFormElement>('form')
    if (!form?.matches('[data-wp-decided]:not([data-wp-folded])')) return
    if (keep) {
      e.preventDefault()
      const status = forms.find(f => f.form === form)
      const by = status ? decidedOf(status) : null
      if (status && by) putBack(form, decisionOf(form, status.name, status.state, status.last, by))
      show()
      return
    }
    if (target.closest('.wp-form-bar') !== form.querySelector(':scope > .wp-fold > .wp-form-bar')) return
    if (!target.closest('[data-wp-unfold]') && target.closest('a, button, input, select, textarea, label, [contenteditable]'))
      return
    e.preventDefault()
    fold(form)
  })
  // picking or writing in an unfolded decided question: a change, or the answer again
  const picked = (e: Event) => {
    const form = (e.target as Element).closest?.<HTMLFormElement>('form[data-wp-decided]:not([data-wp-folded])')
    if (form && (e.target as HTMLInputElement).form === form && !(e.target as Element).closest('.wp-chat-window')) show()
  }
  main.addEventListener('input', picked)
  main.addEventListener('change', picked)
  // going to a finished question (☰, a link to it): it unfolds. To one of its chats (#chat:…), or to
  // a message in one (#message:…, a pill's jump): that chat opens under the card, there to read. One
  // in the dock shows there (plugins/dock), and no wp-reveal comes from it (scroll.ts). Told by wp-reveal, not folded in a <details> as
  // a window's question is (page/window.ts): what the card hides is the whole form but the card, and
  // of a chat opened under it everything beside the way to it, at every depth (base.css,
  // data-wp-path), which no one <details> holds. So the browser's search and a #fragment don't reach
  // into it
  main.addEventListener('wp-reveal', e => {
    const target = e.target as HTMLElement
    const form = target.closest<HTMLFormElement>('form[data-wp-folded]')
    if (!form || target.closest('.wp-folded')) return
    // the chat the link is to: the element with its id holds its window (not the form, whose own
    // link goes to the form)
    const win =
      target.closest<HTMLElement>('.wp-chat-window') ??
      target.closest('[data-block=chat-thread]')?.querySelector<HTMLElement>('.wp-chat-window') ??
      null
    if (win && form.contains(win)) openInPlace(win)
    else unfold(form)
  })
  // a chat's box left with nothing in it: its form folds if it was decided meanwhile
  main.addEventListener('focusout', e => {
    if ((e.target as HTMLElement).matches?.('form .wp-chat-window[data-form] textarea')) setTimeout(() => show())
  })
  // a form's chat drawn: its bar knows it
  document.addEventListener('wp-chat-window', () => show())
  // a chat docked or back (its window's `data-wp-docked`, plugins/dock): its bar says so
  new MutationObserver(records => {
    if (records.some(r => (r.target as Element).matches('.wp-chat-window'))) show()
  }).observe(main, { attributes: true, attributeFilter: ['data-wp-docked'], subtree: true })
  api.forms.on(show)
  // a message read, or a new one
  api.events.on(() => show())
  // what waits for the reader, worked out anew
  api.attention.on(() => show())
  // an answer turned late, or who received it is known
  api.delivery.on(() => show())
  // the page drawn again: the chats opened under a finished question marked again
  api.onRendered(() => show())
  show(api.forms())
}
