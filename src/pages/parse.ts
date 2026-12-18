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

/** Markdown → mdast: GFM and directives, with code fences safe inside containers. */
export function parseMarkdown(source: string): MdNode {
  const tree = parser.parse(hideColonsInFences(source)) as MdNode
  showColons(tree)
  keepSources(tree, source)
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
