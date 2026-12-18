/** Labelled parts of a line (a time, a path, links, a count) as HTML, laid out by CSS with no separator between them. */
import { html, type Html } from './html.ts'

/**
 * One part of a line: its value (text, or HTML such as a `<code>` or a link), and a label when the
 * value needs one ("edited", "config"). A part that may be cut to make the line fit (a path)
 * `shrinks`; the others stay whole.
 */
export interface Part {
  label?: string
  value: Html | string
  shrinks?: boolean
}

/** A task's count as it is said everywhere it is drawn: `287 / 1,413`, room around the slash, thousands separated. */
export const countText = (n: number, total: number) => `${n.toLocaleString('en-US')} / ${total.toLocaleString('en-US')}`

/** A small count or state as a chip; `tone` colours it (`warn`: past its time). */
export const chip = (text: string, tone?: 'warn') => html`<span class="wp-chip" ${tone ? html`data-tone="${tone}"` : ''}>${text}</span>`

/**
 * Parts side by side, a missing one (`false`, `null`) simply absent: no separator is drawn or written
 * between them, each is laid out by its role (`.wp-parts` in base.css). Every part labelled: a
 * description list; else spans, a label in front of its value. `line` keeps them on one line, the
 * part that `shrinks` cut with an ellipsis.
 */
export function parts(items: (Part | false | null | undefined)[], opts: { line?: boolean } = {}): Html {
  const list = items.filter((p): p is Part => !!p)
  if (!list.length) return html``
  const line = opts.line ? html` data-line` : ''
  const shrinks = (p: Part) => (p.shrinks ? html` data-shrinks` : '')
  if (list.every(p => p.label != null))
    return html`<dl class="wp-parts"${line}>${list.map(
      p => html`<div class="wp-part"${shrinks(p)}><dt>${p.label}</dt><dd>${p.value}</dd></div>`,
    )}</dl>`
  return html`<div class="wp-parts"${line}>${list.map(
    p =>
      html`<span class="wp-part"${shrinks(p)}>${p.label != null && html`<span class="wp-part-label">${p.label}</span>`}<span class="wp-part-value">${p.value}</span></span>`,
  )}</div>`
}
