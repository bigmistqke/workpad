/** The `workpad edit` command: edits an event of the log. */
import { readEvents, editEvent, fromReader } from '../events.ts'
import { usage } from '../plugins.ts'
import { keepImages } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, needProject, eventData, refuseBrokenMessage } = c

  // an agent's own event, changed in place: --data is merged into its data
  const eventId = positionals[0]
  const data = eventData()
  if (!eventId || data === undefined)
    throw new Error(
      "usage: workpad edit <event id> --data <json> | --file <file|-> | --text-file <file|->   (merged into the event's data)",
    )
  const proj = needProject()
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('the data must be a JSON object')
  await keepImages(proj, data as Record<string, unknown>)
  // a chat message's new text is checked as append checks it: refused
  // with problems, the event left as it was
  const before = readEvents(proj.eventsFile).find(e => e.id === eventId)
  const text = (data as Record<string, unknown>).text
  if (before && !fromReader(before) && typeof text === 'string' && text !== before.data.text)
    await refuseBrokenMessage(
      proj,
      before.page,
      before.type,
      text,
      `${before.page}: the message ${eventId}`,
      'it was left as it was',
    )
  // its id, as append prints it: the agent just wrote what changed
  console.log(`edited ${editEvent(proj.eventsFile, eventId, data as Record<string, unknown>).id}`)
  return
}
