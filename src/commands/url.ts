/** The `workpad url` command: prints the URL of a page. */
import { dockQuery, hashOf } from '../anchors.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, positionals, pageIn, serverOf, checkAnchor } = c

  // a link to a page, or to a place on it: from the server's root by default, so it works through
  // whatever address the board is opened at; --full for outside a board (a terminal, a review)
  const target = positionals[0] ?? ''
  const { proj, id } = pageIn(target)
  const base = await serverOf(proj)
  const anchor = positionals.slice(1).join(' ').trim()
  if (anchor) await checkAnchor(proj, base, id, anchor)
  const link = `${base}/${id}${dockQuery(opts.dock)}${anchor ? hashOf(anchor) : ''}`
  console.log(opts.full ? link : link.slice(new URL(base).origin.length))
  return
}
