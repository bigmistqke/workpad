// How the page shows what waits for the reader: its open questions and the agent's messages they
// haven't read (status.ts). The core marks each named form with where it stands (open, pending, received,
// handled, settled; see `api.forms.on`); the page styles those marks (base.css), folds a finished
// form into a box with its question, its answer and its chat's bar, counts them in the tab title, and puts a pill in the page's corner
// (cycle.ts), "unread" for the messages, going from one to the next (shift-click: the one before),
// saying where the reader is among them ("2 of 5"), with a ✕ that puts it away until another message
// comes. An open question has no pill: its form says "● unanswered" where it is. A message is found on the page by its
// element (`data-wp-message`), or, when it isn't shown, by the element that holds it
// (`data-wp-holds`: a comment's badge), which is sent `wp-reveal` to show it. Arriving by a link that
// ends in `#wp-waiting` (the header's menu, the overview), the page goes to the first. Where an
// answer went is said beside it (api.delivery: forms.ts, the chat, the comments); one no agent
// received for long (late) is counted in a third pill, "not received", in the warning colour,
// which goes to each: an element marked `data-wp-delivery="late"`.
import type { Api, FormState, FormStatus, WpEvent } from '../../define.ts'
import { isQuestionName, settleOf } from '../../status.ts'
import { answerParts } from '../forms'
import { land, reveal } from '../scroll'
import { cycle, topOf, type Cycle } from './cycle'
import { byChat, oneLine } from './dock'
import { WAITING_HASH } from './elsewhere'

let main: HTMLElement
let api: Api
let forms: FormStatus[] = []

// forms the reader opened again to change their answer, by name, with the answer they opened:
// they stay open until a newer answer is handled
const reopened = new Map<string, string>()

const inState = (state: FormState) => forms.filter(f => f.state === state && f.form.isConnected).map(f => f.form)

/**
 * Where an unread message is on the page: its own element (also one its chat's window leaves out, or one
 * in the dock, which opens for it: page/dock.ts), else the one holding it.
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

/** What waits for the reader, top to bottom: open forms and unread messages. */
function targets(kind: 'all' | 'messages' = 'all'): HTMLElement[] {
  // one for each message: an element holding several (a comment's badge) is there for each
  const list = [
    ...(kind === 'all' ? inState('open') : []),
    ...api
      .unread()
      .map(e => messageTarget(e.id))
      .filter((el): el is HTMLElement => !!el),
  ]
  return list.sort((a, b) => topOf(a) - topOf(b))
}

// the corner's pills: the agent's messages unread, and the reader's answers no agent received for
// long; each goes to the next
let unreadPill: Cycle
let latePill: Cycle
let toastTimer = 0
let unreadShown = false
// closed by its ✕: the messages unread then, by id. The toast stays away until one more comes; they
// stay unread (the tab title still counts them)
let dismissed: Set<string> | null = null

// A finished question folds into one box, whether the reader answered it with the form (an agent
// received it, or handled it) or it was settled in its chat (or elsewhere: `workpad settle`). The box
// has a title bar (✓, the question, and how it was decided: "received by …", "decided", "decided in
// the chat", then "change", which opens the form again), the answer, large, and, when the form has a
// chat, that chat's own title bar at its foot: its name, how many messages, its last one on one line,
// and its ↘, lit while the chat is in the dock (base.css). A click on that bar puts the chat in the
// dock and opens its panel (page/dock.ts); the box holds none of its messages. The chat's window stays
// in the form, hidden, so the dock still knows it: an agent's new message counts on its bubble or on
// (…), as for any chat, and opens nothing. A click anywhere else on the box opens the form again, its
// chat window with it, until a newer decision comes. The box is the page's, put back in the form
// after each update.

/** What decided a finished form, so it stays open again until a newer one: its answer, or its settle. */
function decidedBy(name: string, state: FormState, last: WpEvent | null | undefined): string | null {
  if (state === 'settled') return settleOf(name, api.events())?.id ?? 'settled'
  return last?.id ?? null
}

/** The question a form asks, short: its title, else its first block's words. */
function question(form: HTMLFormElement) {
  const own = '.wp-folded, .wp-form-held, .wp-form-settled, .wp-form-status, [data-block=chat-thread]'
  const first =
    form.querySelector<HTMLElement>(':scope > .wp-form-title') ??
    [...form.children].find(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.matches(own) && !!el.textContent?.trim(),
    )
  const text = (first?.textContent ?? '').replace(/\s+/g, ' ').trim()
  return text.length > 160 ? `${text.slice(0, 160)}…` : text
}

const plural = (n: number) => `${n} message${n === 1 ? '' : 's'}`

function card(form: HTMLFormElement, name: string, last: WpEvent | null | undefined, state: FormState) {
  let el = form.querySelector<HTMLElement>(':scope > .wp-folded')
  if (!el) {
    el = document.createElement('div')
    el.className = 'wp-folded'
    el.innerHTML =
      // the title bar: ✓, the question, how it was decided · change
      '<div class="wp-folded-head"><span class="wp-folded-tick" aria-hidden="true">✓</span><span class="wp-folded-question"></span>' +
      '<span class="wp-folded-change"><span class="wp-folded-how"></span> · <button type="button" class="wp-folded-reopen" title="Open the question again">change</button></span></div>' +
      // the answer
      '<div class="wp-folded-answer"><div class="wp-folded-choice"></div><ul class="wp-folded-choices"></ul><div class="wp-folded-text"></div></div>' +
      // its chat's title bar
      '<button type="button" class="wp-folded-chatbar" title="Read it in the dock"><span class="wp-folded-chat-name"></span><span class="wp-folded-chat-count"></span>' +
      '<span class="wp-folded-chat-fresh"></span><span class="wp-folded-chat-last"></span><span class="wp-folded-chat-dock" aria-hidden="true">↘</span></button>'
    form.prepend(el)
  }
  const thread = form.querySelector<HTMLElement>(':scope > [data-block=chat-thread]')
  const win = thread?.querySelector<HTMLElement>('.wp-chat-window[data-chat]') ?? null
  el.querySelector('.wp-folded-question')!.textContent = question(form)
  // The answer. One answer and no button: it is the answer. Else the button it was sent with (or
  // "answered"), and each answer a line under it. Nothing chosen, only written: the text, said once.
  // Settled: the message that settled it, else where it was settled.
  let head: string
  let list: string[] = []
  let written: string[] = []
  let how: string
  if (state === 'settled') {
    const events = api.events()
    const id = settleOf(name, events)?.data?.message
    const by = id ? events.find(e => e.id === id) : undefined
    const line = by ? oneLine(String(by.data.text ?? '')) : ''
    head = line
      ? line.length > 280
        ? `${line.slice(0, 280)}…`
        : line
      : thread
        ? 'settled in the chat'
        : 'answered elsewhere'
    how = thread ? 'decided in the chat' : 'settled'
  } else {
    const parts = answerParts(last!.data, last!.action)
    written = parts.written
    list = parts.action || parts.chosen.length > 1 ? parts.chosen : []
    head = parts.action ?? (parts.chosen.length > 1 ? 'answered' : (parts.chosen[0] ?? written.shift() ?? 'answered'))
    // who has it, when it said ("received by …")
    how = state === 'received' ? (api.delivery().get(last!.id)?.text ?? 'received') : 'decided'
  }
  el.querySelector('.wp-folded-how')!.textContent = how
  el.querySelector('.wp-folded-choice')!.textContent = head
  const choices = el.querySelector<HTMLElement>('.wp-folded-choices')!
  choices.replaceChildren(...list.map(c => Object.assign(document.createElement('li'), { textContent: c })))
  choices.hidden = !list.length
  const text = el.querySelector<HTMLElement>('.wp-folded-text')!
  text.textContent = written.join('\n\n')
  text.hidden = !written.length
  // its chat's title bar; none without a chat
  const bar = el.querySelector<HTMLButtonElement>('.wp-folded-chatbar')!
  bar.hidden = !win
  if (!win) return
  const chat = win.dataset.chat!
  const messages = byChat(api.events()).get(chat) ?? []
  const fresh = api.unread().filter(e => e.type === 'chat:message' && e.data.chat === chat).length
  const latest = messages.at(-1)
  bar.querySelector('.wp-folded-chat-name')!.textContent = chat
  bar.querySelector('.wp-folded-chat-count')!.textContent = messages.length ? plural(messages.length) : 'no messages yet'
  const freshEl = bar.querySelector<HTMLElement>('.wp-folded-chat-fresh')!
  freshEl.textContent = fresh ? `${fresh} new` : ''
  freshEl.hidden = !fresh
  bar.querySelector('.wp-folded-chat-last')!.textContent = latest
    ? `${latest.from === 'cli' ? 'agent' : 'you'}: ${oneLine(String(latest.data.text ?? ''))}`
    : ''
  bar.setAttribute('aria-label', `chat ${chat}, ${plural(messages.length)}: read it in the dock`)
}

/** A form's chat being written in: its box has the focus, or text not sent yet. It doesn't fold from under that. */
function writing(form: HTMLFormElement) {
  const box = form.querySelector<HTMLTextAreaElement>(':scope > [data-block=chat-thread] .wp-chat-home textarea')
  return !!box && (document.activeElement === box || box.value.trim() !== '')
}

function show(list: FormStatus[] = forms) {
  forms = list
  for (const { form, name, state, last } of forms) {
    const done = state === 'received' || state === 'handled' || state === 'settled'
    const by = done ? decidedBy(name, state, last) : null
    // opened again to change it: open until a newer decision
    if (done && reopened.has(name) && reopened.get(name) !== by) reopened.delete(name)
    const folded = !!by && !reopened.has(name) && (form.hasAttribute('data-wp-folded') || !writing(form))
    form.toggleAttribute('data-wp-folded', folded)
    if (folded) card(form, name, last, state)
    else form.querySelector(':scope > .wp-folded')?.remove()
  }
  const unread = api.unread().length
  const n = inState('open').length + unread
  api.badge('waiting', n ? `!${n}` : null, -1)
  latePill.refresh()
  // the agent's messages: a pill while there are any. It comes a moment late: a message that
  // arrives in view (an open thread) is read before it would show.
  clearTimeout(toastTimer)
  const ids = api.unread().map(e => e.id)
  if (dismissed && (!unread || ids.some(id => !dismissed!.has(id)))) dismissed = null
  if (!unread) unreadShown = false
  if (dismissed || !unread || unreadShown) unreadPill.refresh()
  else
    toastTimer = window.setTimeout(() => {
      if (!api.unread().length) return
      unreadShown = true
      unreadPill.refresh()
    }, 1000)
  // once what draws them has (a chat's messages, their delivery lines), counted again
  requestAnimationFrame(() => {
    latePill.refresh()
    unreadPill.refresh()
  })
  // arrived to answer: the first thing waiting, once the page knows (the log loads after the page)
  if (arriving && n) {
    arriving = false
    history.replaceState(history.state, '', location.pathname + location.search)
    requestAnimationFrame(() => {
      const first = targets()[0]
      if (first) jumpTo(first)
    })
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
 * that doesn't show it (earlier than its window shows, or in the dock) to itself, which opens its chat (page/dock.ts).
 */
function lateTargets(): HTMLElement[] {
  return [
    ...new Set(
      [...document.querySelectorAll<HTMLElement>('[data-wp-delivery=late]')]
        .filter(el => el.getClientRects().length || el.closest('.wp-chat'))
        .map(el => (el.getClientRects().length ? (el.closest<HTMLElement>('form') ?? el) : el)),
    ),
  ].sort((a, b) => topOf(a) - topOf(b))
}

let arriving = location.hash === WAITING_HASH
// a page whose questions were answered meanwhile has none left to go to
setTimeout(() => {
  arriving = false
}, 5000)

function jumpTo(target: HTMLElement) {
  // a message shown first (what holds it opens); then landed on as a link lands: its start at the
  // top of the view, so a question is read from its beginning, not from its middle (a tall form),
  // and a message is not its chat centred around it
  if (!(target instanceof HTMLFormElement)) target = reveal(target)
  land(target)
  if (target instanceof HTMLFormElement && target.hasAttribute('data-wp-open'))
    target
      .querySelector<HTMLElement>('input:not([type=hidden]), textarea, select, button')
      ?.focus({ preventScroll: true })
}

export function trackWaiting(root: HTMLElement, core: Api) {
  main = root
  api = core
  unreadPill = cycle(api, 'unread', () => targets('messages'), jumpTo, {
    name: 'unread',
    order: -1,
    when: () => !dismissed && unreadShown,
    onDismiss: () => {
      dismissed = new Set(api.unread().map(e => e.id))
      unreadShown = false
    },
  })
  latePill = cycle(api, 'not received', lateTargets, jumpTo, {
    kind: 'warn',
    name: 'not-received',
    order: -1,
    when: () => lateAnswers().length > 0,
  })
  const chatOf = (form: HTMLFormElement) =>
    form.querySelector<HTMLElement>(':scope > [data-block=chat-thread] .wp-chat-window[data-chat]')
  // a finished form's box: its chat's bar puts the chat in the dock and opens it there; anywhere else
  // opens the form again, to change the answer
  main.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const form = target.closest<HTMLFormElement>('form[data-wp-folded]')
    if (!form || target.closest('[data-block=chat-thread]')) return
    e.preventDefault()
    if (target.closest('.wp-folded-chatbar')) {
      chatOf(form)?.dispatchEvent(new CustomEvent('wp-chat-dock', { bubbles: true }))
      return
    }
    const name = form.getAttribute('name')!
    const status = forms.find(f => f.form === form)
    const by = status ? decidedBy(name, status.state, status.last) : null
    if (by) reopened.set(name, by)
    show(forms)
    form.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select')?.focus({ preventScroll: true })
  })
  // a link to a finished form's chat (#chat:…): its chat opens in the dock, and the page goes to its
  // box. A message in it (#message:…) is the dock's to show (page/dock.ts)
  main.addEventListener('wp-reveal', e => {
    const target = e.target as HTMLElement
    const form = target.closest<HTMLFormElement>('form[data-wp-folded]')
    if (!form || !target.closest('[data-block=chat-thread]') || target.closest('[data-wp-id]')) return
    chatOf(form)?.dispatchEvent(new CustomEvent('wp-chat-dock', { bubbles: true }))
    const detail = (e as CustomEvent<{ land?: HTMLElement } | null>).detail
    if (detail) detail.land = form
  })
  // a chat's box left with nothing in it: its form folds if it was decided meanwhile
  main.addEventListener('focusout', e => {
    if ((e.target as HTMLElement).matches?.('form > [data-block=chat-thread] textarea')) setTimeout(() => show())
  })
  // a form's chat drawn: its bar knows it
  document.addEventListener('wp-chat-window', () => show())
  api.forms.on(show)
  // a message read, or a new one
  api.events.on(() => show())
  // an answer turned late, or who received it is known
  api.delivery.on(() => show())
  show(api.forms())
}
