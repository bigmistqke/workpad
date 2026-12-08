// Icons the page and the server both draw, as SVG markup. No Node in it: the browser runtime
// imports it too.

/** An inbox: what awaits the reader (the header's menu, the overview). */
export const INBOX_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 9.5 3.8 3.2A1 1 0 0 1 4.8 2.5h6.4a1 1 0 0 1 1 .7L14 9.5V13a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 2 13Zm0 0h3.5l1 1.5h3l1-1.5H14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>'

/** Copy: two sheets (the list of who listens copies an agent's id with it). */
export const COPY_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.5v-.5A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'

/** Done: a check (what was copied). */
export const CHECK_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/** A chat: a speech bubble (a form's chat bar, the bar's unread pill, a chat's row in ☰, the docked chat's bar, a row of the overview). */
export const CHAT_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M3 3h10a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7.5L4.5 14v-2.5H3A1.5 1.5 0 0 1 1.5 10V4.5A1.5 1.5 0 0 1 3 3z"/></svg>'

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

/** Close: an ×, drawn (a toast's dismiss, which closes it). */
export const CLOSE_ICON =
  '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

/** "Awaiting you: 2 things", and where: what the inbox says to a reader who hovers it. */
export const awaitingLabel = (n: number, where = '') =>
  `Awaiting you: ${n === 1 ? '1 question or message' : `${n} questions and messages`}${where}`

/** Maximize: four arrows from the centre to the corners (a chat's bar: it fills the view; unlike the one-arrow ⤢ of a window's full-screen button). */
export const MAXIMIZE_ICON =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5 2.5 2.5M2.5 5.5v-3h3M9.5 6.5l4-4M10.5 2.5h3v3M6.5 9.5l-4 4M2.5 10.5v3h3M9.5 9.5l4 4M13.5 10.5v3h-3"/></svg>'

/** Dock: one arrow to the bottom right corner, where the dock is (a chat's bar), drawn as the maximize icon is. */
export const DOCK_ICON =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l8 8M12 6.5V12H6.5"/></svg>'

/** Fold: a chevron, › folded, turned down unfolded (base.css .wp-window-fold): an open form's or a chat's bar (page/window.ts). */
export const FOLD_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5"/></svg>'

/** A window's "fill the browser window" button: four corner brackets, and the same turned in once it fills it (page/window.ts keeps which shows). */
export const WINDOW_MAXIMIZE_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>'
export const WINDOW_RESTORE_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5"/></svg>'

/** The button that fills the browser window with its window (page/window.ts), as HTML: `key` names the window in the address (`?max=<key>`). */
export const maximizeButton = () =>
  `<button type="button" class="wp-window-button" data-wp-maximize title="Fill the window" aria-label="Fill the window"><span class="wp-window-max">${WINDOW_MAXIMIZE_ICON}</span><span class="wp-window-restore">${WINDOW_RESTORE_ICON}</span></button>`
