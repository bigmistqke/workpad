// Chats whose block is gone from the page. A chat is found by its name: a form's chat by the form's,
// a chat block by its own. When the writer removes or renames one, what was said in it stays in the
// log, and its unread messages still wait for the reader. So the page lists those chats after its
// content (client.tsx, `::chats-gone`, which every page ends with), where they can be read and
// removed.
import type { WpEvent } from '@bigmistqke/workpad'

/** A message in a chat: the chat block's own event type. */
const MESSAGE = 'chat:message'

/** The block a chat is drawn by (index.ts): one island of it for each chat the page shows. */
export const THREAD_BLOCK = 'chat-thread'

/** The block that lists the chats whose block is gone, after the page's content (index.ts, `end`). */
export const GONE_BLOCK = 'chats-gone'

/**
 * The chats with messages on a page that nothing on it shows (`shown`: the chats its content draws,
 * by name), in the order of their first message, each with its messages as they show: in order,
 * those a later one replaced (`replaces`) left out.
 */
export function chatsGone(events: readonly WpEvent[], shown: ReadonlySet<string>): Map<string, WpEvent[]> {
  const chats = new Map<string, WpEvent[]>()
  for (const e of events) {
    if (e.type !== MESSAGE || typeof e.data?.chat !== 'string' || shown.has(e.data.chat)) continue
    chats.set(e.data.chat, [...(chats.get(e.data.chat) ?? []), e])
  }
  for (const [chat, messages] of chats) {
    const replaced = new Set(
      messages
        .map(m => m.data.replaces)
        .filter(Boolean)
        .map(String),
    )
    chats.set(
      chat,
      messages.filter(m => !replaced.has(m.id)),
    )
  }
  return chats
}
