/**
 * Icons the page and the server both draw, as SVG markup.
 *
 * No Node in it: the browser runtime imports it too.
 */

/** An inbox: what awaits the reader (the header's menu, the overview). */
export const INBOX_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 9.5 3.8 3.2A1 1 0 0 1 4.8 2.5h6.4a1 1 0 0 1 1 .7L14 9.5V13a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 2 13Zm0 0h3.5l1 1.5h3l1-1.5H14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>'

/** Search: a magnifying glass (the overview's search field). */
export const SEARCH_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="4.5"/><path d="m10.4 10.4 3.6 3.6"/></svg>'

/** Copy: two sheets (the list of who listens copies an agent's id with it). */
export const COPY_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.5v-.5A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'

/** Done: a check (what was copied). */
export const CHECK_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/** A chat: a speech bubble (a form's chat bar, the bar's unread pill, a chat's row in ☰, the docked chat's bar, a row of the overview). */
export const CHAT_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M3 3h10a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7.5L4.5 14v-2.5H3A1.5 1.5 0 0 1 1.5 10V4.5A1.5 1.5 0 0 1 3 3z"/></svg>'

/** A comment: the chat's bubble with two lines of text in it, a talk about the text (a comment's row in ☰, ☰'s toggle of comments). */
export const COMMENT_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h10a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7.5L4.5 14v-2.5H3A1.5 1.5 0 0 1 1.5 10V4.5A1.5 1.5 0 0 1 3 3z"/><path d="M4.8 6h6.4M4.8 8.4h4"/></svg>'

/** A quote: two filled quote marks (the pill that quotes a selection in a chat message). */
export const QUOTE_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M6.6 3.6C4.2 4.2 2.8 6 2.8 8.6V13h4.4V8.4H4.9c.1-1.6.9-2.6 2.2-3.1zM13.2 3.6c-2.4.6-3.8 2.4-3.8 5V13h4.4V8.4h-2.3c.1-1.6.9-2.6 2.2-3.1z"/></svg>'

/** An open question: a box with a tick (the bar's pill, a form's row in ☰, a row of the overview: before how many wait). */
export const QUESTION_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.5 8.2l1.8 1.8 3.2-3.6"/></svg>'

/** An open question in ☰: an empty box, the question icon without its tick (a form's row in ☰, before its title). */
export const BOX_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/></svg>'

/** Not received: an outlined clock (the bar's pill of the reader's answers no agent took for long). */
export const LATE_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.6"/></svg>'

/** The page's contents: three lines (the bottom bar's ☰, which opens its headings, questions and chats). */
export const STRUCTURE_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 4.5h10M3 8h10M3 11.5h10"/></svg>'

/** Send: an arrow up, what is written goes (a chat's input row). */
export const SEND_ICON =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg>'

/** Close: an ×, drawn (a toast's dismiss, which closes it). */
export const CLOSE_ICON =
  '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

/** "Awaiting you: 2 things", and where: what the inbox says to a reader who hovers it. */
export const awaitingLabel = (n: number, where = '') =>
  `Awaiting you: ${n === 1 ? '1 question or message' : `${n} questions and messages`}${where}`

/** Dock: one arrow to the bottom right corner, where the dock is (a chat's bar). */
export const DOCK_ICON =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l8 8M12 6.5V12H6.5"/></svg>'

/** Fold: a chevron, › folded, turned down unfolded (base.css .wp-window-fold): an open form's or a chat's bar (page/window.ts). */
export const FOLD_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5"/></svg>'
