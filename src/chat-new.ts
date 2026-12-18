/**
 * A chat's birth in the log: `chat:new { chat, source }`, one per chat on a page.
 *
 * `source` says what draws the chat: `document` for one the page's markdown draws (the server writes
 * it when it first renders the page with the chat, server.ts), else the name of the plugin that
 * opened it (its window, say). It may say what the chat is about: `about`, the id of an event of the
 * reader's (a comment, plugins/comments), whose text opens the chat and which a reply in it handles
 * (status.ts). Only a document chat can be gone from its page: the page no longer draws its block
 * (plugins/chat/gone.ts). A chat from before the event has none, and goes by its block alone. No
 * file system here: the page's own code reads it too.
 */
import type { WpEvent } from './define.ts'

/** The type of a chat's birth: `{ chat, source }`. */
export const CHAT_NEW = 'chat:new'

/** The `source` of a chat the page's markdown draws. */
export const DOCUMENT = 'document'

/** Each chat's source on one page, by name: from its first `chat:new` in `events` (one page's). */
export function chatSources(events: readonly WpEvent[]): Map<string, string> {
  const sources = new Map<string, string>()
  for (const e of events)
    if (e.type === CHAT_NEW && typeof e.data?.chat === 'string' && !sources.has(e.data.chat))
      sources.set(e.data.chat, String(e.data.source ?? ''))
  return sources
}
