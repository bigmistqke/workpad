/**
 * Changes the blocks of a page by name, without patching its file.
 *
 * `workpad set`: a block of a page replaced by its name, not by matching its text (`workpad get`
 * prints one the same way; `add`, `remove` and `move` put one in, take one out and move one, so an
 * agent changes a page without ever patching its file). The page is
 * parsed (so a form shown as an example in a code fence is never touched), and each block it can
 * replace is found by the anchor a link would use: a heading's slug for its section (up to the next
 * heading of the same or a higher level), `<type>:<name>` for a named block (`form:logger`,
 * `chat:notes`, `details:why`, `item:parser`), `step:<title slug>` for a step of a timeline written
 * as a list (`step:baseline`; `workpad tick` flips its box). Everything outside the block stays as it was, byte
 * for byte.
 */
import { toString } from 'mdast-util-to-string'
import { htmlTakesVersion, listSteps, pageAsks, parseMarkdown, slug, stepSlug, titleWords, type MdNode } from './pages/markdown.ts'
import { slugText, hashOf } from './anchors.ts'
import { hasAttrs, isWord, matches, parseSelector, SELECTOR_FORMS, type Selector } from './selector.ts'
import {
  CHAT_MESSAGE,
  fromReader,
  HANDLED,
  HOLD,
  READER_SETTLE,
  RECEIVED,
  RELEASE,
  REOPEN,
  SETTLE,
} from './status.ts'
import type { WpEvent } from './define.ts'

interface Edit {
  from: number
  to: number
  text: string
}

/** `source` with the edits made (they don't overlap). */
function edit(source: string, edits: Edit[]): string {
  let out = source
  for (const e of [...edits].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to)
  return out
}

/** A block `set` can replace: its anchor, what it is, and where it is in the source. */
export interface SourceBlock {
  /** the anchor that names it, without `#`: `form:logger`, `open-questions` */
  id: string
  /** `heading` for a section, else the directive's type (`form`, `chat`, `details`, `item`) */
  kind: string
  /** a container directive (`:::grid` … `:::`), which can take blocks into it (`workpad add --into`) */
  container: boolean
  /** the anchor's name: what follows `<type>:` (`logger` for `form:logger`), a heading's slug */
  name: string
  /** the attributes as written (`{name=logger parked}`: a flag is ''), with `name` as the anchor's name */
  attrs: Record<string, string>
  from: number
  to: number
  /** a step's box: true `[x]`, false `[ ]`, null without one */
  checked?: boolean | null
  /** a step: its title's slug, unnumbered (`baseline` for `step:baseline-1`) */
  slug?: string
  /** a step: whether its list has blank lines between its items, which a step put next to it keeps */
  spread?: boolean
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
  return blocksIn(parseMarkdown(source))
}

/** blocksOf of a source parsed already. */
function blocksIn(tree: MdNode): SourceBlock[] {
  const out: SourceBlock[] = []
  const headings = new Map<string, number>()
  const taken = new Map<string, number>()
  /** `<type>:<name>`, numbered on a repeat (`details:why-1`), as the page numbers it */
  const numbered = (base: string) => {
    let id = base
    if (taken.has(base)) {
      let n = taken.get(base)!
      do id = `${base}-${++n}`
      while (taken.has(id))
      taken.set(base, n)
    }
    taken.set(id, 0)
    return id
  }
  // the list items that are a timeline's steps, and whether the list each is in is spread
  const steps = new Set<MdNode>()
  const spread = new Map<MdNode, boolean>()
  const walk = (parent: MdNode) => {
    const kids = parent.children ?? []
    if (parent.type === 'containerDirective' && parent.name === 'timeline') for (const s of listSteps(kids)) steps.add(s)
    if (parent.type === 'list') for (const k of kids) spread.set(k, !!parent.spread)
    kids.forEach((node, i) => {
      if (node.type === 'listItem' && steps.has(node) && node.position) {
        const name = stepSlug(node)
        if (name) {
          const id = numbered(`step:${name}`)
          out.push({
            id,
            kind: 'step',
            container: false,
            name: id.slice(5),
            attrs: { name: id.slice(5) },
            from: start(node),
            to: end(node),
            checked: node.checked ?? null,
            slug: name,
            spread: spread.get(node) ?? false,
          })
        }
      } else if (node.type === 'heading' && node.position) {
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
        if (id && !id.startsWith('wp-'))
          out.push({ id, kind: 'heading', container: false, name: id, attrs: { name: id }, from: start(node), to: end(last) })
      } else if ((node.type === 'containerDirective' || node.type === 'leafDirective') && node.position) {
        const attrs = (node.attributes ?? {}) as Record<string, string | null | undefined>
        const label =
          node.type === 'containerDirective' && node.children?.[0]?.data?.directiveLabel ? node.children[0] : null
        const labelText = label
          ? slugText(node.name === 'details' ? toString(label as any) : titleWords(label.children ?? [], () => true))
          : ''
        const name = attrs.name || attrs.id || (NAMED_BY_TYPE.has(node.name) ? node.name : labelText)
        if (name) {
          const id = numbered(`${node.name}:${name}`)
          const written = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, v ?? '']))
          out.push({
            id,
            kind: node.name,
            container: node.type === 'containerDirective',
            name: id.slice(node.name.length + 1),
            attrs: { ...written, name: id.slice(node.name.length + 1) },
            from: start(node),
            to: end(node),
          })
        }
      }
      walk(node)
    })
  }
  walk(tree)
  return out
}

/**
 * The version of each top-level block of a page's source, in order (null for what shows nothing: a
 * definition, a comment, the closing tags of an element opened in a block before): `<anchor>@<hash>`, its anchor what names it (a heading's slug, a named
 * block's `<type>:<name>`, as blocksOf names them), else the heading of the section it is in ('' before
 * any), and a short hash of its markdown as written. A block changed is a new version; one only moved
 * is not. What the reader has seen of a page is its versions they flagged `seen` (status.ts), and the
 * page marks each top-level element with its version (`data-wp-version`).
 */
export function versionsOf(source: string): (string | null)[] {
  const tree = parseMarkdown(source)
  const named = new Map(blocksIn(tree).map(b => [b.from, b.id]))
  let section = ''
  return (tree.children ?? []).map(node => {
    if (!node.position || node.type === 'definition') return null
    const text = source.slice(start(node), end(node))
    // HTML that starts with no element (a comment, the end of one opened before) shows nothing to mark
    if (node.type === 'html' && !htmlTakesVersion(text)) return null
    const own = named.get(start(node))
    if (node.type === 'heading' && own) section = own
    return `${own ?? section}@${shortHash(text)}`
  })
}

/** FNV-1a of `text`, six hex digits: enough to tell one version of a block from another. */
function shortHash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 6)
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

/** The blocks a command works on: one (an anchor, a bare name) or many (a selector). */
export interface Selection {
  blocks: SourceBlock[]
  /** from a selector (a type, or attributes): many may match, and none is an error all the same */
  many: boolean
  /** the type every match has, when the selector names it: `form` for `form[name^=a]` */
  type?: string
}

/**
 * The blocks `text` selects (src/selector.ts): an anchor or bare name as findBlock takes it, one
 * block; a type (`form`: a bare word that is the type of some block on the page, which then goes
 * before a block of that name: say `#form` or `form:form` for that one) or a type with attributes
 * (`form[name^=start-]`), every block that fits, in page order. Throws, listing the page's blocks,
 * when none does; throws the accepted forms when a selector doesn't parse.
 */
export function selectBlocks(source: string, text: string): Selection {
  const t = text.trim()
  const blocks = blocksOf(source)
  let sel: Selector | undefined
  if (hasAttrs(t)) sel = parseSelector(t)
  else if (isWord(t) && blocks.some(b => b.kind === t.toLowerCase())) sel = { type: t.toLowerCase(), tests: [] }
  if (!sel) return { blocks: [findBlock(source, text)], many: false }
  const fits = blocks.filter(b => matches(sel!, b.kind, b.attrs))
  if (!fits.length) {
    const list = blocks.map(b => `  ${hashOf(b.id)}  ${b.kind}`).join('\n')
    throw new Error(`no block on the page fits ${JSON.stringify(t)}${blocks.length ? `; it has:\n${list}` : ''}\n${SELECTOR_FORMS}`)
  }
  return { blocks: fits, many: true, type: sel.type }
}

/** What a command would change in a block: its text before and after (`--dry-run` shows them). */
export interface Change {
  block: SourceBlock
  before: string
  after: string
}

/** The blocks that aren't inside another of them: a match inside a match is part of it, and changed with it. */
const outermost = (blocks: SourceBlock[]): SourceBlock[] =>
  blocks.filter(b => !blocks.some(o => o !== b && o.from <= b.from && b.to <= o.to && (o.from < b.from || b.to < o.to)))

/** The markdown of the block `name` names, as written in `source` (`workpad get`). */
export function getBlock(source: string, name: string): string {
  const block = findBlock(source, name)
  return source.slice(block.from, block.to)
}

/** `source` with the block `name` names replaced by `markdown` (its trailing blank lines left off). */
export function setBlock(source: string, name: string, markdown: string): string {
  const block = findBlock(source, name)
  return edit(source, [{ from: block.from, to: block.to, text: inPlace(source, block, markdown.replace(/\s+$/, '')) }])
}

/**
 * What goes before a list item's marker on its line: its indent, a quote's `>`; null when something
 * else is (an item on another item's line, `- - [ ] x`).
 */
function prefixOf(source: string, block: SourceBlock): string | null {
  const prefix = source.slice(source.lastIndexOf('\n', block.from - 1) + 1, block.from)
  return /^[ \t>]*$/.test(prefix) ? prefix : null
}

/**
 * `text`, a list item written from column 0 (or from `from`, where it was), with its lines after the
 * first written from `to`: a step put in a list at another depth, or in a quote, stays in it.
 */
function reindent(text: string, from: string, to: string): string {
  return text
    .split('\n')
    .map((line, i) => {
      if (i === 0) return line
      const own = line.startsWith(from)
        ? line.slice(from.length)
        : line.startsWith(from.trimEnd())
          ? line.slice(from.trimEnd().length)
          : line
      return own.trim() ? to + own : to.trimEnd()
    })
    .join('\n')
}

/** Markdown to put where `block` is, as written there: a step's lines after the first at its depth. */
function inPlace(source: string, block: SourceBlock, text: string): string {
  if (block.kind !== 'step') return text
  const prefix = prefixOf(source, block)
  return prefix ? reindent(text, '', prefix) : text
}

/** `source` with the text `old` in the block `name` names replaced by `text`: `old` must be in it exactly once. */
export function replaceInBlock(source: string, name: string, old: string, text: string): string {
  const block = findBlock(source, name)
  if (!old) throw new Error('--replace needs the text to replace')
  const inside = source.slice(block.from, block.to)
  const times = inside.split(old).length - 1
  if (times !== 1)
    throw new Error(
      `${hashOf(block.id)} has the text to replace ${times === 0 ? 'nowhere' : `${times} times`}: it must be in the block exactly once; ${times === 0 ? '`workpad get` prints the block as written' : 'give more of the text around it'}`,
    )
  const at = block.from + inside.indexOf(old)
  return edit(source, [{ from: at, to: at + old.length, text }])
}

/** `source` with every one of `blocks` replaced by `markdown`, and what changed in each. */
export function setBlocks(source: string, blocks: SourceBlock[], markdown: string): { source: string; changes: Change[] } {
  const text = markdown.replace(/\s+$/, '')
  const hit = outermost(blocks)
  return {
    source: edit(source, hit.map(b => ({ from: b.from, to: b.to, text: inPlace(source, b, text) }))),
    changes: hit.map(b => ({ block: b, before: source.slice(b.from, b.to), after: inPlace(source, b, text) })),
  }
}

/**
 * `source` with `old` replaced by `text` in each of `blocks`. A block without `old` is left alone
 * and counted (`without`); one with it more than once throws, as in one block, and nothing changes.
 */
export function replaceInBlocks(
  source: string,
  blocks: SourceBlock[],
  old: string,
  text: string,
): { source: string; changes: Change[]; without: number; total: number } {
  if (!old) throw new Error('--replace needs the text to replace')
  const hit = outermost(blocks)
  const edits = []
  const changes: Change[] = []
  for (const b of hit) {
    const inside = source.slice(b.from, b.to)
    const times = inside.split(old).length - 1
    if (times > 1)
      throw new Error(`${hashOf(b.id)} has the text to replace ${times} times: it must be in a block at most once; give more of the text around it. Nothing was written`)
    if (!times) continue
    const at = inside.indexOf(old)
    edits.push({ from: b.from + at, to: b.from + at + old.length, text })
    changes.push({ block: b, before: inside, after: inside.slice(0, at) + text + inside.slice(at + old.length) })
  }
  return { source: edit(source, edits), changes, without: hit.length - changes.length, total: hit.length }
}

/** The blocks as `workpad get` prints them for many: as written, a blank line between. */
export const getBlocks = (source: string, blocks: SourceBlock[]): string =>
  blocks.map(b => source.slice(b.from, b.to)).join('\n\n')

/** Where `workpad add` and `move` put a block: next to another, or at the end of a container. */
export interface Place {
  where: 'after' | 'before' | 'into'
  /** the anchor of the block it goes next to or into */
  anchor: string
}

/** The anchors `markdown` brings that `source` has already: added, they'd go to one of the two. */
export function clashes(source: string, markdown: string): string[] {
  const has = new Set(blocksOf(source).map(b => b.id))
  return blocksOf(markdown)
    .map(b => b.id)
    .filter(id => has.has(id))
}

/** Markdown to put in a page: without the blank lines around it, which the place it goes gets. */
const trimBlock = (markdown: string): string => markdown.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '')

/** The offset in `source` where a block goes at `place` (the end of the page without one). */
function offsetOf(source: string, place: Place | undefined): number {
  if (!place) return source.length
  const block = findBlock(source, place.anchor)
  if (place.where === 'after') return block.to
  if (place.where === 'before') return block.from
  if (!block.container)
    throw new Error(
      `${hashOf(block.id)} is ${block.kind === 'heading' ? 'a heading: its section has no end of its own to put a block at' : `a ${block.kind} with nothing inside it`}; --into takes a container (a form, a grid, a details); for a heading's section, --after its last block or --before the next heading`,
    )
  // its closing fence is its last line: the block goes in before it
  const close = source.lastIndexOf('\n', block.to - 1) + 1
  if (close <= block.from || !/^[ \t>]*:{3,}[ \t]*$/.test(source.slice(close, block.to)))
    throw new Error(`${hashOf(block.id)} has no closing fence to put a block before: close it with a line of colons first`)
  return close
}

/** How many newlines end `text`, and start it (blank lines between them included). */
const newlinesAtEnd = (text: string): number => (/(?:\n[ \t]*)*$/.exec(text)?.[0].match(/\n/g) ?? []).length
const newlinesAtStart = (text: string): number => (/^(?:[ \t]*\n)*/.exec(text)?.[0].match(/\n/g) ?? []).length

/**
 * `source` with `markdown` put in at `offset` as a block of its own: a blank line before and after
 * it, as many newlines added as that takes, so it never runs into the paragraph next to it.
 */
function insertAt(source: string, offset: number, markdown: string, place?: Place): string {
  const before = source.slice(0, offset)
  const after = source.slice(offset)
  const lead = offset === 0 ? '' : '\n'.repeat(Math.max(0, 2 - newlinesAtEnd(before)))
  // into a container, its closing fence follows on the next line, as it did its last block
  const trail = !after.trim()
    ? after.includes('\n')
      ? ''
      : '\n'
    : place?.where === 'into'
      ? '\n'
      : '\n'.repeat(Math.max(0, 2 - newlinesAtStart(after)))
  return before + lead + markdown + trail + after
}

/**
 * Throws unless `next` is `old` with `markdown` put in at `offset` as blocks of their own: every
 * block of `old` still there, as written unless it holds the place (a container it went into; a
 * heading's section, which grows), and each of `markdown`'s blocks as written alone. A container
 * left open, or fences that close the container they went into early, would take in or cut off
 * what follows; nothing is written then.
 */
function checkStands(old: string, next: string, offset: number, markdown: string) {
  const now = new Map(blocksOf(next).map(b => [b.id, next.slice(b.from, b.to)]))
  const fail = (why: string): never => {
    throw new Error(
      `the markdown doesn't stand as a block of its own there: ${why}. Close every container it opens, and inside a container write its blocks with fewer colons than the container's fence (:::item inside ::::grid). Nothing was written`,
    )
  }
  for (const b of blocksOf(old)) {
    if (!now.has(b.id)) fail(`${hashOf(b.id)} would be gone`)
    const holds = b.kind === 'heading' || (b.from < offset && offset < b.to)
    if (!holds && now.get(b.id) !== old.slice(b.from, b.to)) fail(`${hashOf(b.id)} would end elsewhere`)
  }
  for (const b of blocksOf(markdown)) {
    if (!now.has(b.id)) fail(`its ${hashOf(b.id)} would not be a block of the page`)
    if (b.kind !== 'heading' && now.get(b.id) !== markdown.slice(b.from, b.to))
      fail(`its ${hashOf(b.id)} would end elsewhere`)
  }
}

/**
 * `source` with `markdown` added as a block of its own: after or before the block an anchor names,
 * at the end of a container (before its closing fence), or without a place at the end of the page.
 * Refused when `markdown` brings an anchor the page has (a form's name taken), or doesn't stand as
 * a block of its own there (checkStands).
 */
export function addBlock(source: string, markdown: string, place?: Place): string {
  const text = trimBlock(markdown)
  if (!text) throw new Error('nothing to add: the markdown is empty')
  const step = stepPlace(source, place)
  if (step) return insertStep(source, step, place!.where as 'after' | 'before', text, '')
  const taken = clashes(source, text)
  if (taken.length)
    throw new Error(
      `the page has ${taken.map(hashOf).join(', ')} already: name ${taken.length === 1 ? 'it' : 'them'} otherwise (a form's name, a heading's words), or change the one there with \`workpad set\``,
    )
  const offset = offsetOf(source, place)
  const next = insertAt(source, offset, text, place)
  checkStands(source, next, offset, text)
  return next
}

/**
 * `source` without the block `name` names, and the blank lines after it (or, at the end of the page,
 * before it), so no run of blank lines is left where it was. Also the block, as it was.
 */
export function removeBlock(source: string, name: string): { source: string; block: SourceBlock } {
  const block = findBlock(source, name)
  const { from, to } = removalRange(source, block)
  return { source: edit(source, [{ from, to, text: '' }]), block }
}

/** What taking `block` off the page cuts: the block, its quote or list markers, the blank lines around. */
function removalRange(source: string, block: SourceBlock): { from: number; to: number } {
  let from = block.from
  // a block in a quote or a list: from the start of its line, its markers with it
  const lineStart = source.lastIndexOf('\n', from - 1) + 1
  if (/^[ \t>]*$/.test(source.slice(lineStart, from))) from = lineStart
  const to = block.to + (/^[ \t]*(?:\n[ \t]*)*(?:\n|$)/.exec(source.slice(block.to))?.[0].length ?? 0)
  // the last block of the page: the blank lines before it go, the page's last newline stays
  if (to >= source.length && from > 0) from = source.slice(0, from).replace(/\n(?:[ \t]*\n)*$/, '\n').length
  return { from, to }
}

/** `source` without every one of `blocks`, each as removeBlock takes it; ranges that meet are cut as one. */
export function removeBlocks(source: string, blocks: SourceBlock[]): { source: string; changes: Change[] } {
  const hit = outermost(blocks)
  const ranges = hit.map(b => removalRange(source, b)).sort((a, b) => a.from - b.from)
  const merged: { from: number; to: number }[] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to)
    else merged.push({ ...r })
  }
  return {
    source: edit(source, merged.map(r => ({ ...r, text: '' }))),
    changes: hit.map(b => ({ block: b, before: source.slice(b.from, b.to), after: '' })),
  }
}

/**
 * `source` with the block `name` names moved to `place`, its text as it was: taken out as
 * `removeBlock` takes it, put in as `addBlock` puts it. Refused next to or into itself, or a block
 * inside it.
 */
export function moveBlock(source: string, name: string, place: Place): string {
  const block = findBlock(source, name)
  const target = findBlock(source, place.anchor)
  if (target.from >= block.from && target.to <= block.to)
    throw new Error(
      `${hashOf(target.id)} is ${target.id === block.id ? 'the block itself' : `inside ${hashOf(block.id)}`}: a block can't move ${place.where === 'into' ? 'into' : 'next to'} itself`,
    )
  const text = source.slice(block.from, block.to)
  const { source: without } = removeBlock(source, name)
  const step = stepPlace(without, place)
  if (block.kind === 'step' && !step)
    throw new Error(
      `${hashOf(block.id)} is a step: it moves next to another step (--after or --before '#step:…'), where it stays a step`,
    )
  if (step) return insertStep(without, step, place.where as 'after' | 'before', text, prefixOf(source, block) ?? '')
  const offset = offsetOf(without, place)
  const next = insertAt(without, offset, text, place)
  checkStands(without, next, offset, text)
  return next
}

/** The step a block goes next to (`--after`/`--before '#step:…'`), or null for any other place. */
function stepPlace(source: string, place: Place | undefined): SourceBlock | null {
  if (!place || place.where === 'into') return null
  const target = findBlock(source, place.anchor)
  return target.kind === 'step' ? target : null
}

/** The list items `markdown` is, at any depth, when it is lists and nothing else; else null. */
function listItemsIn(markdown: string): MdNode[] | null {
  const shown = (parseMarkdown(markdown).children ?? []).filter(
    n => !(n.type === 'html' && /^\s*<!--[\s\S]*-->\s*$/.test(String(n.value ?? ''))),
  )
  if (!shown.length || !shown.every(n => n.type === 'list')) return null
  const out: MdNode[] = []
  const walk = (list: MdNode) => {
    for (const item of list.children ?? []) {
      out.push(item)
      for (const c of item.children ?? []) if (c.type === 'list') walk(c)
    }
  }
  shown.forEach(walk)
  return out
}

/**
 * `source` with `text`, a step or more written as list items (`- [ ] Title`), put in its list next to
 * `target`: on the line after it or before it, at its depth (its lines after the first moved from
 * `from` to the target's indent), with a blank line between when its list has them. Every other step
 * stays as written. Refused when `text` isn't list items, or brings a step title the page has.
 */
function insertStep(source: string, target: SourceBlock, where: 'after' | 'before', text: string, from: string): string {
  const items = listItemsIn(text)
  if (!items)
    throw new Error(
      `${hashOf(target.id)} is a step: what goes next to it is a step too, a list item (\`- [ ] <title>\`, its body indented under it). Nothing was written`,
    )
  const prefix = prefixOf(source, target)
  if (prefix === null) throw new Error(`${hashOf(target.id)} shares its line with another item: put the step next to that one`)
  const has = new Set(blocksOf(source).filter(b => b.kind === 'step').map(b => b.slug))
  const taken = [...new Set(items.map(stepSlug).filter(s => s && has.has(s)))]
  if (taken.length)
    throw new Error(
      `the page has ${taken.map(s => hashOf(`step:${s}`)).join(', ')} already: title ${taken.length === 1 ? 'it' : 'them'} otherwise, or change the one there with \`workpad set\`. Nothing was written`,
    )
  const lines = reindent(text, from, prefix)
  // a blank line between the items when its list has them; in a quote, a line with its `>`
  const gap = target.spread ? `\n${prefix.trimEnd()}\n` : '\n'
  const lineStart = target.from - prefix.length
  const next =
    where === 'after'
      ? source.slice(0, target.to) + gap + prefix + lines + source.slice(target.to)
      : source.slice(0, lineStart) + prefix + lines + gap + source.slice(lineStart)
  // every step there was is still there as written (one the new ones went into aside), and the new ones with them
  const was = blocksOf(source).filter(b => b.kind === 'step')
  const now = blocksOf(next).filter(b => b.kind === 'step')
  const written = new Map(now.map(b => [b.id, next.slice(b.from, b.to)]))
  const moved = was.find(b => !(b.from < target.from && target.to <= b.to) && written.get(b.id) !== source.slice(b.from, b.to))
  if (moved || now.length !== was.length + items.filter(i => stepSlug(i)).length)
    throw new Error(
      `the steps don't stand as steps there${moved ? `: ${hashOf(moved.id)} would end elsewhere` : ''}. Write them as list items from the first column, their bodies indented under them. Nothing was written`,
    )
  return next
}

/**
 * The ticked steps (`[x]`) of `before` that `after` doesn't have ticked: the work done a change would
 * take off the page. By title, so a step moved, or numbered anew, isn't one.
 */
export function ticksLost(before: string, after: string): SourceBlock[] {
  const left = new Map<string, number>()
  for (const b of blocksOf(after)) if (b.kind === 'step' && b.checked) left.set(b.slug!, (left.get(b.slug!) ?? 0) + 1)
  return blocksOf(before).filter(b => {
    if (b.kind !== 'step' || !b.checked) return false
    const n = left.get(b.slug!) ?? 0
    if (n) left.set(b.slug!, n - 1)
    return !n
  })
}

/** A list item's marker and its box: `- [ ]`, `1. [x]`. */
const BOX = /^(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\]/

/**
 * `source` with the box of the step `name` names ticked (`[x]`), or with `checked` false unticked
 * (`[ ]`); nothing else changes. `changed` false when it was so already. Refused for anything but a
 * step with a box, and for anything in a form: its choices (a `- [ ]` item, a `:checkbox`, a
 * `:radio`) are the reader's to tick.
 */
export function tickStep(
  source: string,
  name: string,
  checked: boolean,
): { source: string; block: SourceBlock; changed: boolean } {
  const forms = blocksOf(source).filter(b => b.kind === 'form')
  const reader = (form: SourceBlock, what: string) =>
    new Error(
      `${what} the form ${hashOf(form.id)}: a form's choices (a \`- [ ]\` or \`- ( )\` item, a :checkbox, a :radio) are the reader's to tick, never a command's. Nothing was written`,
    )
  let block: SourceBlock
  try {
    block = findBlock(source, name)
  } catch (e) {
    const id = normalize(name)
    const form = choiceIn(source, forms, id)
    if (form) throw reader(form, `${id} is a choice in`)
    throw e
  }
  if (block.kind === 'form') throw reader(block, 'that is')
  const around = forms.find(f => f.from <= block.from && block.to <= f.to)
  if (around) throw reader(around, `${hashOf(block.id)} is in`)
  if (block.kind !== 'step')
    throw new Error(
      `${hashOf(block.id)} is ${block.kind === 'heading' ? 'a heading' : `a ${block.kind}`}, not a step: tick takes a step of a timeline (#step:…, which \`workpad anchors\` lists)`,
    )
  const box = BOX.exec(source.slice(block.from, block.to))
  if (!box) throw new Error(`${hashOf(block.id)} has no box to tick: write it \`- [ ] <title>\``)
  if ((box[1] !== ' ') === checked) return { source, block, changed: false }
  const at = block.from + box[0].length - 2
  return { source: edit(source, [{ from: at, to: at + 1, text: checked ? 'x' : ' ' }]), block, changed: true }
}

/**
 * The form a choice named `name` is in: a list item in it (`- [ ] Pino`, `- ( ) Pino`: `pino`), or a
 * :checkbox or :radio by its name, value or label. Null when no form has one.
 */
function choiceIn(source: string, forms: SourceBlock[], name: string): SourceBlock | null {
  const bare = name.replace(/^[a-z][\w-]*:/, '')
  const inForm = (node: MdNode) => forms.find(f => f.from <= start(node) && end(node) <= f.to) ?? null
  let found: SourceBlock | null = null
  const visit = (node: MdNode) => {
    if (found) return
    if (node.position && node.type === 'listItem') {
      // `( ) Pino` is `pino`, `(x) Pino` too
      const words = stepSlug(node).replace(/^-+/, '').replace(/^x-+/, '')
      if (words === bare || stepSlug(node) === bare) found = inForm(node)
    }
    if (node.position && node.type === 'textDirective' && (node.name === 'checkbox' || node.name === 'radio')) {
      const attrs = (node.attributes ?? {}) as Record<string, string>
      if (attrs.name === bare || attrs.value === bare || slugText(toString(node as never)) === bare) found = inForm(node)
    }
    node.children?.forEach(visit)
  }
  visit(parseMarkdown(source))
  return found
}

/** What the log holds of a form or chat a change takes off the page: its answers and its chat's messages. */
export interface Answered {
  /** its name: a form's (its answers' type, its chat's name), or a chat's */
  name: string
  kind: 'form' | 'chat'
  /** the reader's answers to it, and to the forms in its chat (`<name>/<form>`) */
  answers: number
  /** the messages in its chat, and in the chats in it (`<name>/<chat>`) */
  messages: number
}

/** Is `value` the name `name`, or one named in it (`<name>/…`)? */
const under = (value: unknown, name: string): boolean =>
  typeof value === 'string' && (value === name || value.startsWith(`${name}/`))

/** Is this event an answer to the form `name`, or one in its chat? */
const answerOf = (e: WpEvent, name: string): boolean => !e.type.includes(':') && under(e.type, name)

/** Is this a message in the chat `name`, or one in it? */
const messageOf = (e: WpEvent, name: string): boolean => e.type === CHAT_MESSAGE && under(e.data?.chat, name)

/**
 * The forms and chats `before` has and `after` doesn't (by name, as the page names its questions
 * and chats), with what the log holds of them on the page (`events`, the page's): those with
 * nothing in it aren't listed. A form moved, or rewritten under the same name, keeps its name and
 * isn't lost.
 */
export function answersLost(before: string, after: string, events: WpEvent[]): Answered[] {
  const was = pageAsks(before)
  const is = pageAsks(after)
  const kept = new Set([...is.questions, ...is.chats])
  const forms = new Set(was.questions)
  return [...new Set([...was.questions, ...was.chats])]
    .filter(name => !kept.has(name))
    .map(name => ({
      name,
      kind: forms.has(name) ? ('form' as const) : ('chat' as const),
      answers: events.filter(e => fromReader(e) && answerOf(e, name)).length,
      messages: events.filter(e => messageOf(e, name)).length,
    }))
    .filter(a => a.answers || a.messages)
}

/** `a form logger (3 answers, 2 chat messages)`, for a message saying what the log holds. */
export const answeredText = (lost: Answered[]): string =>
  lost
    .map(a => {
      const what = [
        a.answers && `${a.answers} answer${a.answers === 1 ? '' : 's'}`,
        a.messages && `${a.messages} chat message${a.messages === 1 ? '' : 's'}`,
      ].filter(Boolean)
      return `the ${a.kind} ${a.name} (${what.join(', ')})`
    })
    .join(', ')

/**
 * Which events of a page go with the forms and chats `names` (answersLost) when they are dropped:
 * their answers and messages, the reader's settles and reopens of them, an agent's settles and holds
 * naming only them, and the marks (received, handled) of the events that go. For `prune`, which
 * rewrites the log safely while a server appends to it.
 */
export function droppedWith(names: string[], events: WpEvent[]): (e: WpEvent) => boolean {
  const of = (e: WpEvent) =>
    names.some(
      name =>
        answerOf(e, name) ||
        messageOf(e, name) ||
        ((e.type === READER_SETTLE || e.type === REOPEN) && under(e.data?.form, name)),
    ) ||
    ([SETTLE, HOLD, RELEASE].includes(e.type) &&
      Array.isArray(e.data?.forms) &&
      (e.data.forms as unknown[]).length > 0 &&
      (e.data.forms as unknown[]).every(f => names.some(name => under(f, name))))
  const gone = new Set(events.filter(of).map(e => e.id))
  return e => of(e) || ((e.type === RECEIVED || e.type === HANDLED) && gone.has(String(e.data?.event)))
}
