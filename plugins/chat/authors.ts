/**
 * Tells which agent wrote each message in a chat, so each shows under its own name and colour.
 *
 * Who wrote an agent's message in a chat. Several agents can talk in one chat, so each shows as
 * itself: under its name, with a colour of its own, and a change of agent starts a new run as a
 * change of side does. The log says who (an event's `by`, the agent's session); the server adds
 * the name it gave itself (`byName`, from `workpad agent name`).
 */
import type { WpEvent } from '@bigmistqke/workpad'

/**
 * How many colours agents are told apart by (style.css, `data-wp-hue`): few enough that each stays
 * distinct and readable on the page in light and dark, enough that two agents rarely share one.
 */
export const HUES = 6

/**
 * An agent's message as the chat names it: its name, else the first four characters of its id,
 * short enough for a header and enough to tell two unnamed agents apart; "agent" when the log
 * doesn't say who wrote it.
 */
export const authorName = (e: Pick<WpEvent, 'by' | 'byName'>): string => e.byName ?? e.by?.slice(0, 4) ?? 'agent'

/**
 * The colour an agent's messages show in, as an index into the chat's hues: from a hash of its id,
 * so the same agent has the same colour in every chat, on every page and after a reload.
 */
export function authorHue(id: string): number {
  // FNV-1a: small, and spreads ids that differ in one character over different hues
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193)
  return (h >>> 0) % HUES
}
