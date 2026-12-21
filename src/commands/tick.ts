/** The `workpad tick` command: ticks or unticks a step of a page. */
import fs from 'node:fs'
import { hashOf } from '../anchors.ts'
import { existingPage, relFile } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, positionals, needProject, loaded } = c

  const { tickStep } = await import('../set.ts') // loaded here: see the imports
  // a step's box ticked (`[x]`), or with --untick turned back (`[ ]`): the page's markdown and
  // nothing else, no event. Never a form's choice, which is the reader's
  const [target, name] = positionals
  if (!target || !name || positionals.length > 2) throw new Error('usage: workpad tick <page|file> <anchor> [--untick]')
  const page = existingPage(needProject(), target)
  const source = fs.readFileSync(page.file, 'utf8')
  const done = tickStep(source, name, !opts.untick)
  const what = opts.untick ? 'unticked' : 'ticked'
  if (!done.changed) {
    console.log(`${hashOf(done.block.id)} is ${what} already in ${relFile(page.file)}; nothing was written`)
    return
  }
  fs.writeFileSync(page.file, done.source)
  console.log(`${what} ${hashOf(done.block.id)} in ${relFile(page.file)}`)
  return
}
