/** The `workpad add` command: adds a block to a page. */
import fs from 'node:fs'
import { hashOf } from '../anchors.ts'
import { existingPage, relFile } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, positionals, needProject, placeOf, readInput, loaded } = c

  const { addBlock, findBlock } = await import('../set.ts') // loaded here: see the imports
  // markdown put in a page as a block of its own: next to a block, at the end of a container, or
  // at the end of the page
  const [target] = positionals
  if (!target || opts.file === undefined || positionals.length > 1)
    throw new Error(
      'usage: workpad add <page|file> [--after <anchor> | --before <anchor> | --into <anchor>] --file <file|->',
    )
  const proj = needProject()
  const page = existingPage(proj, target)
  const source = fs.readFileSync(page.file, 'utf8')
  const place = placeOf()
  fs.writeFileSync(page.file, addBlock(source, readInput(opts.file, '--file'), place))
  console.log(
    `added ${place ? `${place.where} ${hashOf(findBlock(source, place.anchor).id)}` : 'at the end'} of ${relFile(page.file)}`,
  )
  return
}
