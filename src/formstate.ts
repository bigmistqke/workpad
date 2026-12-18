/**
 * Lets an agent settle, hold or release a page's questions without answering them.
 *
 * What an agent changes of where a page's questions stand, without answering them: settle (answered
 * elsewhere), hold (waits on something else, with a reason) and release (open again). Each is an event
 * of the agent's in the log (SETTLE, HOLD, RELEASE in status.ts), checked against the page's status
 * first. One definition for the command line (`workpad settle`, `hold`, `release`) and the
 * server's API (POST /api/wp/forms/settle, /hold, /release), so the two refuse the same things.
 */
import type { PageStatus, WpEvent } from './define.ts'
import { appendEvent } from './events.ts'
import { HOLD, RELEASE, SETTLE } from './status.ts'

/** A refusal: what was asked can't be done as asked. `status` is for the API's answer. */
export class FormStateError extends Error {
  status = 400
}

/** Are these questions of the page? Else a refusal that says which are. */
function check(p: PageStatus, names: string[]) {
  if (!names.length)
    throw new FormStateError(`name the forms: the questions on ${p.page} are ${p.asks.join(', ') || 'none'}`)
  for (const name of names)
    if (!p.asks.includes(name))
      throw new FormStateError(`no form ${name} on ${p.page}: its questions are ${p.asks.join(', ') || 'none'}`)
}

const stateOf = (p: PageStatus, name: string) => p.questions.find(q => q.name === name)?.state

export interface Settled {
  /** the event appended, or null when nothing was settled */
  event: WpEvent | null
  forms: string[]
  /** the forms named that weren't settled, with why: an answer in stays to see to */
  skipped: { name: string; state: string }[]
}

/**
 * Settle questions (`workpad settle`, `append --settles`): those named, or every open and held one (`all`). Only what
 * waits for the reader, or is held, settles: an answer in stays the agent's to see to.
 */
export function settleForms(
  file: string,
  p: PageStatus,
  named: string[] | 'all',
  by: string | null,
  /** the chat message that settled them (`workpad append --settles`), which the page links to */
  message?: string,
): Settled {
  const unsettled = (name: string) => p.open.includes(name) || p.held.some(h => h.name === name)
  if (named !== 'all') check(p, named)
  const forms = named === 'all' ? [...p.open, ...p.held.map(h => h.name)] : named.filter(unsettled)
  const skipped =
    named === 'all' ? [] : named.filter(n => !unsettled(n)).map(name => ({ name, state: stateOf(p, name) ?? '' }))
  const event = forms.length ? appendEvent(file, { page: p.page, type: SETTLE, data: message ? { forms, message } : { forms } }, 'cli', by) : null
  return { event, forms, skipped }
}

/**
 * Hold questions, with a reason (`workpad hold`): those that wait for the reader (or are held
 * already: the new reason replaces the old). Until released, or answered after all, each is held.
 */
export function holdForms(file: string, p: PageStatus, names: string[], reason: string, by: string | null): WpEvent {
  check(p, names)
  if (!reason.trim()) throw new FormStateError('say why it is held: what it waits for ("waits for !2145")')
  const answered = names.filter(n => !p.open.includes(n) && !p.held.some(h => h.name === n))
  if (answered.length)
    throw new FormStateError(
      `only a question that waits for the reader is held: ${answered.map(n => `${n} is ${stateOf(p, n)}`).join(', ')}`,
    )
  return appendEvent(file, { page: p.page, type: HOLD, data: { forms: names, reason: reason.trim() } }, 'cli', by)
}

/** Release held questions (`workpad release`): open again, or as their answers say. */
export function releaseForms(file: string, p: PageStatus, names: string[], by: string | null): WpEvent {
  check(p, names)
  const free = names.filter(n => !p.held.some(h => h.name === n))
  if (free.length)
    throw new FormStateError(
      `${free.join(', ')} ${free.length > 1 ? "aren't" : "isn't"} held on ${p.page}${p.held.length ? `: held are ${p.held.map(h => h.name).join(', ')}` : ''}`,
    )
  return appendEvent(file, { page: p.page, type: RELEASE, data: { forms: names } }, 'cli', by)
}
