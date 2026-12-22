/** The `workpad set` command: changes blocks of a page. */
import fs from 'node:fs'
import { usage } from '../plugins.ts'
import { hashOf } from '../anchors.ts'
import type { Change } from '../set.ts'
import { existingPage, printDiffs, relFile, running } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, positionals, needProject, writePage, readInput, loaded, hearingIn, followPage } = c

  const { blocksOf, selectBlocks, setBlocks, replaceInBlocks, replaceInBlock, setBlock } = await import('../set.ts') // loaded here: see the imports
  // a block of a page replaced by name (a form, a heading's section, a named block), with markdown
  // from a file or standard input, or one text in it replaced: found by parsing the page, never
  // by matching its text. A selector takes every block it fits: one write, all or nothing
  const [target, name, replacement] = positionals
  const replacing = opts.replace !== undefined
  if (!target || !name || replacing === (opts.file !== undefined) || (replacing && replacement === undefined))
    throw new Error(
      "usage: workpad set <page|file> <anchor|selector> (--file <file|-> | --replace '<old>' '<new>') [--all] [--dry-run] [--drop-answers | --keep-answers]",
    )
  const proj = needProject()
  const page = existingPage(proj, target)
  const source = fs.readFileSync(page.file, 'utf8')
  const { blocks, many, type } = selectBlocks(source, name)
  let next: string
  let changes: Change[]
  let summary: string
  if (!many) {
    // one anchor: as it always was, the text must be in the block exactly once
    const block = blocks[0]
    next = replacing
      ? replaceInBlock(source, name, opts.replace!, replacement!)
      : setBlock(source, name, readInput(opts.file!, '--file'))
    const now = blocksOf(next).find(b => b.id === block.id)
    changes = [{ block, before: source.slice(block.from, block.to), after: now ? next.slice(now.from, now.to) : '' }]
    summary = `${replacing ? 'changed' : 'replaced'} ${hashOf(block.id)} (${block.kind === 'heading' ? 'its section' : block.kind})`
  } else if (replacing) {
    const done = replaceInBlocks(source, blocks, opts.replace!, replacement!)
    next = done.source
    changes = done.changes
    summary = `changed ${done.changes.length} of ${done.total} ${type ?? 'block'}s (${done.without} without the text)`
  } else {
    if (blocks.length > 1 && !opts.all)
      throw new Error(
        `${name} fits ${blocks.length} blocks, and --file would put the same content in each:\n${blocks.map(b => `  ${hashOf(b.id)}  ${b.kind}`).join('\n')}\nNothing was written. Add --all if that is meant; \`--replace\` changes the text in each instead`,
      )
    const content = readInput(opts.file!, '--file')
    const done = setBlocks(source, blocks, content)
    next = done.source
    changes = done.changes
    summary = `replaced ${changes.length} ${type ?? 'block'}${changes.length === 1 ? '' : 's'}`
  }
  if (opts['dry-run']) {
    const said = await writePage(proj, page, source, next, true)
    printDiffs(changes)
    console.log(
      `${summary.replace(/^changed/, 'would change').replace(/^replaced/, 'would replace')} in ${relFile(page.file)}${said}; nothing was written`,
    )
    return
  }
  const said = await writePage(proj, page, source, next)
  console.log(`${summary} in ${relFile(page.file)}${said}`)
  // a page nobody follows is followed by who writes it, so the answers to what it wrote reach it
  if (!(await hearingIn(proj)).of(page.id).length) await followPage(proj, await running(proj), page.id)
  return
}
