/**
 * Says what waits for the reader on a page, for the server and the browser alike.
 *
 * What waits for the reader on a page, and how to say what is open on it: one definition for the
 * server (`workpad status`, the hooks, the header and overview) and the page in the browser
 * alike. No Node in it, so the browser runtime uses the same module.
 *
 * What waits for the reader is their to-do, not whether an agent's process runs: a question they
 * haven't answered, and a message from the agent they haven't read.
 *
 * A question is a named form; its answers are the reader's events of its name. It stands:
 *   open      no answer yet, or the agent asks again: a wait or watch asks for it by name after its
 *             answer was handled
 *   pending   answered, but no agent has received the answer yet
 *   received  an agent has the answer, and hasn't handled it yet
 *   handled   an agent is done with its latest answer
 *   held      an agent put it on hold, with a reason ("waits for !2145"): it doesn't wait for the
 *             reader now, and it isn't settled either: released, it is open again (HOLD, RELEASE);
 *             an answer after all ends the hold, as it does a settle
 *   settled   answered elsewhere: an agent settled it (SETTLE), or the reader did (READER_SETTLE);
 *             the reader's REOPEN, or an answer, opens it again
 *
 * An answer (any event of the reader's an agent is handed) is received once a wait or watch printed
 * it or the agent said so (`workpad:received`), so no other agent takes it too; it is handled once
 * the agent is done with it: it said so (`workpad handled`, a `workpad:handled`), or replied after
 * it, with an event whose `replyTo` is the answer or the answer's own `replyTo`, or whose `chat` is
 * the answer's chat (for a form's answer, the form's name).
 * A reply by its chat handles only the answers that same agent (its `by` or `session`) had received
 * before it: one the reader sent while the agent wrote is still handed out (a chat message names no
 * message it answers, so the receipt is the only sign of what its writer saw). One read without a
 * receipt comes once more. A received answer not handled is handed out again by the next wait.
 * Whether an agent listens shows where it helps: the toast after a submit, and `workpad status`
 * (`unheard`: open, and no wait or watch takes it).
 *
 * A message is an agent's event of a type a plugin declares `forReader` (a reply in a comment
 * thread, a chat message). It is unread until the reader's `seen` flag names it (a `workpad:flag`
 * event), which the page appends once the message has been in view; one the agent replaced
 * (`replaces`) no longer counts, nor one without the data its type requires (a chat message with
 * no chat or no text: nothing shows it), nor one in a chat no longer on the page (its form or block
 * taken off): the page keeps those folded after its content, as a record, not as something to read.
 *
 * What waits for the reader is one list per page (`attentionOf`), built of four things: an id
 * (anything that can be pointed at: an event, a form, a block's version), an anchor (where it shows
 * on the page), a flag (the reader's mark on an id, in the log: `seen`, `answered`) and the item
 * asking for one. An open question asks to be answered (its answer, a settle or a hold is that
 * flag); an agent's message asks to be seen; so does a block of the page changed since the reader
 * last saw it, by its version: its anchor and a hash of its markdown (`form:logger@3f9a`, see
 * src/set.ts versionsOf).
 *
 * What waits for an agent is its mirror, one list per page too (`forAgentOf`): the reader's answers
 * handed to an agent and not handled (unreceived, or unhandled), and the chats whose latest message
 * is the reader's, a message told by the same test as the reader's side (`isMessage`).
 */
import type { ActionPlace, AgentAnswer, AgentItem, AttentionItem, Delivery, EventAnchor, FirstAnchors, FormState, Listener, Marks, PageStatus, WpEvent } from './define.ts'
import { hearing, type Roles } from './roles.ts'
import { CHAT_NEW, DOCUMENT, chatSources } from './chat-new.ts'
import { repliedInChat, replyChat } from './chat-hooks.ts'
import { destinationOf } from './destination.ts'

/**
 * Can this be a question's name, the type of its answers? Not with a colon: types with one belong
 * to workpad (`workpad:handled`) or a plugin (`comments:new`, `chat:message`),
 * named after its owner, so a form's answers never mix with their events.
 */
export const isQuestionName = (name: string): boolean => !!name && !name.includes(':')

/** The chat the page itself has at its foot (plugins/chat): on every page, though no markdown names it. */
const PAGE_CHAT = 'page'

/**
 * The chats with messages that nothing on the page shows any more (dangling): a chat the page's
 * markdown drew (its birth says so, chat-new.ts) whose block is gone, a form's chat of a form that is
 * gone. A chat a plugin opened (a task list's) is never dangling. They are an error for the agent to
 * settle (`workpad check`), not something for the reader to read, so what waits for the reader leaves
 * them out, in every place that counts it. `chats` are the page's chats and its forms (`asks`).
 */
export function danglingChats(events: readonly WpEvent[], chats: readonly string[], asks: readonly string[]): Set<string> {
  const sources = chatSources(events)
  const gone = new Set<string>()
  for (const e of events) {
    const chat = e.type === CHAT_MESSAGE ? e.data?.chat : undefined
    if (typeof chat !== 'string' || gone.has(chat)) continue
    if (chat === PAGE_CHAT || chats.includes(chat) || formOfChat(chat, asks) || (sources.get(chat) ?? DOCUMENT) !== DOCUMENT) continue
    gone.add(chat)
  }
  return gone
}

/**
 * The form a chat is about, of the page's forms (`forms`): its own chat has its name, and a chat
 * written in it is named in it, `<form>/<name>`. Null for a chat of no form.
 */
export function formOfChat(chat: string, forms: readonly string[]): string | null {
  if (forms.includes(chat)) return chat
  const slash = chat.lastIndexOf('/')
  return slash > 0 && forms.includes(chat.slice(0, slash)) ? chat.slice(0, slash) : null
}

/**
 * Is this the press of an action (the action plugin), not a form's answer? Only a press carries
 * where it was pressed (`at`). An action asks nothing: its presses are handed out and handled as
 * answers are, but nothing about it is ever open, and its name is never a question of the page.
 */
export const isAction = (e: WpEvent): boolean => fromReader(e) && !!e.at && typeof e.at === 'object'

/**
 * Where an action was pressed, in words: `"Call c-8812" under "Calls today" (#calls-today)`; ''
 * when the page knew nothing of it.
 */
export function placeText(at: ActionPlace | undefined): string {
  if (!at) return ''
  const parts = [at.item && `"${at.item}"`, at.heading && `under "${at.heading}"`, at.anchor && `(${at.anchor})`]
  return parts.filter(Boolean).join(' ')
}

/** A press of an action in one line: its name, its button, its data and where it was pressed. */
export function pressText(e: WpEvent): string {
  const d = (e.data ?? {}) as Record<string, unknown>
  const fields = Object.entries(d).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length))
  const place = placeText(e.at)
  return [
    `action ${e.type}: pressed ${e.action ?? 'it'}`,
    ...fields.map(([k, v]) => `${k}: ${JSON.stringify(v)}`),
    ...(place ? [`at ${place}`] : []),
  ].join(', ')
}

/** The states, in the order a reader should see them: what waits on them first. */
export const STATES: FormState[] = ['open', 'pending', 'received', 'handled', 'held', 'settled', 'parked']

/** Why a question is held, who held it and when (HOLD). */
export interface Hold {
  reason: string
  /** when it was held: the hold's time */
  since: string
  /** who held it, when the command line knew */
  by: string | null
}

/** Does this event of an agent's name `name` among its `forms`? (SETTLE, HOLD, RELEASE) */
const names = (e: WpEvent, type: string, name: string): boolean =>
  e.type === type && !fromReader(e) && Array.isArray(e.data?.forms) && (e.data.forms as unknown[]).includes(name)

/**
 * The hold on question `name` in force, or null: the latest HOLD naming it, unless a RELEASE or a
 * SETTLE came after it. Only the command line's count, as with SETTLE.
 */
export function holdOf(name: string, events: WpEvent[]): Hold | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!
    if (names(e, RELEASE, name) || names(e, SETTLE, name)) return null
    if (names(e, HOLD, name)) return { reason: String(e.data.reason ?? ''), since: e.ts, by: e.by ?? null }
  }
  return null
}

/**
 * The questions of a page with the nested ones settled: a form in a message in the chat under a form
 * (`<form>/<name>`) that is still open once that form is decided (handled) asks nothing any more,
 * when it was asked before the answer that decided it: the decision made it moot. One asked after
 * (a follow-up to the decision) stays open. `asked` is the id of the message it is in, `last` a
 * question's latest answer; the log (`events`) says which came first. Not known which: settled.
 * The server and the page both go by it, so they never disagree.
 */
export function settleNested<T extends { name: string; state: FormState; last?: WpEvent; asked?: string | null }>(
  questions: T[],
  events: WpEvent[] = [],
): T[] {
  const decided = new Map(questions.filter(q => q.state === 'handled').map(q => [q.name, q.last?.id]))
  const at = (id: string | null | undefined) => (id ? events.findIndex(e => e.id === id) : -1)
  return questions.map(q => {
    const outer = q.name.includes('/') ? q.name.slice(0, q.name.indexOf('/')) : null
    if (!outer || q.state !== 'open' || !decided.has(outer)) return q
    const asked = at(q.asked)
    const answer = at(decided.get(outer))
    const after = asked >= 0 && answer >= 0 && asked > answer
    return after ? q : { ...q, state: 'settled' as const }
  })
}

/**
 * Was this event written by the reader (a form submit, a comment), not by an agent? Agents write
 * through the command line, which marks its events `from: 'cli'`: an agent's reply, a claim, a mark.
 */
export const fromReader = (event: WpEvent): boolean => event.from !== 'cli'

/** Does a listener's page filter cover `page`? An empty filter covers every page. */
export const covers = (l: Listener, page: string): boolean =>
  !l.page || page === l.page || page.startsWith(l.page + '/')

/** Is this the reader's event of `type` (READER_SETTLE, REOPEN) about question `name`? */
const readerOn = (e: WpEvent, type: string, name: string): boolean =>
  e.type === type && fromReader(e) && e.data?.form === name

/**
 * The settle of question `name` in force, or null: the latest naming it, the agent's (SETTLE) or
 * the reader's (READER_SETTLE), unless an answer or the reader's REOPEN came after it. Its
 * `data.message`, when there is one, is the chat message that settled it (`workpad append
 * --settles`, the reader's Settle with text in the box).
 */
export function settleOf(name: string, events: WpEvent[]): WpEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!
    if ((e.type === name && fromReader(e)) || readerOn(e, REOPEN, name)) return null
    if (names(e, SETTLE, name) || readerOn(e, READER_SETTLE, name)) return e
  }
  return null
}

/**
 * Where the question `name` stands. `events` are the page's, `listeners` the running waits and
 * watches that cover the page (only one asking for it by name counts: it asks again), `marks`
 * what became of each answer. `last` is its latest answer: the reader's latest event of its name.
 * Open, and settled (SETTLE) since that answer or without one: settled. Open, and written `parked`
 * (`:::form{name=… parked}`): parked, an idea set aside that waits for no one.
 */
export function questionState(
  name: string,
  events: WpEvent[],
  listeners: Listener[],
  marks: Marks,
  parked = false,
): { state: FormState; last: WpEvent | undefined; hold: Hold | null } {
  const last = events.findLast(e => e.type === name && fromReader(e))
  const askedAgain = listeners.some(l => l.type === name)
  // settled by an agent (`workpad settle`) since its last answer: an answer after it opens it again
  const shut = !!settleOf(name, events)
  const state: FormState = !last
    ? 'open'
    : marks.handled(last.id)
      ? askedAgain
        ? 'open'
        : 'handled'
      : marks.received(last.id)
        ? 'received'
        : 'pending'
  // held by an agent since its last answer, and not released: an answer after it ends it, as it
  // does a settle
  const hold = holdOf(name, last ? events.slice(events.lastIndexOf(last) + 1) : events)
  // only a question that waits for the reader settles or is held: an answer in stays the agent's to see to
  return { state: state !== 'open' ? state : hold ? 'held' : shut ? 'settled' : parked ? 'parked' : 'open', last, hold }
}

/** Does anyone listen for the answer to question `name`? Not: it is unheard. */
export const heard = (name: string, listeners: Listener[]): boolean =>
  listeners.some(l => l.type === null || l.type === name)

/**
 * After how long an answer no agent received is late, in ms: the page flags it ("not received after
 * 10 min") and counts it, as something went wrong on the agent's side (a session gone, a channel
 * down, a server under load).
 */
export const NOT_RECEIVED_AFTER = 10 * 60_000

/**
 * Do the reader's answers on a page reach its agent, by who listens there (`listeners`, those
 * covering it) and who follows it (`followers`, the agents that hear it)? A page with followers:
 * one of them listens there, for every type (or for `type`), as its channel or a listen does; a
 * coordinator's hold on the page or another agent's listen takes them, but they don't reach the
 * page's agent. A page without: anyone listening for the type (heard), a coordinator's listen on
 * the unfollowed pages too; with no type asked, anyone listening.
 */
export function reaches(listeners: Listener[], followers: readonly string[], type: string | null = null): boolean {
  if (!followers.length) return type === null ? listeners.length > 0 : heard(type, listeners)
  return listeners.some(
    l => !!l.agent && followers.includes(l.agent) && !l.unfollowed && (l.type === null || l.type === type),
  )
}

/**
 * The page's followers that don't listen there, said for the reader: `Helper isn't listening`,
 * `Helper and a1b2c3 aren't listening`; '' when it has none.
 */
export const notListening = (followers: readonly string[], names: ReadonlyMap<string, string> = new Map()): string => {
  if (!followers.length) return ''
  const who = followers.map(f => agentLabel(f, names as Map<string, string>))
  const list = who.length === 1 ? who[0] : `${who.slice(0, -1).join(', ')} and ${who.at(-1)}`
  return `${list} ${who.length === 1 ? "isn't" : "aren't"} listening`
}

/**
 * Where one of the reader's events for an agent went (Delivery), at time `now` (ms): from its marks
 * (received, handled; `receivedBy`), whether it is still on its way (`sending`), and whether it
 * reaches the page's agent (reaches: `listeners` covering the page, its `followers` with their
 * `names`). Not received and reaching no one, it is unreceived: said so, with the follower that
 * isn't listening, else that no one follows the page.
 */
export function deliveryOf(
  e: WpEvent,
  listeners: Listener[],
  now: number,
  { followers = [], names = new Map(), after = NOT_RECEIVED_AFTER }: DeliveryOptions = {},
): Delivery {
  if (e.sending) return { state: 'sending', text: 'sending…' }
  if (e.handled) return { state: 'handled', text: 'handled' }
  if (e.received)
    return e.receivedBy
      ? { state: 'received', text: `received by ${e.receivedBy}`, by: e.receivedBy }
      : { state: 'received', text: 'received' }
  const nobody = !reaches(listeners, followers, e.type)
  const why = notListening(followers, names) || 'no one follows this page'
  if (now - Date.parse(e.ts) >= after)
    return {
      state: 'late',
      text: `not received after ${Math.round(after / 60_000)} min${nobody ? `, and ${why}` : ''}`,
      nobody,
    }
  return nobody
    ? { state: 'unfollowed', text: `not received: ${why} — it waits until an agent listens` }
    : { state: 'waiting', text: 'waiting for an agent to receive it' }
}

/** What deliveryOf takes besides the event, who listens and the time. */
export interface DeliveryOptions {
  /** the agents that follow the page (Follower.agent) */
  followers?: readonly string[]
  /** the agents' names, by id, to say a follower by */
  names?: ReadonlyMap<string, string>
  /** after how long an answer not received is late, in ms (NOT_RECEIVED_AFTER) */
  after?: number
}

/**
 * The type of the event that sets a flag of the reader's on ids: `{ ids, flag }`. The page appends
 * `seen` once the agent's messages, or blocks changed since the reader's last visit, were in view.
 * Only the reader's count. It replaced `workpad:read { ids }`.
 */
export const FLAG = 'workpad:flag'

/** The flags a reader sets: `seen` (read), `answered`. */
export type Flag = 'seen' | 'answered'

/** The ids the reader set `flag` on, of `events` (a page's). */
export function flagged(events: WpEvent[], flag: Flag): Set<string> {
  const ids = new Set<string>()
  for (const e of events)
    if (e.type === FLAG && fromReader(e) && e.data?.flag === flag)
      for (const id of (e.data?.ids as unknown[] | undefined) ?? []) ids.add(String(id))
  return ids
}

/** Is this id a block's version (`<anchor>@<hash>`), not an event's or a form's? */
export const isVersion = (id: string): boolean => id.includes('@')

/** Where a block's version shows: its anchor, before the `@`. */
export const versionAnchor = (id: string): string => id.slice(0, id.lastIndexOf('@'))

/** Below this share of a page's blocks seen before, the page counts as new to the reader: nothing on it is marked. */
export const RECOGNISED_MIN = 0.25

/**
 * The versions of a page's blocks (`versions`) the reader hasn't seen, of those `seen`: none before
 * their first visit (nothing they saw has changed), and none when so few are known that the page
 * is another one to them (rewritten): marking every block says nothing.
 */
export function unseenVersions(versions: readonly string[], seen: ReadonlySet<string>): string[] {
  if (![...seen].some(isVersion)) return []
  const known = versions.filter(v => seen.has(v)).length
  if (known < versions.length * RECOGNISED_MIN) return []
  return [...new Set(versions.filter(v => !seen.has(v)))]
}

/**
 * The type of the event `workpad scroll` appends: show the reader a place on a page, `{ to }`. A
 * page applies the latest one that came after it loaded, as it comes or once its live channel is
 * back.
 */
export const SCROLL = 'workpad:scroll'

/**
 * The fields of an event's `data` its type requires (EventSpec.requires) that it lacks: each must
 * be a non-empty string.
 */
export const missingData = (data: Record<string, unknown> | null | undefined, requires: readonly string[]): string[] =>
  requires.filter(field => {
    const value = data?.[field]
    return typeof value !== 'string' || !value.trim()
  })

/**
 * Why an event of `type` with this `data` can't go in the log, given the types that require data
 * fields: what it lacks, and the shape it needs; null when nothing is missing.
 */
export function refusal(
  type: string,
  data: Record<string, unknown> | null | undefined,
  requires: ReadonlyMap<string, readonly string[]>,
): string | null {
  const fields = requires.get(type) ?? []
  const missing = missingData(data, fields)
  if (!missing.length) return null
  const list = (names: readonly string[]) => names.join(names.length > 2 ? ', ' : ' and ').replace(/, (?=[^,]*$)/, ' and ')
  const shape = JSON.stringify(Object.fromEntries(fields.map(f => [f, '…'])))
  return `a ${type} needs ${list(fields)} in its data, each a non-empty string; ${list(missing)} ${missing.length > 1 ? 'are' : 'is'} missing or empty. Its data: ${shape}`
}

/**
 * The agent's messages on a page the reader hasn't read: events from the agent of a type in
 * `messages` (the types for the reader, each with the `data` fields it requires), not flagged
 * `seen` by the reader, not replaced by a later one (`replaces`), not quiet (isQuiet), with the data their
 * type requires (one without it shows nowhere on the page, so it waits for nobody). Where on the
 * page a message is drawn is not asked: one whose place on the page is gone is still unread, and the
 * plugin it is of shows it elsewhere.
 */
export function unreadMessages(events: WpEvent[], messages: ReadonlyMap<string, readonly string[]>): WpEvent[] {
  const read = flagged(events, 'seen')
  const replaced = new Set<string>()
  for (const e of events) if (e.data?.replaces) replaced.add(String(e.data.replaces))
  return events.filter(
    e => !fromReader(e) && isMessage(e, messages) && !isQuiet(e) && !read.has(e.id) && !replaced.has(e.id),
  )
}

/**
 * Is this event a message, whoever wrote it: of a type declared `forReader` (`messages`, each with
 * the `data` fields it requires), with that data (one without shows nowhere on the page). What
 * waits for the reader (an agent's message unread) and for the agent (a chat whose latest message
 * is the reader's) both go by it.
 */
export function isMessage(e: WpEvent, messages: ReadonlyMap<string, readonly string[]>): boolean {
  const requires = messages.get(e.type)
  return !!requires && !missingData(e.data, requires).length
}

/**
 * Has the reader passed over the form `name` in an agent's chat message `messageId`? They did once
 * they sent a message in that chat (`<chat>/<form>`) after it: their words answer it, so it no
 * longer counts as waiting for them. It stays open for the agent until it settles it.
 */
export function passedOver(name: string, messageId: string, events: WpEvent[]): boolean {
  const slash = name.lastIndexOf('/')
  const at = events.findIndex(e => e.id === messageId)
  if (slash <= 0 || at < 0) return false
  const chat = name.slice(0, slash)
  return events.slice(at + 1).some(e => e.type === CHAT_MESSAGE && fromReader(e) && e.data?.chat === chat)
}

/** The open questions that still wait for the reader: not those they passed over (`passed`). */
export const waitingOpen = (p: Pick<PageStatus, 'open' | 'passed'>): string[] => p.open.filter(name => !p.passed.includes(name))

/** How many things on a page wait for the reader: its open questions and unread messages. */
export const awaiting = (p: Pick<PageStatus, 'open' | 'passed' | 'unread'>): number => waitingOpen(p).length + p.unread.length

/**
 * Where the first of what waits for the reader is on a page, as the anchor a link goes to
 * (`form:<name>`, `message:<id>`, `comment:<thread id>`): `question` for the overview's questions
 * pill (the first open question), `unreceived` for the pill of answers no agent received (the first
 * one's own anchor), `unread` for the unread pill: the first unread message's own anchor in the attention list (its type's, EventSpec.anchor).
 * The open questions are in the page's order (its forms, then those asked in its chats' messages);
 * the messages are in the log's order, for the server doesn't know where the page draws them. `any`
 * is `question`, else `unread`, else `unreceived`: where the page as a whole sends the reader.
 */
export function firstAnchors(
  p: Pick<PageStatus, 'open' | 'passed' | 'unread' | 'forAgent' | 'attention'>,
): FirstAnchors {
  const open = waitingOpen(p)[0]
  const question = open ? `form:${open}` : null
  const unreceived = answersFor(p, 'unreceived')[0]?.anchor ?? null
  const first = p.unread[0]
  const item = first ? p.attention.find(i => i.id === first.id) : undefined
  const unread = first ? (item?.anchor ?? `message:${first.id}`) : null
  const any = question ?? unread ?? unreceived
  const unreadView = item?.view
  return {
    question,
    unreceived,
    unread,
    any,
    ...(unreadView ? { views: { unread: unreadView, ...(any === unread ? { any: unreadView } : {}) } } : {}),
  }
}

/**
 * The type of the event that says the agent handled another (`workpad handled`): `{ event: <its id> }`.
 * Named for picking an answer up; older logs wrote it when a wait printed one, so those stay handled.
 */
export const HANDLED = 'workpad:handled'

/**
 * The type of the event that settles questions (`workpad settle`): `{ forms: [<name>…] }`, and
 * `message`, the id of the chat message that settled them (`workpad append --settles`). An
 * agent settles those a conclusion reached elsewhere (in a chat, the design moving on) answered:
 * open, they'd stay "unanswered" for good. Only the command line's count, as with RECEIVED.
 */
export const SETTLE = 'workpad:settle'

/**
 * The type of the event the reader appends to settle a question themselves (the Settle button in
 * its chat): `{ form, message? }`, `message` the id of their chat message that settled it. Handed
 * to the agent like an answer (the form plugin declares it), so it reworks the page; a reply in
 * the form's chat handles it.
 */
export const READER_SETTLE = 'form:settle'

/**
 * The type of the event the reader appends to open a settled question again (the Reopen button):
 * `{ form }`. It ends any settle before it, the agent's or theirs, as an answer does.
 */
export const REOPEN = 'form:reopen'

/**
 * The type of the event that holds questions (`workpad hold`): `{ forms: [<name>…], reason }`. A
 * held question waits on something other than the reader (another merge request, a decision
 * elsewhere): it doesn't count as waiting for them, and it isn't settled: once released (RELEASE)
 * it is open again. The page shows it held, with the reason. Only the command line's count.
 */
export const HOLD = 'workpad:hold'

/** The type of the event that releases held questions (`workpad release`): `{ forms: [<name>…] }`. */
export const RELEASE = 'workpad:release'

/** The type of the event a wait or watch appends when it prints an answer: `{ event: <its id> }`. */
export const RECEIVED = 'workpad:received'

/**
 * The type of the event that subscribes an identity to a page (its `by`): `workpad new` for the
 * page it makes, and `show` and `check` for the page they name (data `{ own: true }`: the pages a
 * role's `own` hears, roles.ts); `workpad listen --page` for the pages it listens on (and `listen
 * --channel` without a page for every page, on the page `''`; a subscription covers the pages below
 * it), when it is someone (`--agent`, `WORKPAD_AGENT`, a plugin's session). A subscription outlasts
 * the command: what is left on the page is the subscriber's to see to (the turn-end check), and a
 * channel follows it. The colon keeps it apart from form names, which are event types too.
 */
export const SUBSCRIBE = 'workpad:subscribe'

/**
 * The type of the event that takes an agent's subscriptions off (`workpad agent unsubscribe`):
 * `{ agent, page? }`, on no page; without a page, all of them. Its `by` is whoever ran it.
 */
export const UNSUBSCRIBE = 'workpad:unsubscribe'

/** The subscriptions in force, in the order they were made: each not taken off by a later UNSUBSCRIBE. */
export function subscriptions(events: WpEvent[]): WpEvent[] {
  let live: WpEvent[] = []
  for (const e of events) {
    if (e.type === SUBSCRIBE && e.by) live.push(e)
    else if (e.type === UNSUBSCRIBE && typeof e.data?.agent === 'string') {
      const { agent, page } = e.data as { agent: string; page?: string }
      live = live.filter(s => s.by !== agent || (page !== undefined && s.page !== page))
    }
  }
  return live
}

/**
 * The type of the event that names an agent (its `by`): `{ name }`, on no page, so a page deleted
 * keeps it. `workpad agent name` keeps one per agent: setting one drops the one before.
 */
export const NAME = 'workpad:name'

/** Each agent's name, by its id: the latest each gave itself. */
export function namesOf(events: WpEvent[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const e of events)
    if (e.type === NAME && e.from === 'cli' && e.by && typeof e.data?.name === 'string') names.set(e.by, e.data.name)
  return names
}

/**
 * Who received each answer first, by its id: the `by` of the first RECEIVED naming it (null when
 * the command line knew no one). Only the command line's marks count.
 */
export function receivers(events: WpEvent[]): Map<string, string | null> {
  const by = new Map<string, string | null>()
  for (const e of events)
    if (e.type === RECEIVED && !fromReader(e)) {
      const id = String(e.data?.event)
      if (!by.has(id)) by.set(id, e.by ?? null)
    }
  return by
}

/** An agent as a page names it: the name it gave itself (`names`), else its id, a long one (a session's) cut short. */
export const agentLabel = (id: string, names: Map<string, string> = new Map()): string =>
  names.get(id) ?? (id.length > 16 ? id.slice(0, 8) : id)

/** The ids of the answers a wait or watch printed. Only the command line's marks count. */
export function receivedIds(events: WpEvent[]): Set<string> {
  return new Set(events.filter(e => e.type === RECEIVED && !fromReader(e)).map(e => String(e.data?.event)))
}

/**
 * Does `agent` take the pages no one follows through its channel (`workpad listen --unfollowed
 * --channel`)? Said by a subscription on every page (`''`) with data `{ channel: true, unfollowed:
 * true }`; it makes no page the agent's (no subscriber of any), and `workpad agent unsubscribe`
 * takes it off with the rest.
 */
export const takesUnfollowed = (events: WpEvent[], agent: string): boolean =>
  subscriptions(events).some(e => e.by === agent && !!e.data?.unfollowed)

/**
 * The ids of the reader's events the agent handled: acknowledged (`workpad:handled`), or replied
 * to after them (see the top of this file). The log is gone through once: each of the reader's
 * events is filed under what a reply would name (its id, its thread, its chat, its form), and an
 * agent's event takes out all filed under what it names; by its chat, only those its writer
 * received before it.
 */
export function handledIds(events: WpEvent[]): Set<string> {
  const done = new Set<string>()
  const filed = new Map<string, string[]>()
  // who received each of the reader's events: the `by` and `session` of its receipts
  const receivers = new Map<string, Set<string | null>>()
  const file = (key: string, id: string) => filed.set(key, [...(filed.get(key) ?? []), id])
  const take = (key: string, seen: (id: string) => boolean = () => true) => {
    const left = (filed.get(key) ?? []).filter(id => !(seen(id) && done.add(id)))
    if (left.length) filed.set(key, left)
    else filed.delete(key)
  }
  for (const e of events) {
    const d = (e.data ?? {}) as Record<string, unknown>
    if (e.type === RECEIVED && !fromReader(e)) {
      const id = String(d.event)
      const who = receivers.get(id) ?? new Set()
      who.add(e.by ?? null)
      if (e.session) who.add(e.session)
      receivers.set(id, who)
      continue
    }
    if (e.type === HANDLED) {
      if (!fromReader(e)) done.add(String(d.event))
      continue
    }
    if (e.type.startsWith('workpad:')) continue
    // a chat's birth is the server's note, not an agent's reply: it handles nothing. One born about
    // an event of the reader's (`about`: a comment, whose thread is the chat) files that event under
    // the chat, so a reply in the chat handles it
    if (e.type === CHAT_NEW) {
      if (typeof d.about === 'string' && typeof d.chat === 'string') file(`chat:${d.chat}`, d.about)
      continue
    }
    if (fromReader(e)) {
      file(`id:${e.id}`, e.id)
      if (d.replyTo) file(`id:${d.replyTo}`, e.id)
      if (typeof d.chat === 'string') file(`chat:${d.chat}`, e.id)
      // the reader's settle or reopen of a form: the form's chat
      else if (typeof d.form === 'string' && (e.type === READER_SETTLE || e.type === REOPEN)) file(`chat:${d.form}`, e.id)
      // a form's answer: its chat is the form's name; a form in a message (`<chat>/<name>`, the chat
      // one of a form's own, `<form>/<name>`, too) has no chat of its own, the chat it is in is its chat
      else file(`chat:${e.type.includes('/') ? e.type.slice(0, e.type.lastIndexOf('/')) : e.type}`, e.id)
      continue
    }
    // a quiet message (a tool call, a status line) answers nothing
    if (isQuiet(e)) continue
    if (d.replyTo) take(`id:${d.replyTo}`)
    if (typeof d.chat === 'string') {
      const me = [e.by ?? null, ...(e.session ? [e.session] : [])]
      take(`chat:${d.chat}`, id => me.some(m => receivers.get(id)?.has(m)))
    }
  }
  return done
}

/** A page as the snapshot needs it; its questions (`asks`) are its named forms. */
export interface StatusPage {
  id: string
  file: string
  title: string
  /** its title's badges as HTML, as the page draws them (PageStatus.badges); none without */
  badges?: string
  /** its labels, from its frontmatter (PageStatus.labels); none without */
  labels?: string[]
  asks: string[]
  /** the chats of the page, by name (its markdown's and those a plugin opened); when given, the chats with messages not among them are dangling */
  chats?: readonly string[]
  /** its forms written `parked`: set aside, they wait for no one while unanswered */
  parked?: string[]
  /** the forms in its chats' agent messages, by name (`<chat>/<form>`), each with its message's id */
  askedIn?: ReadonlyMap<string, string>
  /** its top-level blocks' versions (src/set.ts versionsOf): what of it can be seen, and changed since */
  versions?: string[]
  /** when its file was last written (ms): since when a question or a changed block waits */
  mtime?: number
}

/** What a project's status is made of: no disk in it, the server reads and hands it over. */
export interface StatusInput {
  pages: StatusPage[]
  /** the whole log */
  events: WpEvent[]
  /** the running waits and watches covering a page */
  listeners: (page: string) => Listener[]
  /** the event types handed to an agent (a form's answers; plugins' events declared handOut) */
  forAgent: (type: string) => boolean
  /** the event types that are messages for the reader (declared forReader), each with the `data` fields it requires */
  forReader: ReadonlyMap<string, readonly string[]>
  /** the config's roles: what an agent given one hears (roles.ts) */
  roles?: Roles
  /** where a message of each type shows (EventSpec.anchor); without one, `message:<id>` */
  anchors?: ReadonlyMap<string, EventAnchor>
}

/** Where a message for the reader shows on the page (EventSpec.anchor): its type's say, else `message:<id>`. */
export function messageAnchor(e: WpEvent, anchors?: ReadonlyMap<string, EventAnchor>): string {
  const of = anchors?.get(e.type)
  if (of)
    try {
      const at = of(e.data ?? {}, { id: e.id })
      if (typeof at === 'string' && at) return at
    } catch {
      /* the default below */
    }
  return `message:${e.id}`
}

/**
 * What waits for the reader on a page, as one list (PageStatus.attention): its open questions
 * (`open`) asking to be answered, the agent's messages unread (`unread`) and its blocks changed since
 * the reader saw them (unseenVersions) asking to be seen. `events` are the page's; `mtime` when its
 * file was last written, for what has no time of its own: a question since it was opened again (an
 * answer, the reader's reopen, a release), else since then.
 */
export function attentionOf(
  page: { open: string[]; unread: WpEvent[]; versions?: readonly string[]; mtime?: number },
  events: WpEvent[],
  anchors?: StatusInput['anchors'],
): AttentionItem[] {
  const written = new Date(page.mtime ?? 0).toISOString()
  const openedAt = (name: string) =>
    events.findLast(
      e =>
        (fromReader(e) && (e.type === name || (e.type === REOPEN && e.data?.form === name))) ||
        names(e, RELEASE, name),
    )?.ts ?? written
  return [
    ...page.open.map(name => ({ id: `form:${name}`, kind: 'answer' as const, anchor: `form:${name}`, since: openedAt(name) })),
    ...page.unread.map(e => {
      const anchor = messageAnchor(e, anchors)
      const { view } = destinationOf(anchor, replyChat(e))
      return { id: e.id, kind: 'read' as const, anchor, since: e.ts, ...(Object.keys(view).length ? { view } : {}) }
    }),
    ...unseenVersions(page.versions ?? [], flagged(events, 'seen')).map(id => ({
      id,
      kind: 'read' as const,
      anchor: versionAnchor(id),
      since: written,
    })),
  ]
}

/** Where one of the reader's events for an agent shows: its type's anchor, else its form's, else `message:<id>`. */
function answerAnchor(e: WpEvent, anchors?: StatusInput['anchors']): string {
  if (anchors?.has(e.type)) return messageAnchor(e, anchors)
  if (isAction(e) && e.at?.anchor) return e.at.anchor
  if ((e.type === READER_SETTLE || e.type === REOPEN) && typeof e.data?.form === 'string') return `form:${e.data.form}`
  return isQuestionName(e.type) ? `form:${e.type}` : `message:${e.id}`
}

/**
 * What waits for an agent on a page, as one list (PageStatus.forAgent), the mirror of `attentionOf`:
 * the reader's events of a type handed to an agent (`forAgent`) that no agent handled (`handled`),
 * each `unreceived` or, once an agent has it (`received`), `unhandled`; then the chats whose latest
 * message (isMessage, the reader's side's test) is the reader's, each by that message. `events`
 * are the page's.
 */
export function forAgentOf(
  events: WpEvent[],
  {
    forAgent,
    forReader,
    received,
    handled,
    anchors,
  }: Pick<StatusInput, 'forAgent' | 'forReader' | 'anchors'> & { received: ReadonlySet<string>; handled: ReadonlySet<string> },
): AgentItem[] {
  const answers: AgentItem[] = events
    .filter(e => fromReader(e) && forAgent(e.type) && !isQuiet(e) && !handled.has(e.id))
    .map(e => ({
      id: e.id,
      kind: 'answer' as const,
      state: received.has(e.id) ? ('unhandled' as const) : ('unreceived' as const),
      type: e.type,
      anchor: answerAnchor(e, anchors),
      since: e.ts,
    }))
  // a chat is what messages share a `chat` name; a form's answer is no message, though a field of
  // the form named `chat` puts a `chat` in its data
  const lastIn = new Map<string, WpEvent>()
  // a quiet message (isQuiet) is no reply: the reader's before it still waits
  for (const e of events)
    if (typeof e.data?.chat === 'string' && isMessage(e, forReader) && !isQuiet(e)) lastIn.set(e.data.chat, e)
  const replies: AgentItem[] = [...lastIn]
    .filter(([, e]) => fromReader(e))
    .map(([chat, e]) => ({ id: e.id, kind: 'reply' as const, anchor: `chat:${chat}`, since: e.ts }))
  return [...answers, ...replies]
}

/** A page's answers waiting for an agent (PageStatus.forAgent), all, or those in `state`. */
export const answersFor = (p: Pick<PageStatus, 'forAgent'>, state?: AgentAnswer['state']): AgentAnswer[] =>
  p.forAgent.filter((i): i is AgentAnswer => i.kind === 'answer' && (!state || i.state === state))

/** The chats on a page waiting for an agent's reply (PageStatus.forAgent), by name. */
export const chatsToReply = (p: Pick<PageStatus, 'forAgent'>): string[] =>
  p.forAgent.filter(i => i.kind === 'reply').map(i => i.anchor.slice('chat:'.length))

/** A project's status at one moment: what `workpad status`, the page lists and the log's marks take. */
export interface ProjectStatus {
  /** per page, in the order given */
  pages: PageStatus[]
  /** the answers a wait or watch printed, by id */
  received: Set<string>
  /** the answers the agent handled, by id */
  handled: Set<string>
  /** when the reader last sent something on a page (what the agent appended doesn't count) */
  lastAnswered: (page: string) => string | null
}

/**
 * A project's status from its pages, its log and who listens: per page its questions and where each
 * stands, what is open and unheard, the agent's messages unread, the reader's events not received,
 * and who listens; which events were received; when each page was last answered. The log is
 * gone through once.
 */
export function projectStatus({ pages, events, listeners, forAgent, forReader, roles, anchors }: StatusInput): ProjectStatus {
  const received = receivedIds(events)
  const handled = handledIds(events)
  const marks: Marks = { received: id => received.has(id), handled: id => handled.has(id) }
  const byPage = new Map<string, WpEvent[]>()
  const hears = hearing(events, roles)
  const last = new Map<string, string>()
  for (const e of events) {
    let list = byPage.get(e.page)
    if (!list) byPage.set(e.page, (list = []))
    list.push(e)
    if (fromReader(e)) last.set(e.page, e.ts)
  }
  return {
    received,
    handled,
    lastAnswered: page => last.get(page) ?? null,
    pages: pages.map(p => {
      const own = byPage.get(p.id) ?? []
      const listening = listeners(p.id)
      // where each question stands, as the page shows it
      const parked = new Set(p.parked)
      const states = p.asks.map(name => ({ name, ...questionState(name, own, listening, marks, parked.has(name)) }))
      const questions = settleNested(
        states.map(({ name, state, last }) => ({ name, state, last, asked: p.askedIn?.get(name) ?? null })),
        own,
      ).map(({ name, state }) => ({ name, state }))
      const open = questions.filter(q => q.state === 'open').map(q => q.name)
      const held = states.flatMap(q => (q.state === 'held' && q.hold ? [{ name: q.name, ...q.hold }] : []))
      // a page that knows its chats: those of them gone from it aren't waiting for the reader
      const dangling = p.chats ? danglingChats(own, p.chats, p.asks) : new Set<string>()
      const unread = unreadMessages(own, forReader).filter(e => !dangling.has(String(e.data?.chat)))
      // open, but passed over by the reader's later message in its chat: not the reader's attention,
      // so not an agent's reminder either (it can still be settled, `open` lists it)
      const passed = open.filter(name => {
        const message = p.askedIn?.get(name)
        return !!message && passedOver(name, message, own)
      })
      return {
        page: p.id,
        title: p.title,
        badges: p.badges ?? '',
        labels: p.labels ?? [],
        file: p.file,
        subscribers: hears.of(p.id),
        asks: p.asks,
        dangling: [...dangling],
        questions,
        open,
        passed,
        held,
        unheard: open.filter(name => !passed.includes(name) && !heard(name, listening)),
        unread,
        forAgent: forAgentOf(own, { forAgent, forReader, received, handled, anchors }),
        // what an agent last did on the page besides editing it (a message, a question in a chat):
        // the reader's own events and the log's bookkeeping (received, handled, read…, a chat's
        // birth, which a render writes) aren't news
        updated: own.findLast(e => !fromReader(e) && !e.type.startsWith('workpad:') && e.type !== CHAT_NEW)?.ts ?? null,
        listeners: listening,
        attention: attentionOf({ open: open.filter(name => !passed.includes(name)), unread, versions: p.versions, mtime: p.mtime }, own, anchors),
      }
    }),
  }
}

/**
 * What is open on a page, one short line each; the command that picks it up comes last, once.
 * `file` is how to name the page's file to the reader (relative to where they are). Without
 * `waiting`, the questions an agent is already waiting on are left out.
 */
export function statusLines(p: PageStatus, file: string, { waiting = true } = {}): string[] {
  const lines: string[] = []
  const unreceived = answersFor(p, 'unreceived')
  if (unreceived.length)
    lines.push(
      `${unreceived.length} answer${unreceived.length > 1 ? 's' : ''} no agent received (${[...new Set(unreceived.map(e => e.type))].join(', ')})`,
    )
  if (p.unheard.length) lines.push(`nobody listens for ${p.unheard.join(', ')}`)
  if (lines.length) lines.push(`→ workpad listen --wait --page ${file}`)
  // handed out, not yet acted on: the agent replies, or acks them; a wait hands them out again. The
  // reader's messages only by a reply: a chat's are its waiting chats below, a comment's said here
  const { answers, comments } = toHandle(p)
  if (answers.length)
    lines.push(
      `${answers.length} answer${answers.length > 1 ? 's' : ''} handed out and not handled → reply in its chat, or workpad handled ${answers.map(e => e.id).join(' ')}`,
    )
  if (comments.length)
    lines.push(`waiting for a reply in its thread: the comment${comments.length > 1 ? 's' : ''} ${comments.map(e => e.id).join(', ')}`)
  const chats = chatsToReply(p)
  if (chats.length) lines.push(`waiting for a reply: the chat${chats.length > 1 ? 's' : ''} ${chats.join(', ')}`)
  const listened = waitingOpen(p).filter(t => !p.unheard.includes(t))
  if (waiting && listened.length) lines.push(`waiting for the reader: ${listened.join(', ')}`)
  return lines
}

/**
 * Who is subscribed to a page, said to `me`: `you` among them, the others by the name they gave
 * themselves (`names`), else their id, a long one (a session's) cut short.
 */
export const whose = (p: PageStatus, me: string | null, names: Map<string, string> = new Map()): string =>
  p.subscribers.length
    ? p.subscribers.map(s => (s === me ? 'you' : agentLabel(s, names))).join(', ')
    : 'no one subscribed'

/** The type of a chat message: `{ chat, text }` (the chat plugin's; the core shows the agent's as small pages). */
export const CHAT_MESSAGE = 'chat:message'

/**
 * Is this a quiet chat message (`quiet: true` in its data, `workpad append --quiet`): status, not
 * prose, such as an agent's tool call or a progress line. It shows in its chat, but is no news to
 * the reader (never unread, never marked new) and no prompt or reply for an agent (handed to none,
 * handles nothing, leaves its chat waiting for a reply), as the quiet plugin's content is.
 */
export const isQuiet = (e: WpEvent): boolean => e.type === CHAT_MESSAGE && e.data?.quiet === true

/**
 * How to reply to the reader's message, or null when it is no message (a form's answer, an agent's
 * event, a thread closed). A chat message gets its answer in its chat, and a plugin's event that says
 * where (EventSpec.replyIn: a comment, its thread's chat) gets it there, so `workpad handled` doesn't
 * take one, and the reminders name the reply instead.
 */
export function replyTo(e: WpEvent): string | null {
  if (!fromReader(e)) return null
  const chat = replyChat(e)
  if (!chat) return null
  const append = `workpad append --page ${e.page} --type ${CHAT_MESSAGE} --data '${JSON.stringify({ chat })}' --text-file -`
  if (e.type === CHAT_MESSAGE) return `a chat message wants a reply in its chat: ${append}`
  // the core calls such an event a comment: the reader's remark, with a thread (its chat) of its own
  return `a comment wants a reply in its thread: ${append}`
}

/**
 * A page's answers handed out and not handled, split by how they are handled: the answers (a reply,
 * or `workpad handled`) and the reader's comments, a plugin's events that want a reply in a chat
 * (EventSpec.replyIn: a reply in the thread). The reader's chat messages are in neither: their chats
 * wait for a reply (chatsToReply).
 */
export const toHandle = (p: Pick<PageStatus, 'forAgent'>): { answers: AgentAnswer[]; comments: AgentAnswer[] } => {
  const unhandled = answersFor(p, 'unhandled')
  return {
    answers: unhandled.filter(e => !repliedInChat(e.type)),
    comments: unhandled.filter(e => repliedInChat(e.type) && e.type !== CHAT_MESSAGE),
  }
}

/** Is this a chat message of the agent's, which shows as a small page (forms and all)? */
export const isAgentMessage = (e: WpEvent): boolean =>
  e.type === CHAT_MESSAGE && !fromReader(e) && typeof e.data?.chat === 'string'

/**
 * The agent's messages in one chat of a page as they show, in order: those a later one replaced
 * (`replaces`) left out.
 */
export function agentMessagesIn(events: WpEvent[], page: string, chat: string): WpEvent[] {
  const own = events.filter(e => e.page === page && isAgentMessage(e) && e.data.chat === chat)
  const replaced = new Set(
    own
      .map(e => e.data.replaces)
      .filter(Boolean)
      .map(String),
  )
  return own.filter(e => !replaced.has(e.id))
}
