/**
 * Parses markdown into its tree and reads facts off it, with nothing of Node in it.
 *
 * Markdown → its tree (mdast), and what is read off a tree without rendering it: the part of the
 * markdown pipeline (markdown.ts) that runs in the browser too, so it imports nothing of Node. A
 * plugin's browser code that reads markdown (a task list's plan, plugins/task) parses with it.
 */
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkDirective from 'remark-directive'
import { toString } from 'mdast-util-to-string'

/**
 * An mdast node, loosely: the pipeline hands nodes between remark, the directive plugin and
 * blocks, and replaces some in place with `html` nodes.
 */
export interface MdNode {
  type: string
  children?: MdNode[]
  value?: string
  [key: string]: any
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective).freeze()

// A line starting with `:::` inside a code fence would close the container directive around the
// fence: the directive parser looks for its closing fence on every line before the code fence's
// content. So inside code fences, a line's leading colons are hidden from it (as a character no
// page uses), and put back in the parsed tree.
const HIDDEN_COLON = '\uE000'
const FENCE = /^(\s*)(`{3,}|~{3,})/

function hideColonsInFences(source: string): string {
  let open: { char: string; length: number } | null = null
  return source
    .split('\n')
    .map(line => {
      const fence = FENCE.exec(line)
      if (!open) {
        if (fence) open = { char: fence[2][0], length: fence[2].length }
        return line
      }
      if (fence && fence[2][0] === open.char && fence[2].length >= open.length && !line.slice(fence[0].length).trim()) {
        open = null
        return line
      }
      return line.replace(
        /^(\s*)(:+)/,
        (_, space: string, colons: string) => space + HIDDEN_COLON.repeat(colons.length),
      )
    })
    .join('\n')
}

function showColons(node: MdNode) {
  if (typeof node.value === 'string' && node.value.includes(HIDDEN_COLON))
    node.value = node.value.replaceAll(HIDDEN_COLON, ':')
  node.children?.forEach(showColons)
}

/**
 * Each container's content as written (DirectiveContext.source): the lines between its opening
 * and its closing `:::`, without the indent the container itself has (in a list item). Kept on the
 * node, from the source the tree was parsed from.
 */
function keepSources(node: MdNode, source: string) {
  for (const child of node.children ?? []) {
    const [start, end] = [child.position?.start?.offset, child.position?.end?.offset]
    if (child.type === 'containerDirective' && start != null && end != null) {
      const lines = source.slice(start, end).split('\n').slice(1)
      // not closed: it runs to the end of what holds it, its last line content
      if (lines.length && /^\s*:{3,}\s*$/.test(lines[lines.length - 1]!)) lines.pop()
      const indent = (child.position.start.column ?? 1) - 1
      const unindent = (line: string) => line.replace(new RegExp(`^[ \\t]{0,${indent}}`), '')
      child.data = { ...child.data, source: lines.map(unindent).join('\n') }
    }
    keepSources(child, source)
  }
}

/** The marker of a `- ( ) label` / `- (x) label` item, as its paragraph's text starts. */
const RADIO_MARK = /^\(([ xX])\)(?:[ \t]+|$)/

/**
 * In a form, a list item that starts `( )` / `(x)` is a radio choice and a task item (`[ ]` / `[x]`)
 * a checkbox choice: the item's first line becomes the label of a `:radio` / `:checkbox` directive,
 * so everything reading a tree (the page, what a form asks, its status) sees the choice it would
 * have written by hand. Each list is one group, named by the form (`<form>`, then `<form>-2`, …); the
 * choice sends its label, `(x)` / `[x]` preselects it. Outside a form nothing changes. A sketch
 * (`:::iframe`) is HTML as written, and a form nested in a form is its own.
 */
function listChoices(node: MdNode, form: { name: string; lists: number } | null = null) {
  if (node.type === 'containerDirective' && node.name === 'iframe') return
  if (node.type === 'containerDirective' && node.name === 'form')
    form = { name: node.attributes?.name || node.attributes?.id || 'form', lists: 0 }
  if (form && node.type === 'list') {
    // one group per kind in a list: radios share a name, checkboxes another
    const groups: Record<string, string> = {}
    const grouped = (kind: string) =>
      (groups[kind] ||= `${form!.name}${++form!.lists > 1 ? `-${form!.lists}` : ''}`)
    for (const item of node.children ?? []) {
      const lead = item.children?.[0]
      if (item.type !== 'listItem' || lead?.type !== 'paragraph' || !lead.children?.length) continue
      const first = lead.children[0]!
      let kind: 'radio' | 'checkbox' | null = null
      let checked = false
      let rest = lead.children
      if (typeof item.checked === 'boolean') {
        kind = 'checkbox'
        checked = item.checked
      } else if (first.type === 'text') {
        const m = RADIO_MARK.exec(first.value ?? '')
        if (m) {
          kind = 'radio'
          checked = m[1] !== ' '
          rest = [{ ...first, value: first.value!.slice(m[0].length) }, ...lead.children.slice(1)]
        }
      }
      if (!kind) continue
      // the label is the item's first line; what follows it stays in the item, as under a `:radio`
      const label: MdNode[] = []
      const after: MdNode[] = []
      for (const [i, n] of rest.entries()) {
        const at = n.type === 'text' ? String(n.value).indexOf('\n') : -1
        if (n.type === 'break' || at >= 0) {
          if (at >= 0) {
            if (at > 0) label.push({ ...n, value: n.value!.slice(0, at) })
            after.push({ ...n, value: n.value!.slice(at) })
          } else after.push(n)
          after.push(...rest.slice(i + 1))
          break
        }
        label.push(n)
      }
      const words = label.filter(n => n.type !== 'text' || n.value)
      if (!words.length) continue
      const attributes: Record<string, string> = { name: grouped(kind) }
      if (checked) attributes.checked = ''
      delete item.checked
      lead.children = [
        { type: 'textDirective', name: kind, attributes, children: words, position: item.position, data: { listChoice: true } },
        ...after,
      ]
    }
  }
  for (const child of node.children ?? []) listChoices(child, form)
}

/** Markdown → mdast: GFM and directives, with code fences safe inside containers. */
export function parseMarkdown(source: string): MdNode {
  const tree = parser.parse(hideColonsInFences(source)) as MdNode
  showColons(tree)
  keepSources(tree, source)
  listChoices(tree)
  return tree
}

export const MARKER: Record<string, string> = { textDirective: ':', leafDirective: '::', containerDirective: ':::' }

export function literalDirective(node: MdNode, label: MdNode[] | null) {
  const marker = MARKER[node.type]
  const attrs = Object.entries(node.attributes ?? {})
    .map(([k, v]) => (v ? `${k}="${v}"` : k))
    .join(' ')
  return `${marker}${node.name}${label ? `[${toString({ type: 'root', children: label } as any)}]` : ''}${attrs ? `{${attrs}}` : ''}`
}

/**
 * A title as text, where it is said rather than drawn (the tab, the overview, a menu, search, an
 * agent's status): a badge leaves it, it marks the title; any other inline directive keeps its
 * label (`:kbd[Enter]` says Enter), and one without a label or attributes is words as written
 * (the `:59` in `19:59`). One that ended the heading on the page (endTitles moved it to the
 * front) is said last, where it was written. Spaces trimmed and run together.
 */
export function titleText(nodes: MdNode[]): string {
  const said = (node: MdNode): string => {
    if (node.type === 'textDirective') {
      if (node.name === 'badge') return ' '
      // an inline directive's children are its label
      if (node.children?.length) return node.children.map(said).join('')
      return Object.keys(node.attributes ?? {}).length ? ' ' : literalDirective(node, null)
    }
    if (typeof node.value === 'string') return node.value
    if (typeof node.alt === 'string') return node.alt
    return (node.children ?? []).map(said).join('')
  }
  const ended = nodes.filter(n => n.data?.titleEnd)
  return [...nodes.filter(n => !n.data?.titleEnd), { type: 'text', value: ' ' }, ...ended]
    .map(said)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}
