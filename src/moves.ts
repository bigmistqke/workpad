/**
 * Reads the log through a page's moves, so what happened on a page follows it to its new id.
 *
 * A page moved (`workpad mv <from> <to>`): its file goes to its new id, and one event says so,
 * `workpad:moved` on the new id with `{ from }`. The log only grows: nothing in it is rewritten.
 * What happened on the page before follows it because the log is read through its moves, in one
 * place (events.ts, `read`): each event is given its page as it is now.
 *
 * The rule, by position in the log:
 *   - an event names its page as it was when it was written; a move from that id later in the log
 *     takes it along to the new id (and a move from there later on, further: a → b → c)
 *   - an event written after the move with the old id belongs to the old id: a page made there
 *     again is a new page, with nothing of the moved one's
 *   - written for an id with no page that a page was moved away from, an event is given the moved
 *     page's id as it is appended (appendEvent): an agent, or a tab, that still knows the old id
 *     reaches the page that moved, not nobody
 * So the meaning of an event never depends on what is on disk when it is read, only on where it
 * stands in the log; and a cycle (a → b, then b → a) is no loop, each move applies once, in order.
 */
import type { WpEvent } from './define.ts'

/** The type of the event a move appends: on the page's new id, `{ from }` its old one. */
export const MOVED = 'workpad:moved'

/** The type of the event that ends a subscription (status.ts): it names its page in its data. */
const UNSUBSCRIBE = 'workpad:unsubscribe'

/** Is `e` a page's move, from an id to another? */
const isMove = (e: WpEvent): e is WpEvent & { data: { from: string } } =>
  e.type === MOVED && typeof e.data?.from === 'string' && !!e.data.from && !!e.page && e.data.from !== e.page

/**
 * The events with each page as it is now: an event's page followed through the moves after it in
 * the log (see above). The log as it is read, raw: run once, where it is read (events.ts, `read`),
 * never over events that went through it already, since a page's current id may be one a move
 * before it named. An unsubscribe's page (in its data) follows too. Events nothing moved are the
 * same objects.
 */
export function followMoves(events: WpEvent[]): WpEvent[] {
  if (!events.some(isMove)) return events
  const out = events.slice()
  // walked from the end: `now` maps an id, at this place in the log, to the id it has at the end
  const now = new Map<string, string>()
  const at = (id: string) => now.get(id) ?? id
  for (let i = out.length - 1; i >= 0; i--) {
    const e = out[i]!
    const page = at(e.page)
    const unsub = e.type === UNSUBSCRIBE && typeof e.data?.page === 'string' ? at(e.data.page) : null
    if (page !== e.page || (unsub !== null && unsub !== e.data.page))
      out[i] = { ...e, page, ...(unsub !== null ? { data: { ...e.data, page: unsub } } : {}) }
    // before this move, its old id was the page that ends up where its new id does
    if (isMove(e)) now.set(e.data.from, page)
  }
  return out
}

/**
 * Where the page that was at `id` is now: the id the last move away from `id` led to, followed to
 * the end (a → b → c: c). Null when no page moved away from `id`, or when it came back to `id`. Of
 * the events as `read` gives them (each move on its page as it is now).
 */
export function movedTo(events: WpEvent[], id: string): string | null {
  const last = events.findLast(e => isMove(e) && e.data.from === id)
  return last && last.page !== id ? last.page : null
}

/**
 * The page an id named now means: the page at `id` when there is one (`exists`), else where the page
 * moved away from it went (movedTo), else `id` as it is. What a command is given (an old address,
 * an id an agent remembers) reaches the page that moved; a page made again at the old id is that page.
 */
export function currentId(events: WpEvent[], id: string, exists: (id: string) => boolean): string {
  if (!id || exists(id)) return id
  return movedTo(events, id) ?? id
}

/** A filter's page after `e`: the new id when `e` moved the page it names, else the same. */
export const afterMove = (e: WpEvent, page: string): string => (isMove(e) && e.data.from === page ? e.page : page)
