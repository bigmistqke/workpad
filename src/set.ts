// `workpad set`: a block of a page replaced by its name, not by matching its text (`workpad get`
// prints one the same way). The page is
// parsed (so a form shown as an example in a code fence is never touched), and each block it can
// replace is found by the anchor a link would use: a heading's slug for its section (up to the next
// heading of the same or a higher level), `<type>:<name>` for a named block (`form:logger`,
// `chat:notes`, `details:why`, `item:parser`). Everything outside the block stays as it was, byte
// for byte.
import { toString } from 'mdast-util-to-string'
import { parseMarkdown, slug, titleWords, type MdNode } from './pages/markdown.ts'
import { slugText, hashOf } from './anchors.ts'
import { edit } from './migrate.ts'

/** A block `set` can replace: its anchor, what it is, and where it is in the source. */
export interface SourceBlock {
  /** the anchor that names it, without `#`: `form:logger`, `open-questions` */
  id: string
  /** `heading` for a section, else the directive's type (`form`, `chat`, `details`, `item`) */
  kind: string
  from: number
  to: number
}

const start = (n: MdNode): number => n.position.start.offset
const end = (n: MdNode): number => n.position.end.offset

/** Directives that are named even without a name: a form or chat without one is `form`, `chat`. */
const NAMED_BY_TYPE = new Set(['form', 'chat'])

/**
 * The blocks of a page's source, in source order, named as the page's anchors name them: headings
 * (numbered on a repeat, as the page does), and container or leaf directives with a name (its
 * `name` or `id`), a label (its slug), or of a type named by itself (a form or chat without a name).
 * A repeat of a directive's id is numbered (`details:why-1`), as a details' is on the page.
 */
export function blocksOf(source: string): SourceBlock[] {
  const tree = parseMarkdown(source)
  const out: SourceBlock[] = []
  const headings = new Map<string, number>()
  const taken = new Map<string, number>()
  const walk = (parent: MdNode) => {
    const kids = parent.children ?? []
    kids.forEach((node, i) => {
      if (node.type === 'heading' && node.position) {
        // the badges and `:when`s in it aren't its words (titleWords), so they're never its slug
        const id = slug(
          titleWords(node.children ?? [], () => true),
          headings,
        )
        // the section: the heading and what follows it up to the next of the same or a higher level
        let last = node
        for (const next of kids.slice(i + 1)) {
          if (next.type === 'heading' && next.depth <= node.depth) break
          last = next
        }
        if (id && !id.startsWith('wp-')) out.push({ id, kind: 'heading', from: start(node), to: end(last) })
      } else if ((node.type === 'containerDirective' || node.type === 'leafDirective') && node.position) {
        const attrs = (node.attributes ?? {}) as Record<string, string | null | undefined>
        const label =
          node.type === 'containerDirective' && node.children?.[0]?.data?.directiveLabel ? node.children[0] : null
        const labelText = label
          ? slugText(node.name === 'details' ? toString(label as any) : titleWords(label.children ?? [], () => true))
          : ''
        const name = attrs.name || attrs.id || (NAMED_BY_TYPE.has(node.name) ? node.name : labelText)
        if (name) {
          const base = `${node.name}:${name}`
          let id = base
          if (taken.has(base)) {
            let n = taken.get(base)!
            do id = `${base}-${++n}`
            while (taken.has(id))
            taken.set(base, n)
          }
          taken.set(id, 0)
          out.push({ id, kind: node.name, from: start(node), to: end(node) })
        }
      }
      walk(node)
    })
  }
  walk(tree)
  return out
}

/** `name` as a link writes it, or as typed: `#form:logger`, `form:logger`, `form%3Alogger`. */
function normalize(name: string): string {
  let id = name.trim().replace(/^#/, '')
  try {
    id = decodeURIComponent(id)
  } catch {
    /* as written */
  }
  return id
}

/**
 * The block `name` names: its anchor (`form:logger`, `open-questions`), or a block's bare name
 * (`logger` for `form:logger`) when only one block has it. Throws, listing the page's blocks, when
 * none does, or when the bare name fits several.
 */
export function findBlock(source: string, name: string): SourceBlock {
  const blocks = blocksOf(source)
  const id = normalize(name)
  // `#logger` is the anchor as a link writes it: that heading, never the form of that name
  const exact = name.trim().startsWith('#')
  const fits = blocks.filter(b => b.id === id || (!exact && b.id === `${b.kind}:${id}`))
  if (fits.length === 1) return fits[0]
  const list = (bs: SourceBlock[]) => bs.map(b => `  ${hashOf(b.id)}  ${b.kind}`).join('\n')
  if (fits.length > 1)
    throw new Error(`${id} fits ${fits.length} blocks; name one by its anchor, with its #:\n${list(fits)}`)
  throw new Error(
    `no block ${hashOf(id)} on the page${blocks.length ? `; it has:\n${list(blocks)}` : ', nor any other with a name'}`,
  )
}

/** The markdown of the block `name` names, as written in `source` (`workpad get`). */
export function getBlock(source: string, name: string): string {
  const block = findBlock(source, name)
  return source.slice(block.from, block.to)
}

/** `source` with the block `name` names replaced by `markdown` (its trailing blank lines left off). */
export function setBlock(source: string, name: string, markdown: string): string {
  const block = findBlock(source, name)
  return edit(source, [{ from: block.from, to: block.to, text: markdown.replace(/\s+$/, '') }])
}
