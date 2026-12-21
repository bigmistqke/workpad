/** The `workpad move` command: moves a block of a page. */
import fs from 'node:fs'
import { hashOf } from '../anchors.ts'
import { existingPage, relFile } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, needProject, placeOf, writePage, loaded } = c

  const { findBlock, moveBlock } = await import('../set.ts') // loaded here: see the imports
  // a block to another place on its page, as written: its forms and chats keep their names, and
  // with them their answers
  const [target, name] = positionals
  const place = placeOf()
  if (!target || !name || !place || positionals.length > 2)
    throw new Error(
      'usage: workpad move <page|file> <anchor|form> (--after <anchor> | --before <anchor> | --into <anchor>)',
    )
  const proj = needProject()
  const page = existingPage(proj, target)
  const source = fs.readFileSync(page.file, 'utf8')
  const block = findBlock(source, name)
  const to = findBlock(source, place.anchor)
  const said = await writePage(proj, page, source, moveBlock(source, name, place))
  console.log(`moved ${hashOf(block.id)} ${place.where} ${hashOf(to.id)} in ${relFile(page.file)}${said}`)
  return
}
