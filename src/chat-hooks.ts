// What the plugins say of chats, for the parts of workpad that speak to an agent about the reader's
// messages: where a reply to an event of theirs goes (EventSpec.replyIn: a comment's thread), and
// what a message in a chat they opened is about (PluginChats.context: a note's stretch of time).
//
// The config loader tells this module the plugins as it loads them (src/loader.ts), so `describe`,
// `replyTo`, `workpad thread` and the archive read them without being handed the config. Every
// process that speaks to an agent loads the config first (the server, the command line's commands,
// the channels).
import type { ChatContext, Plugin, PluginChats, WpEvent } from './define.ts'
import { chatSources } from './chat-new.ts'
import { CHAT_MESSAGE, extraData } from './chat-model.ts'

/** How long an agent's line about a message's context may be: longer is cut. */
export const SAY_MAX = 120

// On the process, not the module: a config's plugin may import workpad as the package is built
// (`dist/`) while the command line runs from source, two copies of this module that must agree
const shared = ((globalThis as Record<symbol, unknown>)[Symbol.for('workpad.chat-hooks')] ??= {
  replyIns: new Map(),
  contexts: new Map(),
}) as {
  replyIns: Map<string, (e: WpEvent) => string>
  contexts: Map<string, NonNullable<PluginChats['context']>>
}
const { replyIns, contexts } = shared

/** The plugins as loaded: their `replyIn`s and their chats' `context`. A plugin loaded again replaces its own. */
export function registerPlugins(plugins: readonly Plugin[]): void {
  for (const p of plugins) {
    for (const [type, spec] of Object.entries(p.events ?? {}))
      if (typeof spec?.replyIn === 'function') replyIns.set(type, spec.replyIn)
      else replyIns.delete(type)
    const context = p.chats?.context
    if (typeof context === 'function') contexts.set(p.name, context.bind(p.chats))
    else contexts.delete(p.name)
  }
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
 * What the plugin that opened a message's chat says it is about (PluginChats.context), or null: a
 * chat no plugin opened (`chat:new` source `document`, or none), a plugin without the hook, one that
 * says nothing or fails. Only the chat's own plugin is asked, by its birth on the message's page, so
 * a message can't borrow another plugin's context by naming its fields. `say` cut to SAY_MAX.
 */
export function chatContext(message: WpEvent, events: readonly WpEvent[]): ChatContext | null {
  const chat = message.data?.chat
  if (message.type !== CHAT_MESSAGE || typeof chat !== 'string') return null
  const page = events.filter(e => e.page === message.page)
  const source = chatSources(page).get(chat)
  const hook = source ? contexts.get(source) : undefined
  if (!hook) return null
  try {
    const got = hook(message, { id: message.page, events: page })
    if (!got || typeof got.say !== 'string') return null
    return { say: cut(got.say.replace(/\s+/g, ' ').trim()), ...(typeof got.show === 'string' && got.show ? { show: got.show } : {}) }
  } catch (err) {
    console.error(`workpad: the context of chat ${chat} failed: ${(err as Error).message}`)
    return null
  }
}

/**
 * What an agent is told a chat message is about, in one short phrase, or '' when it is about
 * nothing more than its text: the context its chat's plugin gives (chatContext), else whatever its
 * data holds besides the chat's own fields, as `data: {…}`, so nothing a plugin put there is lost
 * on the way. `events`: the log (or a way to read it, only when it is needed), for the chat's birth.
 */
export function contextLine(message: WpEvent, events?: readonly WpEvent[] | (() => readonly WpEvent[])): string {
  if (message.type !== CHAT_MESSAGE) return ''
  const log = typeof events === 'function' && contexts.size ? events() : typeof events === 'function' ? undefined : events
  const context = log ? chatContext(message, log) : null
  if (context?.say) return context.say
  const extra = extraData(message.data)
  return Object.keys(extra).length ? cut(`data: ${JSON.stringify(extra)}`) : ''
}
