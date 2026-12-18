/**
 * Tells where each of the reader's events for an agent went: received, handled, or late.
 *
 * Where each of the reader's events for an agent went (Api.delivery): a form's answer, a chat
 * message, a comment. One rule for all of them (deliveryOf in status.ts), from the log's marks and
 * who listens on the page, kept up to date as those change and as an answer waits long enough to be
 * late. What the page draws of it (a line beside what was sent, a count in the corner) is the page's
 * and the plugins'.
 */
import type { Delivery, Listener, Reactive, WpEvent } from '../define'
import { NOT_RECEIVED_AFTER, deliveryOf, fromReader, isQuestionName } from '../status.ts'
import { reactive } from './reactive'

const same = (a: ReadonlyMap<string, Delivery>, b: ReadonlyMap<string, Delivery>) =>
  a.size === b.size && [...a].every(([id, d]) => b.get(id)?.text === d.text)

/**
 * The delivery of each of the reader's events for an agent among `events`: a form's answer (a type
 * without a colon) and the plugins' types in `handedOut`.
 */
export function trackDelivery(
  events: Reactive<WpEvent[]>,
  listeners: Reactive<Listener[]>,
  handedOut: ReadonlySet<string>,
): Reactive<ReadonlyMap<string, Delivery>> {
  const forAgent = (e: WpEvent) => fromReader(e) && (isQuestionName(e.type) || handedOut.has(e.type))
  let current: ReadonlyMap<string, Delivery> = new Map()
  let timer: ReturnType<typeof setTimeout> | undefined
  const value = reactive(() => current)
  const update = () => {
    const now = Date.now()
    const listening = listeners()
    const next = new Map<string, Delivery>()
    // when the next answer waiting turns late, to look again then
    let soonest = Infinity
    for (const e of events()) {
      if (!forAgent(e)) continue
      const d = deliveryOf(e, listening, now)
      next.set(e.id, d)
      if (d.state === 'waiting' || d.state === 'unfollowed')
        soonest = Math.min(soonest, Date.parse(e.ts) + NOT_RECEIVED_AFTER - now)
    }
    clearTimeout(timer)
    if (soonest < Infinity) timer = setTimeout(update, Math.max(0, soonest) + 50)
    if (same(current, next)) return
    current = next
    value.notify()
  }
  events.on(update)
  listeners.on(update)
  update()
  return value
}
