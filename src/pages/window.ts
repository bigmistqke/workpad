/**
 * Draws the window around a block: its header, buttons and fill-the-browser button.
 *
 * A window around a block: a header with its label (or an address), the buttons other plugins offer
 * on it (`.wp-window-buttons`: src/client/page/window-buttons.ts), a button that opens what it
 * shows on its own (an address, an image), and one that fills the browser window with it (the page
 * does that: src/client/page/window.ts; the same button, or Esc, puts it back). The iframe block
 * is one around a page, `:::window` one around any markdown; any block can draw one.
 */
import { html, raw, type Html } from '../html.ts'

// the header's buttons, as icons
const svg = (d: string) =>
  raw(
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`,
  )
const OPEN = svg(
  '<path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>',
)
const MAXIMIZE = svg('<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>')
const RESTORE = svg('<path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5"/>')

/**
 * A block's `height` as CSS reads it: a bare number in px, or a length in px, em, rem, vh, svh, dvh
 * or lvh; anything else is none. The window, the iframe, the tabs, the columns and the chat read
 * their `height` with it, so a length means the same on every block.
 */
export function cssLength(value: string | undefined): string | undefined {
  const v = value?.trim()
  if (v && /^\d+(\.\d+)?$/.test(v)) return `${v}px`
  if (v && /^\d+(\.\d+)?(px|em|rem|vh|svh|dvh|lvh)$/.test(v)) return v
  return undefined
}

export interface WindowOptions {
  /** what the window shows, as HTML */
  body: Html | string
  /** its label, as HTML (a block's label); without one, the header shows `address` */
  label?: Html | string | null
  /** what it shows on its own: an address, an image's; the ↗ button opens it, and hovering the label shows it */
  open?: string | null
  /** wider than the text column */
  wide?: boolean
  /** a height for its body (a CSS length): a box that shares it with what it holds (base.css), text at its size and pictures, frames, diagrams and chats taking the rest */
  height?: string
  /** a class for the window itself, for a block's styles and browser code to find it by */
  className?: string
  /** more in the header, after the label: a block's own controls (the tabs' ‹ › ) */
  controls?: Html | string
}

/** A window around a block's HTML: see the top of this file. */
export function windowFrame({
  body,
  label = null,
  open = null,
  wide = false,
  height,
  className = '',
  controls = '',
}: WindowOptions): Html {
  const name =
    label != null && String(label) !== ''
      ? html`<span class="wp-window-title">${raw(String(label))}</span>`
      : open
        ? html`<span class="wp-window-address">${open}</span>`
        : html``
  const header = html`<div class="wp-window-bar">
    <span class="wp-window-name" ${open ? html` title="${open}"` : ''}>${name}</span>
    ${raw(String(controls))}
    <span class="wp-window-buttons"></span>
    ${open && html`<a class="wp-window-button" href="${open}" target="_blank" rel="noopener" title="Open on its own" aria-label="Open on its own">${OPEN}</a>`}
    <button
      type="button"
      class="wp-window-button"
      data-wp-maximize
      title="Fill the window"
      aria-label="Fill the window"
    >
      <span class="wp-window-max">${MAXIMIZE}</span><span class="wp-window-restore">${RESTORE}</span>
    </button>
  </div>`
  return html`<div class="wp-window${wide && raw(' wp-wide')}${className && raw(' ' + className)}">
    ${header}
    <div class="wp-window-body" ${height ? html` data-wp-shares style="height: ${height}"` : ''}>${raw(String(body))}</div>
  </div>`
}
