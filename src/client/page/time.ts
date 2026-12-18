/**
 * Writes how long ago something happened ("5m ago") into the page's time elements.
 *
 * How long ago something happened, as the page says it beside it ("5m ago"): written into each
 * `<time data-ts>` as time passes (main.ts), and by what draws one (waiting.ts).
 */

/** `ts` (ms) as the page says it: just now, 40s ago, 5m ago, 2h ago, else its date. */
export function ago(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000)
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return new Date(ts).toLocaleDateString()
}
