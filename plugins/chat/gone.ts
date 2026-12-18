/**
 * Finds the chats whose block is gone from a page, so the page can list them after its content.
 *
 * Chats whose block is gone from the page. A chat is found by its name: a form's chat by the form's,
 * a chat block by its own. When the writer removes or renames one, what was said in it stays in the
 * log, and an agent is to settle it (`workpad check`): its messages never wait for the reader
 * (status.ts danglingChats). So the page lists those chats after its
 * content (client.tsx, `::chats-gone`, which every page ends with), where they can be read and
 * removed, and `workpad check` names them (index.ts, `check`) until they are back or pruned.
 */
import type { WpEvent } from '@bigmistqke/workpad'
import { chatSources, DOCUMENT } from '../../src/chat-new.ts'
import { chatsByName } from '../../src/chat-model.ts'

/** The block a chat is drawn by (index.ts): one island of it for each chat the page shows. */
export const THREAD_BLOCK = 'chat-thread'

/** The block that lists the chats whose block is gone, after the page's content (index.ts, `end`). */
export const GONE_BLOCK = 'chats-gone'

/**
 * The chats with messages on a page that nothing on it shows (`shown`: the chats its content draws,
 * by name), in the order of their first message, each with its messages as they show: in order,
 * those a later one replaced (`replaces`) left out. Only a chat the page's markdown drew can be gone:
 * one whose birth (`chat:new`, src/chat-new.ts) says another source (a plugin's window) never is. A
 * chat from before that event, with none, goes by its block alone.
 */
export function chatsGone(events: readonly WpEvent[], shown: ReadonlySet<string>): Map<string, WpEvent[]> {
  const sources = chatSources(events)
  const chats = new Map<string, WpEvent[]>()
  for (const [chat, messages] of chatsByName(events)) {
    if (shown.has(chat) || (sources.get(chat) ?? DOCUMENT) !== DOCUMENT) continue
    const own = messages.filter(m => !m.opening).map(m => m.event)
    if (own.length) chats.set(chat, own)
  }
  return chats
}

/**
 * The chats a render draws, by name: its islands of the chat's thread block, from the data the
 * render hands the browser (`{ islands: { [id]: { block, props } } }`).
 */
export function chatsDrawn(data: unknown): Set<string> {
  const islands = (data as { islands?: Record<string, { block?: unknown; props?: unknown }> } | null)?.islands ?? {}
  const names = new Set<string>()
  for (const island of Object.values(islands)) {
    const chat = (island?.props as { chat?: unknown } | null)?.chat
    if (island?.block === THREAD_BLOCK && typeof chat === 'string') names.add(chat)
  }
  return names
}

/** What `workpad check` says of a chat whose block is gone, with how to settle it. */
export const goneProblem = (page: string, chat: string, messages: number) =>
  `chat \`${chat}\` (${messages} message${messages === 1 ? '' : 's'}) has no form or chat block on this page any more: ` +
  `restore the form, put \`:::chat{name=${chat}}\` where it belongs, or \`workpad chat prune ${page} ${chat}\` (\`--gone\` instead of the name: every such chat)`
