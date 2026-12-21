/** The `workpad prune` command: drops old events from the log. */
import { pruneEvents } from '../events.ts'
import { pageNow } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, positionals, needProject, tellRemoved } = c

  // a page's events, gone from the log, the page kept: all of them (it starts over), or one type,
  // or one event
  const target = positionals[0]
  if (!target) throw new Error('usage: workpad prune <page|file> [--type <type>] [--id <event id>]')
  const proj = needProject()
  const id = pageNow(proj, target)
  const gone = pruneEvents(
    proj.eventsFile,
    id,
    e => (!opts.type || e.type === opts.type) && (!opts.id || e.id === opts.id),
  )
  await tellRemoved(proj, gone)
  const removed = gone.length
  const which = [opts.type && `of type ${opts.type}`, opts.id && `with id ${opts.id}`].filter(Boolean).join(', ')
  console.log(
    `pruned ${removed} event${removed === 1 ? '' : 's'} of ${id}${which ? ` (${which})` : ''} from the log; the page stays`,
  )
  return
}
