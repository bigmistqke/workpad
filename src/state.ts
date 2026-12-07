// Workpad's state as data: the shapes the server's API answers with (GET /api/workpad/forms, …/pages,
// …/chats, …/agents, …/subscriptions, …/stream; see the README's API section), and how
// each is made from what the server knows: the pages' status, what their forms ask, the log and who
// listens. No disk and no HTTP in it: the server reads and hands over, the client library
// (`@bigmistqke/workpad/api`, src/api.ts) asks over HTTP and gets these.
//
// Everything a project's server answers carries `project`: the path the project is served under,
// '' for a server of its own, `/rg/develop` under the shared server. That is how the shared server's
// answers across projects say whose each is, and where to send what is asked of it next.
import type { FormState, Listener, PageStatus, WpEvent } from './define.ts'
import type { FormDetail, FormOption } from './pages/markdown.ts'
import { chatForms, formDetails } from './pages/markdown.ts'
import { CHAT_MESSAGE, awaiting, chatsToReply, fromReader, isQuestionName, namesOf, questionState, subscriptions } from './status.ts'
import { matches } from './events.ts'
import { CHAT_NEW } from './chat-new.ts'

export type { FormOption }

/** A project a server serves (GET /api/workpad/projects). */
export interface ProjectInfo {
  /** where it is served, the path its URLs start with: '' for a server of its own, `/rg/develop` under the shared one */
  base: string
  /** what it is called (its config's name, else its folder's) */
  name: string
  /** how the reader knows it: `develop`, `worktrees › cmux` */
  label: string
  /** its folder */
  dir: string
  /** the shared server's entry it is in; null for a server of its own */
  entry: string | null
}

/** A page (GET /api/workpad/pages). */
export interface PageInfo {
  project: string
  /** its id: `plan`, `task/plan` */
  page: string
  title: string
  /** its address on the server, from the server's root: `/rg/develop/plan` */
  url: string
  /** its file */
  file: string
  /** when its file last changed, ISO; null when it has none */
  modified: string | null
  /** who subscribed to it */
  subscribers: string[]
  /** its questions, by name */
  forms: string[]
  /** how many things on it wait for the reader: open questions and unread messages */
  awaiting: number
}

/** Why a form is held (`workpad hold`), since when, by whom. */
export interface HoldInfo {
  reason: string
  since: string
  by: string | null
}

/** A form: a question on a page, or in an agent's chat message there (GET /api/workpad/forms). */
export interface FormInfo {
  project: string
  page: string
  /** its name: the type of its answers; `<chat>/<name>` for one in a chat message */
  name: string
  /** what it asks: its label, else its first paragraph, as plain text; null when it says nothing (a hand-written form) */
  question: string | null
  /** its radios and checkboxes */
  options: FormOption[]
  /** its buttons' labels */
  buttons: string[]
  /** the `#…` that goes to it: `form:<name>`, or `message:<id>` for one in a chat message */
  anchor: string
  /** its address, from the server's root, with the anchor */
  url: string
  /**
   * when it was asked: the time of the chat message it is in; for a form on a page, when the page was
   * made (a form added later to an older page says the page's time)
   */
  askedAt: string | null
  state: FormState
  /** why it is held, when it is (state `held`) */
  hold: HoldInfo | null
  /** its latest answer, null without one */
  answer: WpEvent | null
  /** the chat it is talked about in: its own name, or the chat its message is in */
  chat: string
}

/** A chat on a page: the messages that share a `chat` name (GET /api/workpad/chats). */
export interface ChatInfo {
  project: string
  page: string
  chat: string
  /** its messages in order, the reader's and the agents', those replaced by an edit left out */
  messages: WpEvent[]
  /** its latest message is the reader's: it waits for a reply */
  awaitingReply: boolean
}

/** An agent subscribed to a page (GET /api/workpad/subscriptions). */
export interface SubscriptionInfo {
  project: string
  agent: string
  /** the page, with the pages below it; '' for every page */
  page: string
  /** when it subscribed */
  since: string
  /** taken on through its channel (`workpad listen --channel`) */
  channel: boolean
  /** not a page: the agent's channel takes the pages no one follows (`workpad listen --unfollowed --channel`) */
  unfollowed?: true
}

/**
 * An agent the board knows (GET /api/workpad/agents): it named itself, subscribed, wrote something,
 * or listens now.
 */
export interface AgentInfo {
  project: string
  /** its id: `--agent`, `WORKPAD_AGENT`, or the session a plugin names */
  id: string
  /** the name it gave itself (`workpad agent name`) */
  name: string | null
  /** the pages it is subscribed to ('' for every page) */
  subscribed: string[]
  /** what it listens on now: each a page ('' for every page) and a type (null: any) */
  listening: { page: string; type: string | null }[]
  /** when it was last seen: now when it listens, else its latest event in the log; null when neither */
  lastSeen: string | null
}

/**
 * What an event is, for a stream that wants only some (`kind=answer,chat`): a reader's `answer` to a
 * question, a `chat` message (either side's), a `comment` (the comments plugin's), a `mark` the
 * core writes (`workpad:received`, `:handled`, `:hold`…), or `other` (a plugin's own).
 */
export type EventKind = 'answer' | 'chat' | 'comment' | 'mark' | 'other'

/**
 * An event of a project's log, as the API gives it: with its project and kind (GET
 * /api/workpad/stream, /api/workpad/events).
 */
export interface LiveEvent extends WpEvent {
  project: string
  kind: EventKind
}

export const kindOf = (e: WpEvent): EventKind =>
  e.type === CHAT_MESSAGE
    ? 'chat'
    : e.type.startsWith('comments:')
      ? 'comment'
      : e.type.startsWith('workpad:')
        ? 'mark'
        : isQuestionName(e.type)
          ? fromReader(e)
            ? 'answer'
            : 'other'
          : 'other'

/**
 * Which events (GET /api/workpad/events, /api/workpad/stream): each a comma-separated list where it
 * can be several.
 */
export interface EventQuery {
  page?: string | null
  /** event types: a form's name, `chat:message`… */
  type?: string | string[] | null
  kind?: EventKind | EventKind[] | null
  /** only those after this event (an id) or time (ISO) */
  since?: string | null
}

const list = (v: unknown): string[] =>
  v == null || v === '' ? [] : (Array.isArray(v) ? v : String(v).split(',')).map(String).filter(Boolean)

/** Does an event match a query? (`since` aside: it is a place in the log, see after.) */
export function matchesQuery(e: WpEvent, q: EventQuery): boolean {
  const types = list(q.type)
  const kinds = list(q.kind)
  return (
    matches(e, { page: q.page || null }) &&
    (!types.length || types.includes(e.type)) &&
    (!kinds.length || kinds.includes(kindOf(e)))
  )
}

/** The events after `since`: an event's id (those after it in the log), or a time. */
export function after(events: WpEvent[], since: string | null | undefined): WpEvent[] {
  if (!since) return events
  const i = events.findIndex(e => e.id === since)
  return i >= 0 ? events.slice(i + 1) : events.filter(e => e.ts > since)
}

export const live = (e: WpEvent, project: string): LiveEvent => ({ ...e, project, kind: kindOf(e) })

/** A page's address on the server, from its root. */
export const pageUrl = (base: string, page: string) => `${base}/${page.split('/').map(encodeURIComponent).join('/')}`

/** What the builders below are made from: what a project's server knows at one moment. */
export interface StateSource {
  /** where the project is served ('' or `/rg/develop`) */
  base: string
  /** the status of each page */
  statuses: PageStatus[]
  /** the whole log */
  events: WpEvent[]
  /** what each `:::form` of a page asks, by the page's id */
  details(page: string): FormDetail[]
  /** when a page was made and last changed, in ms; null for a page without a file */
  times(page: string): { born: number; modified: number } | null
  /** who listens now */
  listeners: Listener[]
}

const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null)

export function pagesOf(s: StateSource): PageInfo[] {
  return s.statuses.map(p => ({
    project: s.base,
    page: p.page,
    title: p.title,
    url: pageUrl(s.base, p.page),
    file: p.file,
    modified: iso(s.times(p.page)?.modified),
    subscribers: p.subscribers,
    forms: p.asks,
    awaiting: awaiting(p),
  }))
}

/** Every question of every page, with what it asks and where it stands. */
export function formsOf(s: StateSource): FormInfo[] {
  const marks = { received: () => false, handled: () => false }
  return s.statuses.flatMap(p => {
    const own = s.events.filter(e => e.page === p.page)
    const details = s.details(p.page)
    const url = pageUrl(s.base, p.page)
    return p.questions.map(({ name, state }): FormInfo => {
      const hold = p.held.find(h => h.name === name)
      // the latest answer: the reader's latest event of its name (questionState says which)
      const answer = questionState(name, own, [], marks).last ?? null
      const slash = name.indexOf('/')
      if (slash >= 0) {
        // a form in an agent's chat message: what it asks is in the message
        const chat = name.slice(0, slash)
        const found = chatForms(s.events, p.page, chat).find(f => f.name === name)
        const detail = found ? formDetails(found.markdown)[0] : undefined
        const anchor = found ? `message:${found.message.id}` : `chat:${chat}`
        return {
          project: s.base,
          page: p.page,
          name,
          question: detail?.question ?? null,
          options: detail?.options ?? [],
          buttons: detail?.buttons ?? [],
          anchor,
          url: `${url}#${anchor}`,
          askedAt: found?.message.ts ?? null,
          state,
          hold: hold ? { reason: hold.reason, since: hold.since, by: hold.by } : null,
          answer,
          chat,
        }
      }
      const detail = details.find(d => d.name === name)
      return {
        project: s.base,
        page: p.page,
        name,
        question: detail?.question ?? null,
        options: detail?.options ?? [],
        buttons: detail?.buttons ?? [],
        anchor: `form:${name}`,
        url: `${url}#form:${name}`,
        askedAt: iso(s.times(p.page)?.born),
        state,
        hold: hold ? { reason: hold.reason, since: hold.since, by: hold.by } : null,
        answer,
        chat: name,
      }
    })
  })
}

/** The chats on each page: every `chat` name its events carry, in order of their first message. */
export function chatsOf(s: StateSource): ChatInfo[] {
  const pages = new Set(s.statuses.map(p => p.page))
  const byChat = new Map<string, WpEvent[]>()
  const replaced = new Set<string>()
  for (const e of s.events) {
    // a chat's birth (chat-new.ts) is no message in it
    if (!pages.has(e.page) || e.type.startsWith('workpad:') || e.type === CHAT_NEW || typeof e.data?.chat !== 'string')
      continue
    if (e.data.replaces) replaced.add(String(e.data.replaces))
    const key = `${e.page}\n${e.data.chat}`
    byChat.set(key, [...(byChat.get(key) ?? []), e])
  }
  return [...byChat].map(([key, messages]) => {
    const [page, chat] = key.split('\n') as [string, string]
    const shown = messages.filter(m => !replaced.has(m.id))
    return {
      project: s.base,
      page,
      chat,
      messages: shown,
      awaitingReply: chatsToReply(s.statuses.find(p => p.page === page) ?? { forAgent: [] }).includes(chat),
    }
  })
}

export function subscriptionsOf(s: Pick<StateSource, 'base' | 'events'>): SubscriptionInfo[] {
  return subscriptions(s.events).map(e => ({
    project: s.base,
    agent: e.by!,
    page: e.page,
    since: e.ts,
    channel: !!e.data?.channel,
    ...(e.data?.unfollowed ? { unfollowed: true as const } : {}),
  }))
}

/** Everyone the board knows, in the order the log first names them, then those only listening. */
export function agentsOf(s: Pick<StateSource, 'base' | 'events' | 'listeners'>, now = new Date()): AgentInfo[] {
  const names = namesOf(s.events)
  const seen = new Map<string, string>()
  for (const e of s.events) if (e.by) seen.set(e.by, e.ts)
  const subs = subscriptionsOf(s)
  const ids = [...new Set([...seen.keys(), ...s.listeners.flatMap(l => (l.agent ? [l.agent] : []))])]
  return ids.map(id => {
    const listening = s.listeners.filter(l => l.agent === id).map(l => ({ page: l.page, type: l.type }))
    return {
      project: s.base,
      id,
      name: names.get(id) ?? null,
      subscribed: [...new Set(subs.filter(x => x.agent === id).map(x => x.page))],
      listening,
      lastSeen: listening.length ? now.toISOString() : (seen.get(id) ?? null),
    }
  })
}
