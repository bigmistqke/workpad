/** The `workpad trace` command: prints the scroll moves a pad's tabs recorded. */
import { formatTrace, parseDuration, readTrace } from '../trace.ts'
import { pageNow } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, opts, needProject } = c
  const [target] = positionals
  if (!target) throw new Error('usage: workpad trace <pad|file> [--since <duration>] [--json]')
  const proj = needProject()
  const id = pageNow(proj, target)
  let lines = readTrace(proj.wp, id)
  if (opts.since) {
    const ms = parseDuration(opts.since)
    if (ms == null) throw new Error(`--since takes a duration (500ms, 30s, 5m, 1h), not ${JSON.stringify(opts.since)}`)
    const from = Date.now() - ms
    lines = lines.filter(l => l.t >= from)
  }
  if (opts.json) for (const l of lines) console.log(JSON.stringify(l))
  else console.log(formatTrace(lines))
  return
}
