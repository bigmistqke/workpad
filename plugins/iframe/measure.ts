/**
 * How tall a document is: what the frame showing it needs to show all of it.
 *
 * Shared by the page, measuring a frame it can look into (client.ts), and the script a sketch says
 * its height with (index.ts, as this function's source), so the two measure alike.
 */

/** The message a sketch sends its page: `{ type, height }`. */
export const HEIGHT_MESSAGE = 'workpad:height'
/** What the page sends a sketch to have it say its height again. */
export const MEASURE_MESSAGE = 'workpad:measure'

/**
 * The document's height: its `html` box (which holds the body's margins), or the body's content where
 * it runs out of the body (a body of a set height). Not the scrolling height of the document, which is
 * never less than the frame's, so a frame could grow but never shrink to what it shows.
 */
export function contentHeight(doc: Document): number {
  const html = doc.documentElement.getBoundingClientRect().height
  const body = doc.body
  if (!body) return html
  const style = doc.defaultView!.getComputedStyle(body)
  return Math.max(html, parseFloat(style.marginTop) + body.scrollHeight + parseFloat(style.marginBottom))
}
