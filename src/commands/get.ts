/** The `workpad get` command: prints the blocks of a page named by anchors. */
import fs from 'node:fs'
import { read } from '../events.ts'
import { existingPage } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { io, positionals, needProject, loaded } = c

  const { getBlocks, selectBlocks } = await import('../set.ts') // loaded here: see the imports
  // a page's markdown, or one block of it by name (a form, a heading's section, a named block), or
  // every block a selector fits, as written: to read a part of a page without its file, before
  // `set` replaces it
  const [target, name] = positionals
  if (!target) throw new Error('usage: workpad get <page|file> [<anchor|selector>]')
  const { file } = existingPage(needProject(), target)
  const source = fs.readFileSync(file, 'utf8')
  io.stdout.write(name ? `${getBlocks(source, selectBlocks(source, name).blocks)}\n` : source)
  return
}
