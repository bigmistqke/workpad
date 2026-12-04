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
import { CHAT_ICON, LATE_ICON, QUESTION_ICON } from '../../icons.ts'
import { isQuestionName, settleOf } from '../../status.ts'
import { answerParts } from '../forms'
import { land, reveal } from '../scroll'
import { cycle, topOf, type Cycle } from './cycle'
import { badge, oneLine } from './dock'
import { QUESTIONS_HASH, UNREAD_HASH, WAITING_HASH } from './elsewhere'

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

/** What waits for the reader, top to bottom: open forms and unread messages, or one of the two. */
function targets(kind: 'all' | 'questions' | 'messages' = 'all'): HTMLElement[] {
  // one for each message: an element holding several (a comment's badge) is there for each
  const list = [
    ...(kind !== 'messages' ? inState('open') : []),
    ...(kind === 'questions' ? lateTargets().filter(el => el.matches('form')) : []),
    ...(kind !== 'questions'
      ? api
          .unread()
          .map(e => messageTarget(e.id))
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
// (plugins/form); folded, it shows instead its bar (✓, the question's first sentence, how it was
// decided when that says more than the ✓, "received by …" or "in the chat", and ✎, which opens the
// form again), the answer after a ↳, and a bar at its foot for each of its chats (base.css .wp-window-foot): its name,
// how many messages, "(3)", how many are new, its last one on one line, and its ↘, lit while the
// chat is in the dock (page/dock.ts marks it). A click on a chat's bar puts that chat in the dock
// and opens its panel; the window holds none of their messages. The chats stay in the form, hidden,
// so the dock still knows them: an agent's new message counts on its bubble or on (…), as for any
// chat, and opens nothing. A click anywhere else on the window opens the form again, its chats with
// it, until a newer decision comes. What it shows folded (.wp-folded) is the page's, put back in the
// form after each update.

/** What decided a finished form, so it stays open again until a newer one: its answer, or its settle. */
function decidedBy(name: string, state: FormState, last: WpEvent | null | undefined): string | null {
  if (state === 'settled') return settleOf(name, api.events())?.id ?? 'settled'
  return last?.id ?? null
}

/** The question a form asks, short: the title in its bar, else its first block's first sentence. */
function question(form: HTMLFormElement) {
  const own = '.wp-folded, .wp-form-bar, .wp-form-held, .wp-form-settled, .wp-form-status, .wp-form-chat'
  const body = form.querySelector<HTMLElement>(':scope > .wp-form-body') ?? form
  const first =
    form.querySelector<HTMLElement>(':scope > .wp-form-bar .wp-window-title') ??
    [...body.children].find(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.matches(own) && !!el.textContent?.trim(),
    )
  const text = (first?.textContent ?? '').replace(/\s+/g, ' ').trim()
  // up to and with the first "?" or "." that ends a sentence
  const sentence = /^.*?[?.](?=\s|$)/.exec(text)?.[0] ?? text
  return sentence.length > 160 ? `${sentence.slice(0, 160)}…` : sentence
}

/** A form's chats, in their order in it: its own and those written in it (plugins/form). */
const chatsOf = (form: HTMLFormElement) => [
  ...form.querySelectorAll<HTMLElement>(`.wp-chat-window[data-form="${CSS.escape(form.getAttribute('name') ?? '')}"]`),
]

function card(form: HTMLFormElement, name: string, last: WpEvent | null | undefined, state: FormState) {
  let el = form.querySelector<HTMLElement>(':scope > .wp-folded')
  if (!el) {
    el = document.createElement('div')
    el.className = 'wp-folded'
    el.innerHTML =
      // the window's bar: ✓ (it is decided), the question, how, when that says more, and ✎
      '<div class="wp-window-bar wp-folded-bar"><span class="wp-folded-tick" aria-hidden="true">✓</span>' +
      '<span class="wp-window-name"><span class="wp-window-title wp-folded-question"></span></span>' +
      '<span class="wp-window-state wp-folded-how"></span>' +
      '<button type="button" class="wp-window-button wp-folded-reopen" title="Change the answer" aria-label="change">✎</button></div>' +
      // the answer, after a ↳, as a reply to it
      '<div class="wp-folded-answer"><span class="wp-folded-arrow" aria-hidden="true">↳</span><div class="wp-folded-what">' +
      '<div class="wp-folded-choice"></div><ul class="wp-folded-choices"></ul><div class="wp-folded-text"></div></div></div>'
    form.prepend(el)
  }
  const chats = chatsOf(form)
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
      : chats.length
        ? 'settled in the chat'
        : 'answered elsewhere'
    how = chats.length ? 'in the chat' : ''
  } else {
    const parts = answerParts(last!.data, last!.action)
    written = parts.written
    list = parts.action || parts.chosen.length > 1 ? parts.chosen : []
    head = parts.action ?? (parts.chosen.length > 1 ? 'answered' : (parts.chosen[0] ?? written.shift() ?? 'answered'))
    // who has it, while one has it ("received by …"); handled, the ✓ says it all
    how = state === 'received' ? (api.delivery().get(last!.id)?.text ?? 'received') : ''
  }
  el.querySelector('.wp-folded-how')!.textContent = how
  el.querySelector('.wp-folded-choice')!.textContent = head
  const choices = el.querySelector<HTMLElement>('.wp-folded-choices')!
  choices.replaceChildren(...list.map(c => Object.assign(document.createElement('li'), { textContent: c })))
  choices.hidden = !list.length
  const text = el.querySelector<HTMLElement>('.wp-folded-text')!
  text.textContent = written.join('\n\n')
  text.hidden = !written.length
  // a bar at its foot for each of its chats, in their order; none without a chat
  const unread = api.unread()
  const bars = chats.map(win => {
    const chat = win.dataset.chat!
    let bar = el.querySelector<HTMLButtonElement>(`:scope > .wp-folded-chat[data-chat="${CSS.escape(chat)}"]`)
    if (!bar) {
      bar = document.createElement('button')
      bar.type = 'button'
      bar.className = 'wp-window-foot wp-folded-chat'
      bar.dataset.chat = chat
      bar.title = 'Read it in the dock'
      bar.innerHTML =
        '<span class="wp-window-name"><span class="wp-window-title"></span></span>' +
        '<span class="wp-unread-badge" hidden></span>' +
        '<span class="wp-window-button wp-folded-chat-dock" aria-hidden="true">↘</span>'
    }
    const fresh = unread.filter(e => e.type === 'chat:message' && e.data.chat === chat).length
    // its title, as its window names it (plugins/chat), and how many are unread: the dock's badge
    const title = win.dataset.title || chat
    bar.querySelector('.wp-window-title')!.textContent = title
    badge(bar.querySelector<HTMLElement>('.wp-unread-badge')!, fresh)
    // lit while it is in the dock, as its window's ↘ (dock.ts marks both)
    bar.toggleAttribute('data-wp-docked', win.hasAttribute('data-wp-docked'))
    bar.setAttribute('aria-label', `chat ${title}${fresh ? `, ${fresh} unread` : ''}: read it in the dock`)
    return bar
  })
  for (const old of el.querySelectorAll(':scope > .wp-folded-chat'))
    if (!bars.includes(old as HTMLButtonElement)) old.remove()
  bars.forEach((bar, i) => {
    if (el.children[2 + i] !== bar) el.insertBefore(bar, el.children[2 + i] ?? null)
  })
}

/**
 * A finished question opened again (its ✎): in its bar, a way back to its answer as it was, sending
 * nothing (`back`). Esc in the form does the same.
 */
function backButton(form: HTMLFormElement, on: boolean) {
  const bar = form.querySelector<HTMLElement>(':scope > .wp-form-bar')
  let button = bar?.querySelector<HTMLButtonElement>(':scope > .wp-form-back')
  if (!on || !bar) return button?.remove()
  if (button) return
  button = document.createElement('button')
  button.type = 'button'
  button.className = 'wp-window-button wp-form-back'
  button.title = 'Back to the answer, changing nothing (Esc)'
  button.setAttribute('aria-label', 'back to the answer')
  button.textContent = '↩'
  bar.append(button)
}

/** Fold a question opened again back to its answer, as it was: nothing sent. */
function back(form: HTMLFormElement) {
  const name = form.getAttribute('name')!
  if (!reopened.delete(name)) return
  // folded at once, also with something left in its chat's box (kept there for when it opens again)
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
  for (const { form, name, state, last } of forms) {
    const done = state === 'received' || state === 'handled' || state === 'settled'
    const by = done ? decidedBy(name, state, last) : null
    // opened again to change it: open until a newer decision
    if (done && reopened.has(name) && reopened.get(name) !== by) reopened.delete(name)
    const folded = !!by && !reopened.has(name) && (form.hasAttribute('data-wp-folded') || !writing(form))
    form.toggleAttribute('data-wp-folded', folded)
    if (folded) card(form, name, last, state)
    else form.querySelector(':scope > .wp-folded')?.remove()
    backButton(form, !folded && !!by && reopened.has(name))
  }
  const unread = api.unread().length
  const n = inState('open').length + unread
  questionsPill.refresh()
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
    questionsPill.refresh()
    latePill.refresh()
    unreadPill.refresh()
  })
  // arrived to answer: the first thing waiting, once the page knows (the log loads after the page)
  if (arriving && n) {
    const kind = arriving
    arriving = false
    history.replaceState(history.state, '', location.pathname + location.search)
    requestAnimationFrame(() => {
      const first = targets(kind)[0] ?? targets()[0]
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

// arrived by a link to what waits (the header's menu, the overview's pills): which of it to go to
const ARRIVING = { [WAITING_HASH]: 'all', [QUESTIONS_HASH]: 'questions', [UNREAD_HASH]: 'messages' } as const
let arriving: 'all' | 'questions' | 'messages' | false = ARRIVING[location.hash as keyof typeof ARRIVING] ?? false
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
  questionsPill = cycle('open questions', () => inState('open'), jumpTo, {
    name: 'questions',
    order: -2,
    icon: QUESTION_ICON,
  })
  unreadPill = cycle('unread', () => targets('messages'), jumpTo, {
    name: 'unread',
    icon: CHAT_ICON,
    order: -1,
    when: () => !dismissed && unreadShown,
    onDismiss: () => {
      dismissed = new Set(api.unread().map(e => e.id))
      unreadShown = false
    },
  })
  latePill = cycle('not received', lateTargets, jumpTo, {
    tone: 'warn',
    name: 'not-received',
    icon: LATE_ICON,
    order: -1,
    when: () => lateAnswers().length > 0,
  })
  const dockIt = (win: HTMLElement | null | undefined) =>
    win?.dispatchEvent(new CustomEvent('wp-chat-dock', { bubbles: true }))
  // a finished form: a chat's bar puts that chat in the dock and opens it there; anywhere else opens
  // the form again, to change the answer
  main.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const form = target.closest<HTMLFormElement>('form[data-wp-folded]')
    if (!form || target.closest('.wp-chat-window')) return
    e.preventDefault()
    const bar = target.closest<HTMLElement>('.wp-folded-chat')
    if (bar) {
      dockIt(chatsOf(form).find(w => w.dataset.chat === bar.dataset.chat))
      return
    }
    const name = form.getAttribute('name')!
    const status = forms.find(f => f.form === form)
    const by = status ? decidedBy(name, status.state, status.last) : null
    if (by) reopened.set(name, by)
    show(forms)
    form.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select')?.focus({ preventScroll: true })
  })
  // a question opened again: its ↩, or Esc in it, back to its answer as it was
  main.addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest('.wp-form-back')
    const form = button?.closest<HTMLFormElement>('form')
    if (!form) return
    e.preventDefault()
    back(form)
  })
  main.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return
    const form = (e.target as HTMLElement).closest?.<HTMLFormElement>('form[name]')
    if (!form || !form.querySelector(':scope > .wp-form-bar > .wp-form-back')) return
    e.preventDefault()
    back(form)
  })
  // a link to one of a finished form's chats (#chat:…): that chat opens in the dock, and the page goes
  // to the form. A message in it (#message:…) is the dock's to show (page/dock.ts)
  main.addEventListener('wp-reveal', e => {
    const target = e.target as HTMLElement
    const form = target.closest<HTMLFormElement>('form[data-wp-folded]')
    if (!form || target.closest('[data-wp-id]')) return
    // the chat the link is to: the element with its id holds its window (not the form, whose own
    // link goes to the form)
    const win =
      target.closest<HTMLElement>('.wp-chat-window') ??
      target.closest('[data-block=chat-thread]')?.querySelector<HTMLElement>('.wp-chat-window') ??
      null
    if (!win || !chatsOf(form).includes(win)) return
    dockIt(win)
    const detail = (e as CustomEvent<{ land?: HTMLElement } | null>).detail
    if (detail) detail.land = form
  })
  // a chat's box left with nothing in it: its form folds if it was decided meanwhile
  main.addEventListener('focusout', e => {
    if ((e.target as HTMLElement).matches?.('form .wp-chat-window[data-form] textarea')) setTimeout(() => show())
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
