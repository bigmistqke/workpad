/** The `workpad mv` command: moves a page to another id. */
import { pageId } from '../config.ts'
import { follow } from '../events.ts'
import { movePage, movedLine, type Followed } from '../move.ts'
import { projectToken } from '../auth.ts'
import { running } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, needProject, api, whoAmI } = c

  // a page to another id, with everything said on it: its file moves, and the log says so in one
  // event, through which what it holds of the page follows it (src/moves.ts). Through the
  // server when one runs, so who listens on the page goes along and open tabs follow it
  const [fromArg, toArg] = positionals
  if (!fromArg || !toArg || positionals.length > 2) throw new Error('usage: workpad mv <page|file> <new page>')
  const proj = needProject()
  const from = pageId(proj, fromArg)
  const to = pageId(proj, toArg)
  const me = await whoAmI(proj)
  const base = await running(proj)
  let moved: { from: string; to: string; follows: Followed }
  if (base) {
    const res = await fetch(`${base}/api/wp/move`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-workpad-token': projectToken(proj.wp) },
      body: JSON.stringify({ from, to, ...(me ? { agent: me } : {}) }),
    })
    const body = await res.json()
    if (!res.ok) throw new Error(body.error ?? res.statusText)
    moved = body
  } else moved = movePage(proj, from, to, me)
  console.log(movedLine(moved.from, moved.to, moved.follows))
  return
}
