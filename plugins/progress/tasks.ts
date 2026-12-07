// A progress's tasks: `.workpad/tasks/<id>.md`, a `:::timeline` whose steps are a task list (see
// the timeline's README), with a heading and a description above it if the agent likes. Its count is
// the ticked steps out of all of them, at any depth. `workpad task new` writes it. Text in, text
// out: the commands (index.ts) read and write the file.
import path from 'node:path'
import { parseMarkdown, type MdNode } from '../../src/pages/markdown.ts'

/** The folder of the tasks files, in the project's `.workpad/`. */
export const tasksDir = (wp: string) => path.join(wp, 'tasks')
/** A progress's tasks file, by its id. */
export const tasksFile = (wp: string, id: string) => path.join(tasksDir(wp), `${id}.md`)

export interface Step {
  /** the title line's words: without its marker, its box and its `:when` */
  title: string
  /** `[x]` true, `[ ]` false, a plain item null */
  checked: boolean | null
  /** 0 at the top, 1 for a sub step */
  depth: number
  node: MdNode
}

/** A list item's marker and the space after it: `- `, `  1. ` */
const MARKER = /^(\s*(?:[-*+]|\d+[.)])[ \t]+)(\[[ xX]\][ \t]*)?/

/** The title words of the line a step starts on. */
const titleOf = (line: string) =>
  line
    .replace(MARKER, '')
    .replace(/:when\[[^\]]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** The first `:::timeline` in the tree, at any depth. */
function timelineIn(node: MdNode): MdNode | null {
  for (const child of node.children ?? []) {
    if (child.type === 'containerDirective' && child.name === 'timeline') return child
    const found = timelineIn(child)
    if (found) return found
  }
  return null
}

const blank = (n: MdNode) =>
  (n.type === 'text' && !String(n.value ?? '').trim()) ||
  (n.type === 'html' && /^\s*<!--[\s\S]*-->\s*$/.test(String(n.value ?? '')))

/** The steps of a tasks file, in order, sub steps after their step; and what is wrong in it. */
export function stepsOf(source: string): { steps: Step[]; problems: string[] } {
  const lines = source.split('\n')
  const timeline = timelineIn(parseMarkdown(source))
  if (!timeline) return { steps: [], problems: ['no `:::timeline`: the tasks are a task list inside one'] }
  // the directive's label is its first child, a paragraph marked as one
  const content = (timeline.children ?? []).filter(n => !n.data?.directiveLabel && !blank(n))
  const problems: string[] = []
  if (!content.length || !content.every(n => n.type === 'list'))
    problems.push('the `:::timeline` holds a list and nothing else: `- [ ] <title>` for each step')
  const steps: Step[] = []
  const walk = (list: MdNode, depth: number) => {
    for (const item of list.children ?? []) {
      if (item.type !== 'listItem') continue
      const line = lines[item.position.start.line - 1] ?? ''
      steps.push({ title: titleOf(line), checked: item.checked ?? null, depth, node: item })
      for (const child of item.children ?? []) if (child.type === 'list') walk(child, depth + 1)
    }
  }
  for (const n of content) if (n.type === 'list') walk(n, 0)
  if (!steps.length && !problems.length) problems.push('the `:::timeline` has no steps')
  const seen = new Set<string>()
  for (const s of steps) {
    if (!s.title) problems.push('a step without a title: its first line is its title')
    else if (seen.has(s.title.toLowerCase()))
      problems.push(`two steps titled "${s.title}": \`workpad task tick\` finds a step by its title`)
    seen.add(s.title.toLowerCase())
  }
  return { steps, problems }
}

/** The ticked steps out of all of them. */
export function countOf(source: string): { n: number; total: number } {
  const { steps } = stepsOf(source)
  return { n: steps.filter(s => s.checked === true).length, total: steps.length }
}
