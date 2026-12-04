// The overview's conversations: the chats with messages across its pages (src/conversations.ts),
// a window above the pages, a row each, the latest active first. A row says its page (and the
// chat, when it isn't the page's own), the first line of its last message, when that came, the
// messages the reader hasn't read and whether an agent hears the page; the whole row goes to the
// chat in place on its page (#chat:<name>). The first few show; the rest fold under "Show all".
import { html, raw } from '../html.ts'
import { CHAT_ICON } from '../icons.ts'
import type { IndexChat } from '../define.ts'

/** How many rows show before the rest fold away. */
export const CONVERSATIONS_SHOWN = 8

/** A chat, and the project it is in where projects mix (the shared server's overview). */
type Row = IndexChat & { project?: string }

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`)

function row(c: Row) {
  return html`<li class="wp-convo" data-wp-row data-page="${c.page}" data-chat="${c.chat}">
    <span class="wp-board-heading"
      ><a class="wp-board-title" href="${c.url}">${c.title}</a>${c.label &&
      html`<span class="wp-convo-chat">${c.label}</span>`}</span
    >
    ${(c.unread > 0 || c.hears.length > 0) &&
    html`<span class="wp-board-marks"
      >${c.unread > 0 &&
      html`<a
        class="wp-count-pill"
        href="${c.url}"
        data-kind="unread"
        title="${plural(c.unread, 'message you haven’t read', 'messages you haven’t read')}"
        >${raw(CHAT_ICON)}${String(c.unread)}</a
      >`}${c.hears.length > 0 &&
      html`<span class="wp-convo-listens" title="heard by ${c.hears.join(', ')}">agent listens</span>`}</span
    >`}
    <span class="wp-convo-last">${c.last}</span>
    <span class="wp-board-meta"
      ><span class="wp-board-when"><time data-ts="${c.ts}"></time></span>${c.project &&
      html`<span class="wp-board-project">${c.project}</span>`}</span
    >
  </li>`
}

/** The conversations window, or nothing without a chat with messages. */
export function conversations(chats: Row[]) {
  if (!chats.length) return ''
  const sorted = chats.toSorted((a, b) => b.ts - a.ts)
  const shown = sorted.slice(0, CONVERSATIONS_SHOWN)
  const rest = sorted.slice(CONVERSATIONS_SHOWN)
  return html`<section class="wp-convos wp-window" aria-label="Conversations">
    <header class="wp-board-head wp-window-bar" title="The chats with messages on these pages, the latest first">
      <span class="wp-window-name"><h2 class="wp-window-title">Conversations</h2></span>
      <span class="wp-window-state" data-wp-quiet>${plural(chats.length, 'chat', 'chats')}</span>
    </header>
    <ul class="wp-board-cards">
      ${shown.map(row)}
    </ul>
    ${rest.length > 0 &&
    html`<details class="wp-convos-more">
      <summary>Show all ${String(chats.length)}</summary>
      <ul class="wp-board-cards">
        ${rest.map(row)}
      </ul>
    </details>`}
  </section>`
}
