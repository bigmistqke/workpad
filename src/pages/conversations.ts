/**
 * The overview's list of chats across pages, a row each, the latest active first.
 *
 * The overview's chats: the chats with messages across its pages (src/conversations.ts), a column
 * of the board beside its pages, a row each, the latest active first. A row says its page, when its
 * last message came and the messages the reader hasn't read; the chat under it when it isn't the
 * page's own; then that message's first line. The whole row goes to the chat in place on its page
 * (#chat:<name>). All of them: the column scrolls.
 */
import { html, raw } from '../html.ts'
import { CHAT_ICON } from '../icons.ts'
import type { IndexChat } from '../define.ts'


/**
 * A chat, and the project it is in where projects mix (the shared server's overview); `remote`:
 * the ssh entry it is of, when its project is another machine's (render.ts remoteOf).
 */
type Row = IndexChat & { project?: string; base?: string; remote?: string }

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`)

function row(c: Row) {
  return html`<li class="wp-convo" data-wp-row data-wp-base="${c.base ?? ''}"${c.remote != null ? html` data-wp-remote` : ''} data-page="${c.page}" data-chat="${c.chat}">
    <a class="wp-board-title wp-convo-where" href="${c.url}">${c.title}</a>
    <span class="wp-convo-side"
      >${c.project && html`<span class="wp-board-project">${c.project}</span>`}<time data-ts="${c.ts}"></time>${c.unread >
        0 &&
      html`<a
        class="wp-count-pill"
        href="${c.url}"
        data-kind="unread"
        title="${plural(c.unread, 'message you haven’t read', 'messages you haven’t read')}"
        >${raw(CHAT_ICON)}${String(c.unread)}</a
      >`}</span
    >
    ${c.label && html`<span class="wp-convo-chat">${raw(CHAT_ICON)}${c.label}</span>`}
    <span class="wp-convo-last">${c.last}</span>
  </li>`
}

/** The chats column, or nothing without a chat with messages. */
export function conversations(chats: Row[]) {
  if (!chats.length) return ''
  const sorted = chats.toSorted((a, b) => b.ts - a.ts)
  return html`<section class="wp-board-column wp-convos wp-window" aria-label="Chats">
    <header class="wp-board-head wp-window-bar" title="The chats with messages on these pages, the latest first">
      <span class="wp-window-name"><h2 class="wp-window-title">Chats</h2></span>
      <span class="wp-window-state" data-wp-quiet>${plural(chats.length, 'chat', 'chats')}</span>
    </header>
    <ul class="wp-board-cards">
      ${sorted.map(row)}
    </ul>
  </section>`
}
