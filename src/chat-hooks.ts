/**
 * What plugins say of chats, for the parts of workpad that tell an agent of the reader's messages.
 *
 * What the plugins say of chats, for the parts of workpad that speak to an agent about the reader's
 * messages: where a reply to an event of theirs goes (EventSpec.replyIn: a comment's thread), and
 * what a message in a chat they opened about an event of theirs is about (PluginChats.context: a
 * note's stretch of time).
 *
 * The config loader tells this module the plugins as it loads them (src/loader.ts), so `describe`,
 * `replyTo`, `workpad thread` and the archive read them without being handed the config. Every
 * process that speaks to an agent loads the config first (the server, the command line's commands,
 * the channels).
 */
import type { ChatContext, Plugin, PluginChats, WpEvent } from './define.ts'
import { CHAT_NEW, DOCUMENT } from './chat-new.ts'
import { CHAT_MESSAGE } from './chat-model.ts'

/** How long an agent's line about a message's context may be: longer is cut. */
export const SAY_MAX = 120

// On the process, not the module: a config's plugin may import workpad as the package is built
// (`dist/`) while the command line runs from source, two copies of this module that must agree
const shared = ((globalThis as Record<symbol, unknown>)[Symbol.for('workpad.chat-hooks')] ??= {
  replyIns: new Map(),
  contexts: new Map(),
  views: new Map(),
}) as {
  replyIns: Map<string, (e: WpEvent) => string>
  contexts: Map<string, NonNullable<PluginChats['context']>>
  views: Map<string, NonNullable<PluginChats['view']>>
}
const { replyIns, contexts, views } = shared

/** The plugins as loaded: their `replyIn`s and their chats' `context`. A plugin loaded again replaces its own. */
export function registerPlugins(plugins: readonly Plugin[]): void {
  for (const p of plugins) {
    for (const [type, spec] of Object.entries(p.events ?? {}))
      if (typeof spec?.replyIn === 'function') replyIns.set(type, spec.replyIn)
      else replyIns.delete(type)
    const context = p.chats?.context
    if (typeof context === 'function') contexts.set(p.name, context.bind(p.chats))
    else contexts.delete(p.name)
    const view = p.chats?.view
    if (typeof view === 'function') views.set(p.name, view.bind(p.chats))
    else views.delete(p.name)
  }
}

/**
 * The view params of the page's address a chat needs to be reachable (PluginChats.view): what the
 * plugins that say so agree on, merged; empty for a chat on the page as it opens.
 */
export function chatView(chat: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const view of views.values())
    try {
      Object.assign(out, view(chat) ?? {})
    } catch {
      /* a plugin that fails says nothing */
    }
  return out
}

/**
 * The chat a reply to the reader's event goes in: a chat message's own; for a plugin's event, the one
 * its `replyIn` names; else null (an answer, handled with `workpad handled`).
 */
export function replyChat(e: WpEvent): string | null {
  if (e.type === CHAT_MESSAGE) return typeof e.data?.chat === 'string' ? e.data.chat : null
  const of = replyIns.get(e.type)
  if (!of) return null
  try {
    const chat = of(e)
    return typeof chat === 'string' && chat ? chat : null
  } catch {
    return null
  }
}

/** Does an event of this type want a reply in a chat (a chat message, or a plugin's with `replyIn`)? */
export const repliedInChat = (type: string): boolean => type === CHAT_MESSAGE || replyIns.has(type)

const cut = (s: string) => (s.length > SAY_MAX ? `${s.slice(0, SAY_MAX - 1)}…` : s)

/**
 * The chat an event of the reader's is in: a chat message's own, or the chat born about the event
 * (its opening: a comment, a note). Null for neither.
 */
function chatOf(message: WpEvent, page: readonly WpEvent[]): string | null {
  if (message.type === CHAT_MESSAGE) return typeof message.data?.chat === 'string' ? message.data.chat : null
  const birth = page.find(e => e.type === CHAT_NEW && e.data?.about === message.id && typeof e.data.chat === 'string')
  return birth ? String(birth.data.chat) : null
}

/**
 * Whether a message (a chat message, or the event a chat opens with) is in a chat a plugin opened
 * about an event of its own (`chat:new` with `source` a plugin's and `about`): the messages a plugin's
 * context may draw something in, which the page asks the server to draw (Api.message).
 */
export function inChatAbout(message: WpEvent, events: readonly WpEvent[]): boolean {
  const page = events.filter(e => e.page === message.page)
  const chat = chatOf(message, page)
  const birth = chat ? page.find(e => e.type === CHAT_NEW && e.data?.chat === chat) : undefined
  return !!birth && typeof birth.data.about === 'string' && !!birth.data.source && birth.data.source !== DOCUMENT
}

/**
 * What the plugin that opened a message's chat says it is about (PluginChats.context), or null: a
 * chat no plugin opened about an event of its own, a plugin without the hook, one that says nothing
 * or fails. The chat's birth on the message's page says which plugin and which event (`source`,
 * `about`): only that plugin is asked, with that event. `message` is a chat message, or the event a
 * chat opens with. `say` cut to SAY_MAX.
 */
export function chatContext(message: WpEvent, events: readonly WpEvent[]): ChatContext | null {
  if (!contexts.size) return null
  const page = events.filter(e => e.page === message.page)
  const chat = chatOf(message, page)
  if (!chat) return null
  const birth = page.find(e => e.type === CHAT_NEW && e.data?.chat === chat)
  const hook = birth ? contexts.get(String(birth.data.source ?? '')) : undefined
  const about = hook && typeof birth!.data.about === 'string' ? page.find(e => e.id === birth!.data.about) : undefined
  if (!hook || !about) return null
  try {
    const got = hook(about, message, { id: message.page, events: page })
    if (!got || typeof got.say !== 'string') return null
    return { say: cut(got.say.replace(/\s+/g, ' ').trim()), ...(typeof got.show === 'string' && got.show ? { show: got.show } : {}) }
  } catch (err) {
    console.error(`workpad: the context of chat ${chat} failed: ${(err as Error).message}`)
    return null
  }
}

/**
 * What an agent is told a message is about, in one short phrase, or '' (chatContext). `events`: the
 * log, or a way to read it, read only when a plugin has a context to give.
 */
export function contextLine(message: WpEvent, events?: readonly WpEvent[] | (() => readonly WpEvent[])): string {
  if (!contexts.size || !events) return ''
  return chatContext(message, typeof events === 'function' ? events() : events)?.say ?? ''
}
