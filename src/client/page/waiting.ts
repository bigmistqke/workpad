// How the page shows what waits for the reader: its open questions and the agent's messages they
// haven't read (status.ts). The core marks each named form with where it stands (open, pending, received,
// handled; see `api.forms.on`); the page styles those marks (base.css), folds a handled form into
// one line quoting its answer, counts them in the tab title, and puts two toasts in the page's corner, "→ unanswered (n)" for the questions and "→ unread
// (n)" for the messages, each going from one to the next; the second has a ✕ that puts it away
// until another message comes. A message is found on the page by its
// element (`data-wp-message`), or, when it isn't shown, by the element that holds it
// (`data-wp-holds`: a comment's badge), which is sent `wp-reveal` to show it. Arriving by a link that
// ends in `#wp-waiting` (the header's menu, the overview), the page goes to the first. Where an
// answer went is said beside it (api.delivery: forms.ts, the chat, the comments); one no agent
// received for long (late) is counted in a third toast, "→ not received (n)", in the warning colour,
// which goes to each: an element marked `data-wp-delivery="late"`.
import type { Api, FormState, FormStatus, Toast, WpEvent } from '../../define.ts'
import { isQuestionName } from '../../status.ts'
import { answerParts } from '../forms'
import { viewBottom } from './view'
import { land } from '../scroll'
import { WAITING_HASH } from './elsewhere'

let main: HTMLElement
let api: Api
let forms: FormStatus[] = []

// forms the reader opened again to change their answer, by name, with the answer they opened:
// they stay open until a newer answer is handled
const reopened = new Map<string, string>()

const inState = (state: FormState) => forms.filter(f => f.state === state && f.form.isConnected).map(f => f.form)

/** Where an unread message is on the page: its own element, else the one holding it. */
function messageTarget(id: string): HTMLElement | null {
  const own = document.querySelector<HTMLElement>(`[data-wp-message="${CSS.escape(id)}"]`)
  if (own && own.getClientRects().length) return own
  return (
    [...document.querySelectorAll<HTMLElement>('[data-wp-holds]')].find(el =>
      el.dataset.wpHolds!.split(' ').includes(id),
    ) ?? null
  )
}

/** What waits for the reader, top to bottom: open forms and unread messages. */
function targets(kind: 'all' | 'messages' = 'all'): HTMLElement[] {
  const list = [
    ...new Set([
      ...(kind === 'all' ? inState('open') : []),
      ...api
        .unread()
        .map(e => messageTarget(e.id))
        .filter((el): el is HTMLElement => !!el),
    ]),
  ]
  const top = (el: HTMLElement) => el.getBoundingClientRect().top
  return list.sort((a, b) => top(a) - top(b))
}

// the corner's toasts: the questions waiting, the agent's messages unread, and the reader's answers
// no agent received for long; each goes to the next
let waitingToast: Toast
let unreadToast: Toast
let lateToast: Toast
let toastTimer = 0
let unreadShown = false
// closed by its ✕: the messages unread then, by id. The toast stays away until one more comes; they
// stay unread (the tab title still counts them)
let dismissed: Set<string> | null = null

// A form an agent received folds into a card, since it is no longer the reader's to do: what was
// chosen, what was written under it (a few lines), and "received · change" while the agent is on it,
// "decided · change" once it handled it (a click on the card opens the form again). Its chat folds too, into
// "💬 n messages", opened by a click; a message from the agent the reader hasn't read opens it, and
// it stays open once read, until the reader folds it, so a reply never hides in the fold. The card is the page's, put back in the
// form after each update.
const chatsOpen = new Set<string>()

function card(form: HTMLFormElement, name: string, last: WpEvent, state: FormStatus['state']) {
  let el = form.querySelector<HTMLElement>(':scope > .wp-folded')
  if (!el) {
    el = document.createElement('div')
    el.className = 'wp-folded'
    el.innerHTML =
      '<div class="wp-folded-head"><span class="wp-folded-choice"></span><span class="wp-folded-change"></span></div><ul class="wp-folded-choices"></ul><div class="wp-folded-text"></div><button type="button" class="wp-folded-chat"></button>'
    form.prepend(el)
  }
  const { action, chosen, written } = answerParts(last.data, last.action)
  // One answer and no button: it is the title. Else the button it was sent with is the title (or
  // "answered"), and each answer a line under it. Nothing chosen, only written: the text is the
  // answer, said once.
  const list = action || chosen.length > 1 ? chosen : []
  const head = action ?? (chosen.length > 1 ? 'answered' : (chosen[0] ?? written.shift() ?? 'answered'))
  el.querySelector('.wp-folded-choice')!.textContent = `✓ ${head}`
  const choices = el.querySelector<HTMLElement>('.wp-folded-choices')!
  choices.replaceChildren(...list.map(c => Object.assign(document.createElement('li'), { textContent: c })))
  choices.hidden = !list.length
  // who has it, when it said ("received by …")
  const received = api.delivery().get(last.id)?.text ?? 'received'
  el.querySelector('.wp-folded-change')!.textContent = `${state === 'received' ? received : 'decided'} · change`
  const text = el.querySelector<HTMLElement>('.wp-folded-text')!
  text.textContent = written.join('\n\n')
  text.hidden = !written.length
  // the chat: how many messages, and open or folded
  const messages = api.events().filter(e => e.type === 'chat:message' && e.data.chat === name).length
  const thread = form.querySelector<HTMLElement>(':scope > [data-block=chat-thread]')
  const unreadHere =
    !!thread &&
    api
      .unread()
      .some(
        m =>
          thread.querySelector(`[data-wp-message="${CSS.escape(m.id)}"]`) ||
          (m.type === 'chat:message' && m.data.chat === name),
      )
  // a message to read opens it, and it stays open once read, until the reader folds it; and it
  // doesn't fold from under a message being written: its box has the focus, or text not sent yet
  const box = thread?.querySelector<HTMLTextAreaElement>('textarea')
  const writing = !!box && (document.activeElement === box || box.value.trim() !== '')
  if (unreadHere || writing) chatsOpen.add(name)
  const open = chatsOpen.has(name)
  form.toggleAttribute('data-wp-chat-open', open)
  const chat = el.querySelector<HTMLButtonElement>('.wp-folded-chat')!
  chat.hidden = !messages
  chat.textContent = `💬 ${messages} message${messages === 1 ? '' : 's'} ${open ? '▾' : '▸'}`
  chat.setAttribute('aria-expanded', String(open))
}

function show(list: FormStatus[] = forms) {
  forms = list
  for (const { form, name, state, last } of forms) {
    const done = state === 'received' || state === 'handled'
    if (last && reopened.has(name) && reopened.get(name) !== last.id && done) reopened.delete(name)
    const folded = done && !reopened.has(name)
    form.toggleAttribute('data-wp-folded', folded)
    if (folded && last) card(form, name, last, state)
    else {
      form.querySelector(':scope > .wp-folded')?.remove()
      form.removeAttribute('data-wp-chat-open')
    }
  }
  const unread = api.unread().length
  const n = inState('open').length + unread
  const questions = inState('open').length
  if (questions) {
    waitingToast.update(`unanswered (${questions})`)
    waitingToast.show()
  } else waitingToast.hide()
  api.badge('waiting', n ? `!${n}` : null, -1)
  const late = lateAnswers().length
  if (late) {
    lateToast.update(`not received (${late})`)
    lateToast.show()
  } else lateToast.hide()
  // the agent's messages: a toast while there are any. It comes a moment late: a message that
  // arrives in view (an open thread) is read before it would show.
  clearTimeout(toastTimer)
  const ids = api.unread().map(e => e.id)
  if (dismissed && (!unread || ids.some(id => !dismissed!.has(id)))) dismissed = null
  if (dismissed) unreadToast.hide()
  else if (!unread) unreadToast.hide()
  else if (unreadShown) unreadToast.update(`unread (${unread})`)
  else
    toastTimer = window.setTimeout(() => {
      const left = api.unread().length
      if (!left) return
      unreadToast.update(`unread (${left})`)
      unreadToast.show()
      unreadShown = true
    }, 1000)
  if (!unread) unreadShown = false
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

/** Where the late answers are on the page, top to bottom: a form's line goes to its form. */
function lateTargets(): HTMLElement[] {
  const top = (el: HTMLElement) => el.getBoundingClientRect().top
  return [
    ...new Set(
      [...document.querySelectorAll<HTMLElement>('[data-wp-delivery=late]')]
        .filter(el => el.getClientRects().length)
        .map(el => el.closest<HTMLElement>('form') ?? el),
    ),
  ].sort((a, b) => top(a) - top(b))
}

let arriving = location.hash === WAITING_HASH
// a page whose questions were answered meanwhile has none left to go to
setTimeout(() => {
  arriving = false
}, 5000)

// What a jump went to last, and where the page was scrolled then: jumping again goes to the one
// after it, round to the first. Once the reader scrolled themselves, the next one is the first
// below where they are.
let current: HTMLElement | null = null
let scrolledTo = 0

function next(list: HTMLElement[]) {
  const i = current ? list.indexOf(current) : -1
  if (i >= 0 && Math.abs(scrollY - scrolledTo) < 40) return list[(i + 1) % list.length]
  return list.find(f => f.getBoundingClientRect().top > viewBottom() / 2) ?? list[0]
}

function jump(what: 'open' | 'messages' | 'late') {
  const list = what === 'messages' ? targets('messages') : what === 'late' ? lateTargets() : inState('open')
  const target = next(list)
  if (target) jumpTo(target)
}

function jumpTo(target: HTMLElement) {
  current = target
  if (target instanceof HTMLFormElement) {
    // centred in the part of the window the page is seen in (above the terminal drawer), as far as
    // the page allows
    const r = target.getBoundingClientRect()
    scrolledTo = Math.max(
      0,
      Math.min(scrollY + r.top + r.height / 2 - viewBottom() / 2, document.documentElement.scrollHeight - innerHeight),
    )
    // at once, not scrolled to: the reader asked to be there (the overview's count, a toast)
    scrollTo({ top: scrolledTo, behavior: 'instant' })
    if (target.hasAttribute('data-wp-open'))
      target
        .querySelector<HTMLElement>('input:not([type=hidden]), textarea, select, button')
        ?.focus({ preventScroll: true })
    return
  }
  // a message: shown first (what holds it opens), then landed on as a link lands, not its chat
  // centred around it
  target.dispatchEvent(new CustomEvent('wp-reveal', { bubbles: true }))
  land(target)
  scrolledTo = scrollY
}

export function trackWaiting(root: HTMLElement, core: Api) {
  main = root
  api = core
  waitingToast = api.toast('', { ms: 0, icon: '→', name: 'waiting', order: -2, onClick: () => jump('open') })
  unreadToast = api.toast('', {
    ms: 0,
    icon: '→',
    name: 'unread',
    order: -1,
    onClick: () => jump('messages'),
    onDismiss: () => {
      dismissed = new Set(api.unread().map(e => e.id))
      unreadShown = false
    },
  })
  lateToast = api.toast('', {
    ms: 0,
    icon: '→',
    kind: 'warn',
    name: 'not-received',
    order: -1,
    onClick: () => jump('late'),
  })
  waitingToast.hide()
  unreadToast.hide()
  lateToast.hide()
  // a folded form opens again on a click, to change the answer; not on one in its thread, which
  // stays open under it
  main.addEventListener('click', e => {
    const target = e.target as HTMLElement
    const form = target.closest<HTMLFormElement>('form[data-wp-folded]')
    if (!form || target.closest('[data-block=chat-thread]')) return
    e.preventDefault()
    // its chat, folded or open: not the form
    if (target.closest('.wp-folded-chat')) {
      const name = form.getAttribute('name')!
      if (chatsOpen.has(name) || form.hasAttribute('data-wp-chat-open')) {
        chatsOpen.delete(name)
        form.removeAttribute('data-wp-chat-open')
      } else chatsOpen.add(name)
      show(forms)
      return
    }
    const name = form.getAttribute('name')!
    const last = api.last(name)
    if (last) reopened.set(name, last.id)
    show(forms)
    form.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select')?.focus({ preventScroll: true })
  })
  // a link to a folded form's chat, or to a message in it (#chat:…, #message:…): the chat opens
  main.addEventListener('wp-reveal', e => {
    const target = e.target as HTMLElement
    const form = target.closest<HTMLFormElement>('form[data-wp-folded]')
    if (!form || !target.closest('[data-block=chat-thread]')) return
    chatsOpen.add(form.getAttribute('name')!)
    show(forms)
  })
  api.forms.on(show)
  // a message read, or a new one
  api.events.on(() => show())
  // an answer turned late, or who received it is known
  api.delivery.on(() => show())
  show(api.forms())
}
