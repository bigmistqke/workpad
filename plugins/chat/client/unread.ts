/**
 * How many of a chat's messages the reader hasn't read, and the line above the first.
 */
import { createEffect, createMemo, createSignal } from 'solid-js'
import { useWorkpad } from '@bigmistqke/workpad/solid'

/** How long the first unread message waits before the "new" line is drawn above it (ms). */
const LINE_WAIT = 1500

export function useUnread(chat: ReturnType<ReturnType<typeof useWorkpad>['chat']>) {
  // how many of its messages the reader hasn't read: in its title bar, and its bubble's badge. What
  // waits for the reader that is a message of this chat, as the log has it, in its order
  const unreadHere = chat.unread
  const fresh = createMemo(() => unreadHere().length)
  // the first of them: a line above it says where the new messages begin, until they are read
  const firstUnread = createMemo(() => unreadHere()[0]?.id)
  // drawn once the first of them has waited a moment: one that comes in while the reader is looking
  // is read at once, and its line would only flash. What waited before the page opened has it at once
  const [line, setLine] = createSignal<string | undefined>(undefined)
  let opened = false
  createEffect(
    () => firstUnread(),
    id => {
      const now = !opened
      opened = true
      if (!id || now) return void setLine(id)
      setLine(undefined)
      const wait = setTimeout(() => {
        // what a message the server brought draws later, as the server's change: the reader's place
        // is kept while the line comes in above it (src/client/page/place.ts)
        document.dispatchEvent(new Event('wp-server-change'))
        setLine(id)
      }, LINE_WAIT)
      return () => clearTimeout(wait)
    },
  )
  return { fresh, line }
}
