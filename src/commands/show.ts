/** The `workpad show` command: prints the URL of a page and opens its server. */
import { pageId } from '../config.ts'
import { dockQuery, hashOf } from '../anchors.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, positionals, project, ensureServer, checkAnchor, followPage } = c

  if (!positionals[0]) throw new Error('usage: workpad show <page|file> [<anchor>] [--dock <window>]')
  const base = await ensureServer()
  const id = pageId(project, positionals[0])
  const anchor = positionals.slice(1).join(' ').trim()
  if (anchor) await checkAnchor(project!, base, id, anchor)
  console.log(`${base}/${id}${dockQuery(opts.dock)}${anchor ? hashOf(anchor) : ''}`)
  // an agent shows its page: it follows it
  await followPage(project!, base, id)
  return
}
