// Named forms: workpad's one interaction primitive, in the browser. A `<form name>` without an
// `action` (one with an action submits normally) is a question; submitting it appends an event
// whose type is the form's name, the button its `action` and the fields its `data`. This holds on
// every page.
//
// What the core does with such a form, without drawing anything:
// - sends a submit as an event, shown at once (optimistic), and says how that went: `data-wp-state`
//   is sending (shown, not yet confirmed), sent or failed (taken back);
// - keeps what the reader typed until it is sent (localStorage, per page and form), across
//   re-renders and reloads;
// - puts the last answer back into the form, and its button in `data-wp-sent`;
// - marks where the form stands, from the log and the listeners, with one of these attributes:
//     data-wp-open      no answer yet, or the agent asks again (a listen asks for it by name after
//                       its answer was handled)
//     data-wp-pending   answered, but no agent has received the answer yet
//     data-wp-received  an agent received the answer, and hasn't handled it yet
//     data-wp-handled   the agent handled its latest answer; data-wp-outcome quotes it in one line
//     data-wp-held      an agent put it on hold (`workpad hold`): the attribute is the reason,
//                       said on the form too (`.wp-form-held`), as it doesn't wait for the reader now
//     data-wp-settled   answered elsewhere (`workpad settle`); settled by a chat message
//                       (`workpad append --settles`), it links to it at its top (`.wp-form-settled`)
//     data-wp-parked    written parked (the form marked `data-parked`) and not answered: an idea
//                       set aside, which waits for no one
// and, for a few seconds after a send went through, `data-wp-just-sent`, to confirm it
//
// How that looks is the page's: it styles the attributes, and can follow `api.forms.on`. A form
// marked `data-wp-self` (or inside an element that is) keeps its own fields: no drafts and no last
// answer are written into it, for a block's component that shows them itself.
import type { ActionPlace, Api, FormState, FormStatus } from '../define'
import { STATES, settleNested, settleOf, isQuestionName, questionState } from '../status.ts'
import { reactive } from './reactive'
import { storageKey } from './base.ts'
import { ofPage, setAttr, setData, setText } from './dom'

type Data = Record<string, unknown>

let root: HTMLElement
let api: Api
let page = ''

/** The forms the core looks after: named (a name without a colon: see isQuestionName), without an action. */
const managed = (form: HTMLFormElement) =>
  isQuestionName(form.getAttribute('name') ?? '') && !form.hasAttribute('action')
// in the page's content, or in a slot a plugin draws into (a comment's thread: its chat's forms)
const forms = () => [...document.querySelectorAll('form')].filter(f => managed(f) && ofPage(root, f))
const keepsOwnFields = (form: HTMLFormElement) => !!form.closest('[data-wp-self]')

// ---- reading and writing a form ----------------------------------------------------------------

// An option for an answer not on the list (`:radio[Other]{name=… other}`): a radio or checkbox
// marked `data-wp-other`, with a text box (`data-wp-other-text`, no name of its own) in its label.
// It sends what was typed; typing picks it; an answer that is none of the other options goes back
// into its box.
const otherText = (option: HTMLInputElement) =>
  option.closest('label')?.querySelector<HTMLInputElement>('[data-wp-other-text]') ?? null
const isOther = (el: Element): boolean => el instanceof HTMLInputElement && el.hasAttribute('data-wp-other')

export function readForm(form: HTMLFormElement): Data {
  const data: Data = {}
  const elements = [...form.elements] as HTMLInputElement[]
  const boxes: Record<string, number> = {}
  for (const el of elements) if (el.name && el.type === 'checkbox') boxes[el.name] = (boxes[el.name] ?? 0) + 1
  for (const el of elements) {
    if (!el.name || el.type === 'submit' || el.type === 'button' || el.type === 'reset' || el.type === 'file') continue
    // an other-option sends what was typed in its box: read, not written into the option (for a
    // radio or checkbox that would change its value attribute, and so the page's HTML)
    const value = isOther(el) ? (otherText(el)?.value.trim() ?? '') : el.value
    if (el.type === 'checkbox') {
      if (boxes[el.name] > 1) {
        const list = (data[el.name] ??= []) as string[]
        if (el.checked) list.push(value)
      } else data[el.name] = el.checked
    } else if (el.type === 'radio') {
      if (el.checked) data[el.name] = value
      else data[el.name] ??= null
    } else if ((el as unknown) instanceof HTMLSelectElement && (el as unknown as HTMLSelectElement).multiple) {
      data[el.name] = [...(el as unknown as HTMLSelectElement).selectedOptions].map(o => o.value)
    } else data[el.name] = el.value
  }
  return data
}

function writeForm(form: HTMLFormElement, data: Data) {
  const elements = [...form.elements] as HTMLInputElement[]
  // what the listed options of a name send, so an answer that is none of them is the other one's
  const listed = (name: string) =>
    elements
      .filter(e => e.name === name && !isOther(e) && (e.type === 'radio' || e.type === 'checkbox'))
      .map(e => e.value)
  for (const el of elements) {
    if (!el.name || !(el.name in data) || ['submit', 'button', 'hidden', 'file'].includes(el.type)) continue
    const v = data[el.name]
    if (isOther(el)) {
      const own = listed(el.name)
      const rest = (Array.isArray(v) ? v : [v]).filter(
        x => typeof x === 'string' && x !== '' && !own.includes(x),
      ) as string[]
      el.checked = rest.length > 0
      const text = otherText(el)
      if (text && text !== document.activeElement) text.value = rest.join(', ')
      continue
    }
    if (el.type === 'checkbox') el.checked = Array.isArray(v) ? v.includes(el.value) : !!v
    else if (el.type === 'radio') el.checked = v === el.value
    else el.value = v == null ? '' : String(v)
  }
}

/** Typing in an other-option's box picks it (and an empty box, for a checkbox, unpicks it). */
function onOtherInput(e: Event) {
  const text = e.target as HTMLInputElement
  if (!text.matches?.('[data-wp-other-text]')) return
  const option = text.closest('label')?.querySelector<HTMLInputElement>('[data-wp-other]')
  if (!option) return
  if (text.value.trim()) option.checked = true
  else if (option.type === 'checkbox') option.checked = false
}

// ---- drafts ------------------------------------------------------------------------------------

const draftKey = (form: HTMLFormElement) => storageKey(`wp-draft:${page}:${form.getAttribute('name')}`)

function saveDraft(e: Event) {
  const form = (e.target as Element | null)?.closest?.('form')
  if (!form || !managed(form) || !ofPage(root, form) || keepsOwnFields(form)) return
  try {
    localStorage.setItem(draftKey(form), JSON.stringify(readForm(form)))
  } catch {
    /* storage unavailable */
  }
}

/** Unsent drafts back into their forms; a form being typed in is left alone. */
function restoreDrafts() {
  for (const form of forms()) {
    if (keepsOwnFields(form) || form.contains(document.activeElement)) continue
    let draft: Data | null = null
    try {
      draft = JSON.parse(localStorage.getItem(draftKey(form)) ?? 'null')
    } catch {
      /* storage unavailable */
    }
    if (draft) writeForm(form, draft)
  }
}

export const dropDraft = (form: HTMLFormElement) => {
  try {
    localStorage.removeItem(draftKey(form))
  } catch {
    /* storage unavailable */
  }
}

/** Whether the reader left something unsent in the form: its draft is kept. */
export function hasDraft(form: HTMLFormElement): boolean {
  try {
    return localStorage.getItem(draftKey(form)) != null
  } catch {
    return false
  }
}

/**
 * The form's fields as the answer `data` left them, and nothing else picked or written (`null`:
 * nothing at all, as for a question decided in its chat). Its hidden fields keep their values. For the
 * page, putting a decided question's answer back (page/waiting.ts); the draft is the caller's.
 */
export function fillAnswer(form: HTMLFormElement, data: Data | null) {
  for (const el of [...form.elements] as HTMLInputElement[]) {
    if (el.form !== form || ['submit', 'button', 'hidden', 'file', 'reset'].includes(el.type)) continue
    // a field of the answer: named, or an other-option's box (not a chat's box in the form)
    if (!el.name && !el.hasAttribute('data-wp-other-text')) continue
    if (el.type === 'radio' || el.type === 'checkbox') el.checked = false
    else if ((el as unknown) instanceof HTMLSelectElement)
      for (const o of (el as unknown as HTMLSelectElement).options) o.selected = o.defaultSelected
    else el.value = ''
  }
  if (data) writeForm(form, data)
}

/** Each form's last answer: its button in data-wp-sent, and with `prefill` its fields. */
function restoreLast(prefill: boolean) {
  for (const form of forms()) {
    const last = api.last(form.getAttribute('name')!)
    if (!last) continue
    setData(form, 'wpSent', last.action ?? '')
    if (prefill && !keepsOwnFields(form)) writeForm(form, last.data)
  }
}

/** What each form is sending now, as sent: the same answer again is not sent twice. */
const inFlight = new WeakMap<HTMLFormElement, string>()

// The button that sent it says how that goes, in its own text and colour (`data-wp-send` on it):
// "Sending…" (grey) while on its way, "✓ Sent" (green) a moment once the server has it, then its own
// label again; "Try again" (red) when no try got through, until it is pressed. It keeps its width
// meanwhile.
type Send = 'sending' | 'sent' | 'failed'
/** A button's own label, while it says how a send goes. */
const labelOf = (button: HTMLButtonElement) => {
  const el = document.createElement('div')
  el.innerHTML = labels.get(button)!.html
  return el.textContent?.trim() ?? ''
}
const SEND_TEXT: Record<Send, string> = { sending: 'Sending…', sent: '✓ Sent', failed: 'Try again' }
const labels = new WeakMap<HTMLButtonElement, { html: string; timer?: ReturnType<typeof setTimeout> }>()

function sendState(button: HTMLButtonElement | null, state: Send | null) {
  if (!button) return
  let saved = labels.get(button)
  clearTimeout(saved?.timer)
  if (!state) {
    if (!saved) return
    button.innerHTML = saved.html
    button.style.minWidth = ''
    delete button.dataset.wpSend
    labels.delete(button)
    return
  }
  if (!saved) {
    saved = { html: button.innerHTML }
    labels.set(button, saved)
    button.style.minWidth = `${button.getBoundingClientRect().width}px`
  }
  button.dataset.wpSend = state
  button.textContent = SEND_TEXT[state]
  // confirmed: said for a moment, then the button is itself again
  if (state === 'sent') saved.timer = setTimeout(() => sendState(button, null), 2000)
}

// Optimistic: the answer is the form's at once (api.append puts it in the events, so the form is
// marked pending), with `data-wp-state="sending"` saying it is still on its way, and its button
// saying so (sendState); `sent` once the server has it, with the short `data-wp-just-sent` to
// confirm it. Should it not get through, the answer leaves the form again: `failed`, the button
// the form had before, the draft kept.
async function onSubmit(e: SubmitEvent) {
  const form = e.target as HTMLFormElement
  if (form.hasAttribute('data-wp-action') && ofPage(root, form)) {
    e.preventDefault()
    return void press(form, e.submitter as HTMLButtonElement | null, readForm(form))
  }
  if (!managed(form) || !ofPage(root, form)) return
  e.preventDefault()
  const button = e.submitter as HTMLButtonElement | null
  // its label as it is, not as it says how a send goes
  const label = button ? (labels.get(button) ? labelOf(button) : button.textContent?.trim()) : null
  const action = button ? button.value || label || null : null
  const data = readForm(form)
  const sent = JSON.stringify([action, data])
  if (inFlight.get(form) === sent) return
  inFlight.set(form, sent)
  const before = form.dataset.wpSent
  form.dataset.wpState = 'sending'
  form.dataset.wpSent = action ?? ''
  form.removeAttribute('data-wp-just-sent')
  sendState(button, 'sending')
  showStatus(form)
  try {
    await api.append(form.getAttribute('name')!, data, action)
    if (inFlight.get(form) !== sent) return // a newer answer took its place
    dropDraft(form)
    form.dataset.wpState = 'sent'
    sendState(button, 'sent')
    // for the page to confirm the send: set for a few seconds after it
    form.toggleAttribute('data-wp-just-sent', true)
    clearTimeout(justSent.get(form))
    justSent.set(
      form,
      setTimeout(() => {
        form.removeAttribute('data-wp-just-sent')
        showStatus(form)
      }, 3000),
    )
    showStatus(form)
  } catch (err) {
    if (inFlight.get(form) !== sent) return
    form.dataset.wpState = 'failed'
    sendState(button, 'failed')
    if (before == null) delete form.dataset.wpSent
    else form.dataset.wpSent = before
    showStatus(form)
    console.error(err)
  } finally {
    if (inFlight.get(form) === sent) inFlight.delete(form)
  }
}

// ---- actions -----------------------------------------------------------------------------------

// An action (the action plugin): a button the reader presses to have the agent do something now,
// `data-wp-action="<name>"`, on a button of its own (its data in `data-wp-data`) or on a form around
// inputs (its data what they hold). Not a question: it is no managed form (it has no `name`), so
// nothing about it is ever open, it keeps no draft and gets no last answer back. Each press is an
// event of its own, of the action's name, with where on the page it was pressed (`at`); the button
// says how the send went (sendState), and a line beside it where the press went then (received,
// handled), which goes a few seconds after it was handled.

/** An element's text as the reader reads it, on one line. */
const textOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/**
 * Where on the page `el` is: the title of the item it is in (the nearest element around it with a
 * title of its own, `data-wp-title`: a timeline's step, a grid's card), the heading before it, and
 * the `#…` that goes there (the nearest element around it with an id, else that heading's).
 */
function placeOf(el: Element): ActionPlace {
  const at: ActionPlace = {}
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
    const title = p.querySelector(':scope > [data-wp-title]')
    if (title && !at.item) at.item = textOf(title)
    if (p.id && !p.id.startsWith('wp-') && !at.anchor) at.anchor = `#${p.id}`
  }
  let heading: Element | undefined
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6'))
    if (!h.contains(el) && h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) heading = h
    else break
  if (heading) {
    at.heading = textOf(heading)
    if (heading.id && !at.anchor) at.anchor = `#${heading.id}`
  }
  return at
}

/** What an action sends besides its inputs: its data as written (`data-wp-data`). */
function writtenData(el: Element): Data {
  try {
    return JSON.parse(el.getAttribute('data-wp-data') ?? '{}')
  } catch {
    return {}
  }
}

/**
 * Which action this is, across re-renders: its name and data as written, and for one of several
 * containers of a name, its place among them.
 */
function actionKey(el: Element): string {
  const name = el.getAttribute('data-wp-action') ?? ''
  if (el instanceof HTMLFormElement) {
    const same = [...document.querySelectorAll(`form[data-wp-action="${CSS.escape(name)}"]`)].filter(f => ofPage(root, f))
    return `form\n${name}\n${same.indexOf(el)}`
  }
  return `button\n${name}\n${el.getAttribute('data-wp-data') ?? ''}\n${el.getAttribute('value') ?? ''}`
}

/** Each action's latest press, by actionKey: its event, and when the page saw it handled. */
const presses = new Map<string, { id: string; handledAt?: number }>()
/** The actions being pressed now: a second click while the first is on its way is the same press. */
const pressing = new Set<string>()
/** How long the line beside an action stays once its press was handled, in ms. */
const HANDLED_SHOWN = 4000

async function press(source: HTMLElement, button: HTMLButtonElement | null, inputs: Data = {}) {
  const key = actionKey(source)
  if (pressing.has(key)) return
  pressing.add(key)
  const name = source.getAttribute('data-wp-action')!
  const label = button ? (labels.get(button) ? labelOf(button) : button.textContent?.trim()) : null
  const action = button ? button.value || label || null : null
  sendState(button, 'sending')
  showPresses()
  try {
    const event = await api.append(name, { ...writtenData(source), ...inputs }, action, placeOf(source))
    presses.set(key, { id: event.id })
    sendState(button, 'sent')
  } catch (err) {
    sendState(button, 'failed')
    console.error(err)
  } finally {
    pressing.delete(key)
    showPresses()
  }
}

function onActionClick(e: MouseEvent) {
  const button = (e.target as Element | null)?.closest?.('button[data-wp-action]') as HTMLButtonElement | null
  if (!button || !ofPage(root, button)) return
  e.preventDefault()
  void press(button, button)
}

/** Beside each action pressed lately, where its latest press went; gone a while after it was handled. */
function showPresses() {
  const delivery = api.delivery()
  const now = Date.now()
  for (const el of [...document.querySelectorAll<HTMLElement>('[data-wp-action]')].filter(a => ofPage(root, a))) {
    const key = actionKey(el)
    const last = presses.get(key)
    const d = last ? delivery.get(last.id) : undefined
    if (d?.state === 'handled' && last && !last.handledAt) {
      last.handledAt = now
      setTimeout(showPresses, HANDLED_SHOWN + 50)
    }
    const gone = !!last?.handledAt && now - last.handledAt >= HANDLED_SHOWN
    const after = el instanceof HTMLFormElement ? sendButtons(el).at(-1) : el
    const next = after?.nextElementSibling
    let line = next instanceof HTMLElement && next.classList.contains('wp-action-status') ? next : null
    if (!d || d.state === 'sending' || pressing.has(key) || gone || !after) {
      line?.remove()
      continue
    }
    if (!line) {
      line = Object.assign(document.createElement('span'), { className: 'wp-form-status wp-action-status' })
      line.setAttribute('role', 'status')
      // the browser's, kept through a page update (page/main.ts)
      line.setAttribute('data-wp-drawn', '')
      after.after(line)
    }
    setText(line, d.text)
    setData(line, 'wpDelivery', d.state)
    setData(line, 'kind', d.state === 'late' ? 'warn' : null)
  }
}

// ---- where each form stands --------------------------------------------------------------------

// What a sent answer came to, said beside the form's last send button, where the eye is when it is
// pressed (a line over the form was out of view below a long list of options): `.wp-form-status`,
// where its answer went (api.delivery: waiting for an agent to receive it, no one follows the page,
// not received after 10 min, received by whom), with the delivery's state in `data-wp-delivery`; or
// `data-kind="bad"` "couldn't send it". Never what the button says already (sendState): nothing while
// sending, no "sent". A late answer's line is in the warning colour (`data-kind="warn"`).
const sendButtons = (form: HTMLFormElement) =>
  [...form.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type=submit]')].filter(
    b => (b instanceof HTMLInputElement || (b.type !== 'button' && b.type !== 'reset')) && b.form === form,
  )

function showStatus(form: HTMLFormElement) {
  const last = api.last(form.getAttribute('name')!)
  const delivery = last ? api.delivery().get(last.id) : undefined
  const answered = form.hasAttribute('data-wp-pending') || form.hasAttribute('data-wp-received')
  const text =
    form.dataset.wpState === 'failed'
      ? (["couldn't send it", 'bad'] as const)
      : form.dataset.wpState === 'sending' || !answered || !delivery || delivery.state === 'sending'
        ? null
        : ([delivery.text, delivery.state === 'late' ? 'warn' : null] as const)
  let el = form.querySelector<HTMLElement>('.wp-form-status:not(.wp-action-status)')
  const button = sendButtons(form).at(-1)
  if (!text || !button) return void el?.remove()
  if (!el) {
    el = Object.assign(document.createElement('span'), { className: 'wp-form-status' })
    // the browser's, kept through a page update (page/main.ts)
    el.setAttribute('data-wp-drawn', '')
  }
  setAttr(el, 'role', 'status')
  if (el.previousElementSibling !== button) button.after(el)
  setText(el, text[0])
  setData(el, 'kind', text[1] ?? null)
  setData(el, 'wpDelivery', text[1] === 'bad' ? null : delivery!.state)
}

const ATTR: Record<FormState, string> = {
  open: 'data-wp-open',
  pending: 'data-wp-pending',
  received: 'data-wp-received',
  handled: 'data-wp-handled',
  held: 'data-wp-held',
  settled: 'data-wp-settled',
  parked: 'data-wp-parked',
}

/**
 * A held form says why at its top, under its bar: "⏸ on hold: waits for !2145". The line is the
 * page's, kept through each update (data-wp-drawn); it goes once the form is released.
 */
function showHold(form: HTMLFormElement, reason: string | null) {
  // at the top of its body (a form of the form plugin is a window: plugins/form), else of the form
  const body = form.querySelector<HTMLElement>(':scope > .wp-fold > .wp-form-body') ?? form
  let el = body.querySelector<HTMLElement>(':scope > .wp-form-held')
  if (reason == null) return void el?.remove()
  if (!el) {
    el = Object.assign(document.createElement('p'), { className: 'wp-form-held' })
    el.setAttribute('role', 'note')
    el.setAttribute('data-wp-drawn', '')
    body.prepend(el)
  }
  setText(el, reason ? `⏸ on hold: ${reason}` : '⏸ on hold')
}

/**
 * A form a chat message settled (`workpad append --settles`) says so at its top, under its bar,
 * with a link to the message: "settled by a message in the chat". The line is the page's, kept
 * through each update (data-wp-drawn); it goes once the form is open again.
 */
function showSettled(form: HTMLFormElement, message: string | null) {
  // at the top of its body (a form of the form plugin is a window: plugins/form), else of the form
  const body = form.querySelector<HTMLElement>(':scope > .wp-fold > .wp-form-body') ?? form
  let el = body.querySelector<HTMLElement>(':scope > .wp-form-settled')
  if (!message) return void el?.remove()
  if (!el) {
    el = Object.assign(document.createElement('p'), { className: 'wp-form-settled' })
    el.setAttribute('role', 'note')
    el.setAttribute('data-wp-drawn', '')
    body.prepend(el)
  }
  const href = `#message:${message}`
  if (el.querySelector('a')?.getAttribute('href') === href) return
  el.replaceChildren('✓ settled by ', Object.assign(document.createElement('a'), { href, textContent: 'a message' }), ' in the chat')
}

/** The label of the form's option `field` = `value` (a radio's or a checkbox's), or null. */
function optionLabel(form: HTMLFormElement, field: string, value: string): string | null {
  const input = [...form.querySelectorAll<HTMLInputElement>(`input[name="${CSS.escape(field)}"]`)].find(
    i => (i.type === 'radio' || i.type === 'checkbox') && i.value === value,
  )
  const label = input?.closest('label')?.cloneNode(true) as HTMLElement | undefined
  // its words alone: not the "recommended" tag beside them
  label?.querySelectorAll('.wp-form-recommended').forEach(tag => tag.remove())
  const text = label?.textContent?.replace(/\s+/g, ' ').trim()
  return text || null
}

/**
 * An answer, told apart: the button it was sent with (none for a plain Send), what was chosen
 * (options, short values), and what was written.
 */
export function answerParts(
  data: Data,
  action: string | null,
  form?: HTMLFormElement,
): { action: string | null; chosen: string[]; written: string[] } {
  const chosen: string[] = [],
    written: string[] = []
  // an option's value (`value=a`) said as its label, when the form has that option
  const said = (field: string, v: unknown) => (form ? optionLabel(form, field, String(v)) : null) ?? String(v)
  // a key with a colon is no field's: it says where the answer came from (a chat's message), not what
  for (const [k, v] of Object.entries(data)) {
    if (k.includes(':') || v == null || v === '' || v === false) continue
    if (Array.isArray(v)) {
      if (v.length) chosen.push(v.map(x => said(k, x)).join(', '))
    } else if (v === true) continue
    else if (String(v).length > 60 || String(v).includes('\n')) written.push(String(v))
    else chosen.push(said(k, v))
  }
  return { action: action && !['Send', 'Submit'].includes(action) ? action : null, chosen, written }
}

/** One line quoting an answer: what was chosen, then what was written. */
function outcome(data: Data, action: string | null) {
  const { action: button, chosen, written } = answerParts(data, action)
  return [
    [button, ...chosen].filter(Boolean).join(' · ') || 'sent',
    ...written.map(w => `“${w.length > 240 ? w.slice(0, 240) + '…' : w}”`),
  ].join('\n')
}

let current: FormStatus[] = []
const justSent = new WeakMap<HTMLFormElement, ReturnType<typeof setTimeout>>()

/** Mark every form from the log and the listeners, then tell whoever follows. */
function mark() {
  const listening = api.listeners()
  const found = forms().map(form => {
    const name = form.getAttribute('name')!
    // the agent's message it is asked in, when it is in one (settleNested)
    const asked = form.closest<HTMLElement>('[data-wp-message]')?.dataset.wpMessage ?? null
    return { form, name, asked, ...questionState(name, api.events(), listening, api.marks, form.hasAttribute('data-parked')) }
  })
  // a form in a message under a decided form asks nothing any more (settleNested, as the server says)
  const holds = new Map(found.map(f => [f.form, f.hold]))
  current = settleNested(found, api.events()).map(({ form, name, state, last }) => {
    for (const st of STATES) form.toggleAttribute(ATTR[st], st === state)
    const hold = state === 'held' ? (holds.get(form) ?? null) : null
    // held: the attribute says why
    if (hold) setAttr(form, ATTR.held, hold.reason)
    showHold(form, hold ? hold.reason : null)
    // settled by a chat message: the link to it
    const by = state === 'settled' ? settleOf(name, api.events())?.data?.message : null
    showSettled(form, typeof by === 'string' ? by : null)
    setData(form, 'wpOutcome', state === 'received' || state === 'handled' ? outcome(last!.data, last!.action) : null)
    showStatus(form)
    return { form, name, state, last, hold }
  })
  forms_.notify()
}

/** After the page re-rendered: answers, drafts and marks back on its forms. */
function refresh() {
  restoreLast(false)
  restoreDrafts()
  mark()
}

/** Look after the page's named forms; called once the page has mounted. */
export function trackForms(el: HTMLElement, pageId: string, core: Api) {
  root = el
  page = pageId
  api = core
  // before the draft is saved: what was typed picks its option
  document.addEventListener('input', onOtherInput)
  document.addEventListener('input', saveDraft)
  document.addEventListener('change', saveDraft)
  // as it goes down, not up: a submit from a form inside another (one in an agent's message, in
  // the chat under a form) bubbles no further than that form, so the document never hears it
  document.addEventListener('submit', onSubmit, { capture: true })
  document.addEventListener('click', onActionClick)
  api.delivery.on(showPresses)
  api.onRendered(showPresses)
  api.onRendered(refresh)
  api.listeners.on(mark)
  // an answer waiting turned late, or who received it is known
  api.delivery.on(() => {
    for (const form of forms()) showStatus(form)
  })
  api.events.on(() => {
    restoreLast(false)
    mark()
  })
  restoreLast(true)
  restoreDrafts()
  mark()
  // a form drawn after the page (in an agent's chat message, Api.message): its answer, draft and
  // marks too, once it is in
  let known = new Set(forms())
  new MutationObserver(() => {
    const now = forms()
    const fresh = now.filter(f => !known.has(f))
    known = new Set(now)
    if (!fresh.length) return
    // only the new ones: a form being filled in elsewhere keeps what is in it
    for (const form of fresh) {
      const last = api.last(form.getAttribute('name')!)
      if (!last) continue
      setData(form, 'wpSent', last.action ?? '')
      if (!keepsOwnFields(form)) writeForm(form, last.data)
    }
    restoreDrafts()
    mark()
  }).observe(document.body, { childList: true, subtree: true })
}

/** For the api: every named form and where it stands, as it changes. */
const forms_ = reactive((): FormStatus[] => current)
export const formsApi = { forms: forms_ }
