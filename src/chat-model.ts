// A chat's messages as the log has them, worked out once for everyone who shows or reads a chat: the
// chat block in the browser (plugins/chat/client.tsx), a plugin's own chat (Api.chat), `workpad
// thread`, the archive and the list of chats gone from a page (plugins/chat/gone.ts). Pure: no
// file system and no browser, so the server, the command line and the page's code all use it.
//
// A chat's messages are `chat:message { chat, text }` events, in the order the log has them:
//   - one can take the place of an earlier one (`replaces` its id): the earlier one is no more;
//   - a chat born about an event of the reader's (`chat:new` with `about`, src/chat-new.ts: a
//     comment, whose thread the chat is) opens with that event's text, as the reader's message;
//   - one marked `quiet: true` is status, not prose (src/status.ts isQuiet);
//   - whatever else its data holds (a note's `start` and `end`, say) is kept as `data`.
import type { AttentionItem, WpEvent } from './define.ts'
import { CHAT_NEW } from './chat-new.ts'

/** The type of a chat's message: `{ chat, text }`. */
export const CHAT_MESSAGE = 'chat:message'

/**
 * The fields of a chat message's data that are the chat's own (plugins/chat/README.md): what is
 * not one of them is a plugin's (`ChatMessage.data`).
 */
export const CHAT_KEYS: ReadonlySet<string> = new Set(['chat', 'text', 'replaces', 'replyTo', 'quiet', 'answer'])

/** One message of a chat, as it shows. */
export interface ChatMessage {
  /** its event's id (the opening's: the event it is about) */
  id: string
  /** who wrote it: the reader (the page), or an agent (the command line) */
  from: 'reader' | 'agent'
  /** an agent's: which agent (the event's `by`), when the log says */
  by?: string
  text: string
  /** what else its data holds, the chat's own fields (CHAT_KEYS) left out: a plugin's (`start`, `end`, `quote`…) */
  data: Record<string, unknown>
  /** the event in the log */
  event: WpEvent
  /** shown at once, but the server hasn't confirmed it yet */
  sending: boolean
  /** status, not prose (`quiet: true`): no news to the reader, no prompt for an agent */
  quiet: boolean
  /** when the server logged it; none while it is still being sent */
  at?: Date
  /** the event the chat was born about (`chat:new` with `about`: a comment), which opens it */
  opening?: boolean
}

/** What a message's data holds beyond the chat's own fields (CHAT_KEYS). */
export const extraData = (data: Record<string, unknown> | undefined): Record<string, unknown> =>
  Object.fromEntries(Object.entries(data ?? {}).filter(([k]) => !CHAT_KEYS.has(k)))

const fromEvent = (e: WpEvent, opening = false): ChatMessage => {
  const agent = e.from === 'cli'
  return {
    id: e.id,
    from: agent ? 'agent' : 'reader',
    ...(agent && e.by ? { by: e.by } : {}),
    text: String(e.data?.text ?? ''),
    data: opening ? {} : extraData(e.data),
    event: e,
    sending: !!e.sending,
    quiet: !opening && e.data?.quiet === true,
    ...(e.sending ? {} : { at: new Date(e.ts) }),
    ...(opening ? { opening: true } : {}),
  }
}

/**
 * Every chat's messages on the events given (one page's), by name, in one pass: each as `chatMessages`
 * has it. The chats in the order their first message (or opening) comes in the log.
 */
export function chatsByName(events: readonly WpEvent[]): Map<string, ChatMessage[]> {
  const byId = new Map<string, WpEvent>()
  const own = new Map<string, WpEvent[]>()
  const about = new Map<string, string>()
  // the order the chats come in: by their first message, or the birth that gives them an opening
  const order: string[] = []
  const seen = new Set<string>()
  const note = (chat: string) => {
    if (!seen.has(chat)) {
      seen.add(chat)
      order.push(chat)
    }
  }
  for (const e of events) {
    byId.set(e.id, e)
    const chat = e.data?.chat
    if (typeof chat !== 'string') continue
    if (e.type === CHAT_NEW) {
      if (typeof e.data.about === 'string' && !about.has(chat)) {
        about.set(chat, e.data.about)
        note(chat)
      }
    } else if (e.type === CHAT_MESSAGE) {
      const list = own.get(chat)
      if (list) list.push(e)
      else own.set(chat, [e])
      note(chat)
    }
  }
  const out = new Map<string, ChatMessage[]>()
  for (const chat of order) {
    const messages: ChatMessage[] = []
    const was = about.get(chat)
    const opening = was === undefined ? undefined : byId.get(was)
    if (opening && opening.from !== 'cli' && typeof opening.data?.text === 'string') messages.push(fromEvent(opening, true))
    const list = own.get(chat) ?? []
    const replaced = new Set(list.flatMap(e => (e.data.replaces ? [String(e.data.replaces)] : [])))
    for (const e of list) if (!replaced.has(e.id)) messages.push(fromEvent(e))
    if (messages.length) out.set(chat, messages)
  }
  return out
}

/** One chat's messages, in order: its opening first (if it has one), those another replaced left out. */
export function chatMessages(events: readonly WpEvent[], chat: string): ChatMessage[] {
  // only this chat's events and what its opening is: the same pass over fewer
  const birth = events.find(e => e.type === CHAT_NEW && e.data?.chat === chat && typeof e.data.about === 'string')
  const mine = events.filter(
    e => (e.type === CHAT_MESSAGE && e.data?.chat === chat) || e === birth || (birth && e.id === birth.data.about),
  )
  return chatsByName(mine).get(chat) ?? []
}

/**
 * The messages of `messages` that wait for the reader (`attention`, Api.attention: unread), in the
 * chat's order.
 */
export function unreadIn(messages: readonly ChatMessage[], attention: readonly Pick<AttentionItem, 'id'>[]): ChatMessage[] {
  if (!attention.length) return []
  const ids = new Set(attention.map(i => i.id))
  return messages.filter(m => !m.opening && ids.has(m.id))
}
