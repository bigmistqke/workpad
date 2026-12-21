/** The `workpad anchors` command: lists the anchors of a page's blocks. */
import fs from 'node:fs'
import { hashOf } from '../anchors.ts'
import { fileOf, relFile } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts, positionals, pageIn, serverOf, anchorsAt, loaded } = c

  const { blocksOf, selectBlocks } = await import('../set.ts') // loaded here: see the imports
  // what a page can be linked to: `#<id>` and what it is; with a selector, the blocks that fit
  const [target, selector] = positionals
  if (!target || positionals.length > 2) throw new Error('usage: workpad anchors <page|file> [<selector>] [--json]')
  const { proj, id } = pageIn(target)
  let anchors = await anchorsAt(proj, await serverOf(proj), id)
  const file = fileOf(proj, target)
  const blocks = fs.existsSync(file) ? blocksOf(fs.readFileSync(file, 'utf8')) : []
  if (selector !== undefined) {
    if (!blocks.length && !fs.existsSync(file)) throw new Error(`no file ${relFile(file)} to select blocks in`)
    const chosen = new Set(selectBlocks(fs.readFileSync(file, 'utf8'), selector).blocks.map(b => b.id))
    anchors = anchors.filter(a => chosen.has(a.id))
  }
  if (opts.json) {
    // one object per block, in page order: `anchor` is what `set`, `get` and `remove` take
    const out = anchors.map(a => {
      const block = blocks.find(b => b.id === a.id)
      const name = a.kind === 'heading' ? a.id : a.id.slice(a.kind.length + 1)
      return { anchor: hashOf(a.id), type: a.kind, name, label: a.label, ...(block ? { attrs: block.attrs } : {}) }
    })
    console.log(JSON.stringify(out, null, 2))
    return
  }
  if (!anchors.length) console.error(`workpad: nothing on ${id} has an anchor`)
  for (const a of anchors)
    console.log(`${hashOf(a.id)}  ${a.kind}${a.label !== a.id.slice(a.kind.length + 1) ? `  ${a.label}` : ''}`)
  return
}
