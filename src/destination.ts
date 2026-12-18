/**
 * Where an item that waits for the reader is: its page's address, the view it needs, its anchor.
 *
 * One definition for every place that points at a chat or a message (the overview's lines, the page's
 * bar and ☰, `workpad url`): the page's address with the view params the place needs (a task list's
 * chat is drawn only in its window, so `?dock=task:<id>`: a plugin says so, PluginChats.view) and
 * the `#anchor` (`#chat:<name>`, `#message:<id>`). Pure, no Node in it, so the server and the
 * browser share it; the browser gets the view from the server's attention list (AttentionItem.view),
 * for the plugins that know it are loaded there.
 */
import type { AttentionItem } from './define.ts'
import { chatView } from './chat-hooks.ts'

/** A place on a page: the view params of its address and its anchor, without the `#`. */
export interface Destination {
  view: Record<string, string>
  anchor: string
}

/** Where `anchor` is, for a chat named `chat` (when it is in one): the view its chat needs, and the anchor. */
export const destinationOf = (anchor: string, chat?: string | null): Destination => ({
  view: chat ? chatView(chat) : {},
  anchor,
})

/** Where an item of a page's attention list is: its own view and anchor. */
export const itemDestination = (item: Pick<AttentionItem, 'anchor' | 'view'>): Destination => ({
  view: item.view ?? {},
  anchor: item.anchor,
})

/** Is the page already viewed as a destination needs: each of its params set as it says? */
export const viewedAs = (d: Destination, has: (name: string) => string | null): boolean =>
  Object.entries(d.view).every(([name, value]) => has(name) === value)

// `:`, `/` and `@` are written as they are, as the page writes its own (src/client/url.ts)
const encode = (s: string) => encodeURIComponent(s).replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/%40/gi, '@')

/** The address of a destination on the page at `pageUrl`: `<page>?dock=task:<id>#chat:task-<id>`. */
export function destinationUrl(pageUrl: string, d: Destination): string {
  const query = Object.entries(d.view)
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .join('&')
  return `${pageUrl}${query ? `?${query}` : ''}#${encode(d.anchor)}`
}
