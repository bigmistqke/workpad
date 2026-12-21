/** The `workpad events` command: prints events of the log. */
import { read, follow, matches } from '../events.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, needProject, filter } = c

  // the log as it is: every matching event, also the agent's own, and nothing marked received
  const f = filter()
  const log = needProject().eventsFile
  const { events, end } = read(log)
  let list = events.filter(e => matches(e, f))
  if (opts.since) {
    const i = list.findIndex(e => e.id === opts.since)
    const since = opts.since
    list = i >= 0 ? list.slice(i + 1) : list.filter(e => e.ts > since)
  }
  if (opts.last) list = list.slice(-Number(opts.last))
  for (const e of list) console.log(JSON.stringify(e))
  if (opts.follow)
    follow(log, end, e => {
      if (matches(e, f)) console.log(JSON.stringify(e))
    })
  return
}
