/**
 * `workpad migrate`: pages written for an older workpad, rewritten to the syntax this one reads.
 *
 * Each migration is one syntax change, applied to the page's parsed markdown (so code fences and
 * inline code, where a page shows syntax as an example, are never touched), and a page it has
 * already done is one it leaves as it is: running it again changes nothing. A release that renames
 * something adds its migration at the end of MIGRATIONS; nothing in a page records which ran.
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseMarkdown, parseAttrs, type MdNode } from './pages/markdown.ts'

export interface Migration {
  /** a short name, for the summary: `steps → tabs` */
  name: string
  /** what it rewrites, a line */
  description: string
  /** The page's markdown rewritten, and how many places it changed (0: the page as it was). */
  apply(source: string): { source: string; changes: number }
}

const start = (n: MdNode): number => n.position.start.offset
const end = (n: MdNode): number => n.position.end.offset

/** Every node of the tree (depth first, in source order) that `match` picks. */
function nodes(tree: MdNode, match: (n: MdNode) => boolean): MdNode[] {
  const found: MdNode[] = []
  const walk = (n: MdNode) => {
    if (match(n)) found.push(n)
    n.children?.forEach(walk)
  }
  walk(tree)
  return found
}

interface Edit {
  from: number
  to: number
  text: string
}

/** `source` with the edits made (they don't overlap). */
export function edit(source: string, edits: Edit[]): string {
  let out = source
  for (const e of [...edits].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to)
  return out
}

const directive =
  (name: string, type = 'containerDirective') =>
  (n: MdNode) =>
    n.type === type && n.name === name

/** What is before `offset` on its line, when that is only indentation and quote markers (`  > `); else ''. */
function prefixAt(source: string, offset: number): string {
  const before = source.slice(source.lastIndexOf('\n', offset - 1) + 1, offset)
  return /^[ \t>]*$/.test(before) ? before : ''
}

/** The end of the line `offset` is on (before its newline). */
function lineEnd(source: string, offset: number): number {
  const at = source.indexOf('\n', offset)
  return at < 0 ? source.length : at
}

/** The label and the content of a container: remark-directive keeps the label as a flagged first paragraph. */
function parts(node: MdNode): { label: MdNode | null; kids: MdNode[] } {
  const [head, ...rest] = node.children ?? []
  return head?.data?.directiveLabel ? { label: head, kids: rest } : { label: null, kids: node.children ?? [] }
}

/** The label of a container as written, between its brackets; '' without one. */
function labelSource(source: string, label: MdNode | null): string {
  const kids = label?.children ?? []
  return kids.length ? source.slice(start(kids[0]), end(kids[kids.length - 1])) : ''
}

// ---- steps → tabs --------------------------------------------------------------------------------

/** `:::steps` is `:::tabs` (its `count` is gone), and a link's `#step:` is `#tab:`. */
const stepsToTabs: Migration = {
  name: 'steps → tabs',
  description: ':::steps is :::tabs (count dropped); a link to #step:x goes to #tab:x',
  apply(source) {
    const tree = parseMarkdown(source)
    const edits: Edit[] = []
    for (const n of nodes(tree, directive('steps'))) {
      const from = start(n)
      const to = lineEnd(source, from)
      const line = source
        .slice(from, to)
        .replace(/^(:+)steps/, '$1tabs')
        // the attributes at the line's end: count goes, and with it braces left empty
        .replace(/\{([^}]*)\}(\s*)$/, (_, attrs: string, space: string) => {
          const kept = attrs.replace(/(^|\s)count(=("[^"]*"|'[^']*'|[^\s}]*))?(?=\s|$)/g, '').trim()
          return kept ? `{${kept}}${space}` : space
        })
      edits.push({ from, to, text: line })
    }
    for (const n of nodes(tree, n => (n.type === 'link' || n.type === 'definition') && /#step:/.test(n.url ?? ''))) {
      const text = source.slice(start(n), end(n))
      edits.push({ from: start(n), to: end(n), text: text.replaceAll('#step:', '#tab:') })
    }
    return { source: edit(source, edits), changes: edits.length }
  },
}

// ---- callout → alert -----------------------------------------------------------------------------

const CALLOUT_TYPES = new Set(['note', 'tip', 'success', 'warning', 'danger', 'question'])

/** A `:::callout` as the alert it is now: `> [!TYPE] Title` and its lines behind `> `. */
function alertFor(source: string, node: MdNode): string {
  const { label, kids } = parts(node)
  const attrs = node.attributes ?? {}
  const type = [attrs.type, ...String(attrs.class ?? '').split(/\s+/)].find(t => t && CALLOUT_TYPES.has(t)) ?? 'note'
  const title = labelSource(source, label).trim()
  const prefix = prefixAt(source, start(node))
  const lines = [`[!${type.toUpperCase()}]${title ? ` ${title}` : ''}`]
  if (kids.length) {
    // its content's lines, from the line after the opening one, without the indentation they share
    // with the container (a quote's markers included)
    const from = lineEnd(source, start(node)) + 1
    const content = source.slice(from, end(kids[kids.length - 1]))
    for (const line of content.split('\n')) {
      const own = line.startsWith(prefix) ? line.slice(prefix.length) : line.trimStart()
      lines.push(own)
    }
  }
  // the first line goes where the container started (its prefix is already there), the rest each behind it
  return lines.map((l, i) => `${i ? prefix : ''}${l ? `> ${l}` : '>'}`.replace(/[ \t]+$/, '')).join('\n')
}

/** `:::callout[Title]{.warning}` is a GitHub alert, `> [!WARNING] Title`. */
const calloutToAlert: Migration = {
  name: 'callout → alert',
  description: ':::callout[Title]{.warning} is > [!WARNING] Title (or type=…; a NOTE without)',
  apply(source) {
    let changes = 0
    // innermost first, then again: a callout in a callout becomes an alert in an alert
    for (;;) {
      const tree = parseMarkdown(source)
      const callouts = nodes(tree, directive('callout'))
      const innermost = callouts.filter(c => !callouts.some(d => d !== c && start(d) >= start(c) && end(d) <= end(c)))
      if (!innermost.length) break
      source = edit(
        source,
        innermost.map(n => ({ from: start(n), to: end(n), text: alertFor(source, n) })),
      )
      changes += innermost.length
    }
    return { source, changes }
  },
}

// ---- items ---------------------------------------------------------------------------------------

const ITEM_BLOCKS = new Set(['grid', 'tabs', 'timeline'])
/** Directly in a block of items, these are an item as they are. */
const AS_IS = new Set(['form', 'details'])
const FENCE = /^[ \t>]*(`{3,}|~{3,})/

/** The most colons a container fence in `text` has, outside code fences; 0 for none. */
function maxColons(text: string): number {
  let most = 0
  let open: { char: string; length: number } | null = null
  for (const line of text.split('\n')) {
    const fence = FENCE.exec(line)
    if (open) {
      if (fence && fence[1][0] === open.char && fence[1].length >= open.length && !line.slice(fence[0].length).trim())
        open = null
      continue
    }
    if (fence) {
      open = { char: fence[1][0], length: fence[1].length }
      continue
    }
    const colons = /^[ \t>]*(:{3,})/.exec(line)
    if (colons) most = Math.max(most, colons[1].length)
  }
  return most
}

/** A container's first line with at least `colons` colons, and its closing line likewise. */
function withColons(text: string, colons: number, closed: boolean): string {
  const lines = text.split('\n')
  const more = (line: string) =>
    line.replace(
      /^([ \t>]*)(:{3,})/,
      (_, space: string, has: string) => space + ':'.repeat(Math.max(has.length, colons)),
    )
  lines[0] = more(lines[0])
  if (closed && lines.length > 1) lines[lines.length - 1] = more(lines[lines.length - 1])
  return lines.join('\n')
}

/**
 * The items of a grid, tabs or a timeline as `:::item[Title]` containers, where a heading at the
 * block's shallowest heading level started one (titled by it) and a `---` did (untitled). What came
 * before the first is an untitled item; a lone form or details is an item as it is. Every container
 * around them takes the colons it needs now (only ever more than it had).
 */
function itemsIn(source: string): { source: string; changes: number } {
  const tree = parseMarkdown(source)
  let changes = 0

  /** The containers in `node` that aren't inside another: what `rebuild` emits afresh. */
  const containersIn = (node: MdNode): MdNode[] =>
    (node.children ?? []).flatMap(c => (c.type === 'containerDirective' ? [c] : containersIn(c)))

  /** source[from, to), its containers emitted afresh. */
  function rebuild(from: number, to: number, within: MdNode[]): string {
    const inside = within.flatMap(n => (n.type === 'containerDirective' ? [n] : containersIn(n)))
    let out = ''
    let at = from
    for (const c of inside.filter(c => start(c) >= from && end(c) <= to).sort((a, b) => start(a) - start(b))) {
      out += source.slice(at, start(c)) + emit(c)
      at = end(c)
    }
    return out + source.slice(at, to)
  }

  function emit(node: MdNode): string {
    const { kids } = parts(node)
    const last = kids[kids.length - 1]
    // closed: it ends in a closing fence of its own (else it ends where what holds it does)
    const closed = /\n[ \t>]*:{3,}[ \t]*$/.test(source.slice(start(node), end(node)))
    const already = kids.every(k => k.type === 'containerDirective' && (k.name === 'item' || AS_IS.has(k.name)))
    if (!ITEM_BLOCKS.has(node.name) || already) {
      if (!kids.length) return source.slice(start(node), end(node))
      const body = rebuild(start(kids[0]), end(last), kids)
      const text = source.slice(start(node), start(kids[0])) + body + source.slice(end(last), end(node))
      return withColons(text, maxColons(body) + 1, closed)
    }

    changes++
    const prefix = prefixAt(source, start(node))
    const headings = kids.filter(k => k.type === 'heading')
    const depth = headings.length ? Math.min(...headings.map(h => h.depth)) : null
    const groups: { heading: MdNode | null; body: MdNode[] }[] = []
    let current: { heading: MdNode | null; body: MdNode[] } | null = null
    for (const k of kids) {
      if (k.type === 'heading' && k.depth === depth) groups.push((current = { heading: k, body: [] }))
      else if (k.type === 'thematicBreak') groups.push((current = { heading: null, body: [] }))
      else {
        if (!current) groups.push((current = { heading: null, body: [] }))
        current.body.push(k)
      }
    }
    const items = groups
      .filter(g => g.heading || g.body.length)
      .map(g => {
        const body = g.body.length ? rebuild(start(g.body[0]), end(g.body[g.body.length - 1]), g.body) : ''
        const lone = g.body[0]
        if (!g.heading && g.body.length === 1 && lone.type === 'containerDirective' && AS_IS.has(lone.name)) return body
        const label = g.heading ? labelSource(source, g.heading) : ''
        const colons = ':'.repeat(Math.max(3, maxColons(body) + 1))
        return `${colons}item${label ? `[${label}]` : ''}\n${body ? `${prefix}${body}\n` : ''}${prefix}${colons}`
      })
    const content = items.join(`\n${prefix.trimEnd()}\n${prefix}`)
    const open = source.slice(start(node), lineEnd(source, start(node)))
    const text = `${open}\n${prefix}${content}${closed ? `\n${prefix}:::` : ''}`
    return withColons(text, maxColons(content) + 1, closed)
  }

  return { source: rebuild(0, source.length, tree.children ?? []), changes }
}

/** A grid's, tabs' or timeline's items split at headings and `---` are `:::item[Title]` containers. */
const items: Migration = {
  name: 'items',
  description: 'grid, tabs and timeline items started by a heading or --- are :::item[Title] containers',
  apply: itemsIn,
}

// ---- :check → :checkbox --------------------------------------------------------------------------

/** The form's check input is `:checkbox`. */
const checkToCheckbox: Migration = {
  name: 'check → checkbox',
  description: "a form's :check[…] is :checkbox[…]",
  apply(source) {
    const found = nodes(parseMarkdown(source), directive('check', 'textDirective')).filter(n =>
      source.startsWith(':check', start(n)),
    )
    return {
      source: edit(
        source,
        found.map(n => ({ from: start(n), to: start(n) + ':check'.length, text: ':checkbox' })),
      ),
      changes: found.length,
    }
  },
}

// ---- ansi title → compose=window -----------------------------------------------------------------

/** An ansi fence's `title` only labels now: the window it made is `compose=window`. */
const ansiWindow: Migration = {
  name: 'ansi window',
  description: 'an ```ansi fence with a title gets compose=window, to stay a window',
  apply(source) {
    const fences = nodes(parseMarkdown(source), n => {
      if (n.type !== 'code' || n.lang !== 'ansi') return false
      const attrs = parseAttrs(n.meta)
      return 'title' in attrs && !('compose' in attrs)
    })
    const edits = fences.flatMap(n => {
      const from = start(n)
      const line = source.slice(from, lineEnd(source, from))
      const at = line.search(/(^|[\s{])title\b/)
      if (at < 0) return []
      const where = from + at + (/[\s{]/.test(line[at]) ? 1 : 0)
      return [{ from: where, to: where, text: 'compose=window ' }]
    })
    return { source: edit(source, edits), changes: edits.length }
  },
}

// ---- :progress markers out -----------------------------------------------------------------------

/** What `lineStart` to the line's end holds is only indentation and quote markers. */
const blankLine = (source: string, lineStart: number) =>
  /^[ \t>]*$/.test(source.slice(lineStart, lineEnd(source, lineStart)))

/** Where `source[from, to)` goes when a marker there comes out of the text. */
function markerOut(source: string, from: number, to: number): Edit {
  const lineStart = source.lastIndexOf('\n', from - 1) + 1
  const lineStop = lineEnd(source, to)
  const before = source.slice(lineStart, from)
  const after = source.slice(to, lineStop)
  if (/^[ \t>]*$/.test(before) && /^[ \t]*$/.test(after)) {
    // alone on its line: the line goes, its newline with it; between two blank lines, one of them too
    const next = Math.min(lineStop + 1, source.length)
    const prevBlank = lineStart === 0 || blankLine(source, source.lastIndexOf('\n', lineStart - 2) + 1)
    if (next === source.length)
      return { from: prevBlank && lineStart > 0 ? lineStart - 1 : lineStart, to: next, text: '' }
    if (prevBlank && blankLine(source, next))
      return { from: lineStart, to: Math.min(lineEnd(source, next) + 1, source.length), text: '' }
    return { from: lineStart, to: next, text: '' }
  }
  // in a sentence: with the space before it, or at the line's start, the space after it
  const space = /[ \t]*$/.exec(before)![0].length
  if (space) return { from: from - space, to, text: '' }
  if (/^[ \t>]*$/.test(before)) return { from, to: to + /^[ \t]*/.exec(after)![0].length, text: '' }
  return { from, to, text: '' }
}

/**
 * A progress is an event in the log, shown as its toast on the page, and no longer a
 * `:progress{id=…}` marker in the text: each marker comes out.
 */
const progressMarkers: Migration = {
  name: 'progress markers',
  description: 'a :progress{id=…} marker comes out of the text: a progress shows as its toast',
  apply(source) {
    const found = nodes(
      parseMarkdown(source),
      n => (n.type === 'textDirective' || n.type === 'leafDirective') && n.name === 'progress',
    ).filter(n => /^::?progress/.test(source.slice(start(n), start(n) + 11)))
    // two markers side by side can claim the space between them: one edit for both
    const edits: Edit[] = []
    for (const e of found.map(n => markerOut(source, start(n), end(n))).sort((a, b) => a.from - b.from)) {
      const last = edits[edits.length - 1]
      if (last && e.from <= last.to) last.to = Math.max(last.to, e.to)
      else edits.push(e)
    }
    return { source: edit(source, edits), changes: found.length }
  },
}

// ---- chat expand / fill → height -----------------------------------------------------------------

/** The chat's size words before `height`, and the height each is now. */
const CHAT_SIZES: Record<string, string> = { expand: 'auto', fill: 'stretch' }

/**
 * A chat's size is its `height`, with CSS's meanings: `expand` is `height=auto`, `fill` is
 * `height=stretch`. A chat that says a height already keeps it, the old word dropped.
 */
const chatHeight: Migration = {
  name: 'chat height',
  description: 'a chat\'s expand is height=auto, its fill height=stretch',
  apply(source) {
    const chats = nodes(
      parseMarkdown(source),
      n => (n.type === 'containerDirective' || n.type === 'leafDirective') && n.name === 'chat',
    ).filter(n => Object.keys(n.attributes ?? {}).some(k => k in CHAT_SIZES))
    const edits = chats.flatMap(n => {
      const from = start(n)
      const to = lineEnd(source, from)
      const line = source.slice(from, to)
      const has = 'height' in (n.attributes ?? {})
      // the attributes at the line's end: each old word goes, the first as its height
      let given = has
      const next = line.replace(/\{([^}]*)\}(\s*)$/, (_, attrs: string, space: string) => {
        const kept = attrs.replace(
          /(^|\s)(expand|fill)(=("[^"]*"|'[^']*'|[^\s}]*))?(?=\s|$)/g,
          (_m: string, lead: string, word: string) => {
            if (given) return ''
            given = true
            return `${lead}height=${CHAT_SIZES[word]}`
          },
        )
        return `{${kept.trim()}}${space}`
      })
      return next === line ? [] : [{ from, to, text: next }]
    })
    return { source: edit(source, edits), changes: edits.length }
  },
}

// ---- heights in a box that shares ----------------------------------------------------------------

/** The boxes that share their `height` with what they hold, and pass it on to a box in them. */
const BOXES = new Set(['tabs', 'window'])
/** What takes a part of a box's room, whose own `height` the box overrules. */
const SIZED = new Set(['iframe', 'chat', 'tabs', 'window'])

/**
 * A box with a `height` (tabs, a window) shares it with what it holds, and decides their heights:
 * a frame's, a chat's or a box's own `height` inside it does nothing. Each such `height` goes:
 * those in the box itself, in its tabs' items and in the boxes in it, as far down as room passes.
 */
const heightsInBoxes: Migration = {
  name: 'heights in a box',
  description: "a frame's, a chat's or a box's height inside tabs or a window with a height goes: the box decides",
  apply(source) {
    const sized = (n: MdNode) =>
      (n.type === 'containerDirective' || n.type === 'leafDirective') && SIZED.has(n.name ?? '')
    const dropped = new Set<MdNode>()
    // what a box holds, as room passes: its children, a tab's item's, a box's in it
    const inside = (box: MdNode) => {
      for (const kid of parts(box).kids) {
        if (kid.type === 'containerDirective' && kid.name === 'item' && box.name === 'tabs') inside(kid)
        else if (sized(kid)) {
          if ('height' in (kid.attributes ?? {})) dropped.add(kid)
          if (kid.type === 'containerDirective' && BOXES.has(kid.name ?? '')) inside(kid)
        }
      }
    }
    const boxes = nodes(
      parseMarkdown(source),
      n => n.type === 'containerDirective' && BOXES.has(n.name ?? '') && 'height' in (n.attributes ?? {}),
    )
    for (const box of boxes) inside(box)
    return withoutHeight(source, dropped)
  },
}

/** `source` with the `height` of each of `blocks` gone from the attributes on its first line. */
function withoutHeight(source: string, blocks: Iterable<MdNode>): { source: string; changes: number } {
  const edits = [...blocks].flatMap(n => {
    const from = start(n)
    const to = lineEnd(source, from)
    const line = source.slice(from, to)
    const next = line.replace(/\{([^}]*)\}(\s*)$/, (_, attrs: string, space: string) => {
      const kept = attrs.replace(/(^|\s)height(=("[^"]*"|'[^']*'|[^\s}]*))?(?=\s|$)/g, '').trim()
      return kept ? `{${kept}}${space}` : space
    })
    return next === line ? [] : [{ from, to, text: next }]
  })
  return { source: edit(source, edits), changes: edits.length }
}

/**
 * A frame in tabs without a `height` is as tall as what it shows: its own `height` there cut it off
 * (the frames on the mini's pads all wrote one, 560 or 640px, for sketches taller than that). Each
 * frame's `height` in such tabs goes: one in the tabs or directly in an item. Tabs with a height
 * are a box, whose heights the migration before takes.
 */
const frameHeightsInTabs: Migration = {
  name: 'frame heights in tabs',
  description: "a frame's height inside tabs without a height goes: it is as tall as what it shows",
  apply(source) {
    const frame = (n: MdNode) =>
      (n.type === 'containerDirective' || n.type === 'leafDirective') &&
      n.name === 'iframe' &&
      'height' in (n.attributes ?? {})
    const tabs = nodes(
      parseMarkdown(source),
      n => n.type === 'containerDirective' && n.name === 'tabs' && !('height' in (n.attributes ?? {})),
    )
    const dropped = tabs.flatMap(t =>
      parts(t).kids.flatMap(kid =>
        kid.type === 'containerDirective' && kid.name === 'item' ? parts(kid).kids.filter(frame) : frame(kid) ? [kid] : [],
      ),
    )
    return withoutHeight(source, dropped)
  },
}

/**
 * The migrations, in the order they run: each release's renames at the end. steps → tabs comes
 * before items (tabs take items), and callouts are quotes before items count colons.
 */
export const MIGRATIONS: Migration[] = [
  stepsToTabs,
  calloutToAlert,
  items,
  checkToCheckbox,
  ansiWindow,
  progressMarkers,
  chatHeight,
  heightsInBoxes,
  frameHeightsInTabs,
]

/** A page's markdown in the current syntax, and what changed it: each migration that did, with how often. */
export function migrate(
  source: string,
  migrations: Migration[] = MIGRATIONS,
): { source: string; applied: { migration: Migration; changes: number }[] } {
  const applied: { migration: Migration; changes: number }[] = []
  for (const migration of migrations) {
    const result = migration.apply(source)
    if (result.source !== source) applied.push({ migration, changes: Math.max(1, result.changes) })
    source = result.source
  }
  return { source, applied }
}

/** The markdown files of a file or folder (in a folder: those below it, dot folders and node_modules left out). */
export function markdownFiles(target: string): string[] {
  const stat = fs.statSync(target)
  if (stat.isFile()) return [target]
  return fs
    .readdirSync(target, { withFileTypes: true })
    .filter(e => !e.name.startsWith('.') && e.name !== 'node_modules')
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(e =>
      e.isDirectory()
        ? markdownFiles(path.join(target, e.name))
        : e.name.endsWith('.md')
          ? [path.join(target, e.name)]
          : [],
    )
}
