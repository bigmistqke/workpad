/**
 * Tells where each of the reader's events for an agent went.
 *
 * Where each of the reader's events for an agent went (Api.delivery): a form's answer, a chat
 * message, a comment. One rule for all of them (deliveryOf in status.ts), from the log's marks and
 * who listens on the page, kept up to date as those change and as an answer waits long enough to be
 * late. What the page draws of it (a line beside what was sent, a count in the corner) is the page's
 * and the plugins'.
 */
import type { Delivery, Follower, Listener, Reactive, WpEvent } from '../define'
import { NOT_RECEIVED_AFTER, deliveryOf, fromReader, isQuestionName } from '../status.ts'
import { reactive } from './reactive'

const same = (a: ReadonlyMap<string, Delivery>, b: ReadonlyMap<string, Delivery>) =>
  a.size === b.size && [...a].every(([id, d]) => b.get(id)?.text === d.text)

/**
 * The delivery of each of the reader's events for an agent among `events`: a form's answer (a type
 * without a colon) and the plugins' types in `handedOut`. Whether it reaches the page's agent is by
 * who listens (`listeners`) and who follows the page (`followers`).
 */
export function trackDelivery(
  events: Reactive<WpEvent[]>,
  listeners: Reactive<Listener[]>,
  followers: Reactive<Follower[]>,
  handedOut: ReadonlySet<string>,
): Reactive<ReadonlyMap<string, Delivery>> {
  const forAgent = (e: WpEvent) => fromReader(e) && (isQuestionName(e.type) || handedOut.has(e.type))
  let current: ReadonlyMap<string, Delivery> = new Map()
  let timer: ReturnType<typeof setTimeout> | undefined
  const value = reactive(() => current)
  const update = () => {
    const now = Date.now()
    const listening = listeners()
    const following = followers()
    const options = {
      followers: following.map(f => f.agent),
      names: new Map(following.flatMap(f => (f.name ? [[f.agent, f.name] as const] : []))),
    }
    const next = new Map<string, Delivery>()
    // when the next answer waiting turns late, to look again then
    let soonest = Infinity
    for (const e of events()) {
      if (!forAgent(e)) continue
      const d = deliveryOf(e, listening, now, options)
      next.set(e.id, d)
      if (d.state === 'not-received' || d.state === 'unfollowed')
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
  followers.on(update)
  update()
  return value
}
