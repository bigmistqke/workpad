/** The `workpad remove` command: removes blocks from a page. */
import fs from 'node:fs'
import { hashOf } from '../anchors.ts'
import { existingPage, printDiffs, relFile } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, positionals, needProject, writePage, loaded } = c

  const { selectBlocks, removeBlocks } = await import('../set.ts') // loaded here: see the imports
  // blocks taken off a page (one by name, or every one a selector fits); what the log holds of
  // their forms and chats is said for, once, for the lot
  const [target, name] = positionals
  if (!target || !name || positionals.length > 2)
    throw new Error('usage: workpad remove <page|file> <anchor|selector> [--dry-run] [--drop-answers | --keep-answers]')
  const proj = needProject()
  const page = existingPage(proj, target)
  const source = fs.readFileSync(page.file, 'utf8')
  const { blocks, type } = selectBlocks(source, name)
  const { source: next, changes } = removeBlocks(source, blocks)
  const what =
    changes.length === 1
      ? `${hashOf(changes[0].block.id)} (${changes[0].block.kind === 'heading' ? 'its section' : changes[0].block.kind})`
      : `${changes.length} ${type ?? 'block'}s`
  if (opts['dry-run']) {
    const said = await writePage(proj, page, source, next, true)
    printDiffs(changes)
    console.log(`would remove ${what} from ${relFile(page.file)}${said}; nothing was written`)
    return
  }
  const said = await writePage(proj, page, source, next)
  console.log(`removed ${what} from ${relFile(page.file)}${said}`)
  return
}
