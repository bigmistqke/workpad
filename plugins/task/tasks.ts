// A task list's steps: `.workpad/tasks/<id>.md`, a `:::timeline` whose steps are a task list (see
// the timeline's README), with a heading and a description above it if the agent likes. Its count is
// the ticked steps out of all of them, at any depth. `workpad task new` writes it, `workpad task
// tick` ticks a step by its title, with a reflection folded under it. Text in, text out: the
// commands (index.ts) read and write the file.
import path from 'node:path'
import { parseMarkdown, type MdNode } from '../../src/pages/markdown.ts'

/** The folder of the tasks files, in the project's `.workpad/`. */
export const tasksDir = (wp: string) => path.join(wp, 'tasks')
/** A task list's tasks file, by its id. */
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

/** The parts a reflection must have, each a line that starts with its name and a colon. */
export const REFLECTION_PARTS = ['Happened', 'Why different', 'Next'] as const

/** The parts missing from a reflection: `**Happened:** …`, `Happened: …`, each with words after it. */
export function missingParts(reflection: string): string[] {
  return REFLECTION_PARTS.filter(
    part =>
      !new RegExp(`^[ \\t>*_-]*(?:\\*\\*|__)?${part}(?:\\*\\*|__)?[ \\t]*:(?:\\*\\*|__)?[ \\t]*[^\\s*_]`, 'im').test(
        reflection,
      ),
  )
}

/** `2026-12-07 18:40`, in local time. */
export function stamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`
}

/**
 * The tasks file with the step titled `title` ticked: `[x]`, a `:when[<at>]` at the end of its
 * line, and the reflection folded in a `<details>` under its description, before its sub steps.
 * Throws when there is no such step (saying which there are) or it is ticked already.
 */
export function tick(source: string, title: string, reflection: string, at: string): string {
  const { steps } = stepsOf(source)
  const want = title.replace(/\s+/g, ' ').trim().toLowerCase()
  const step = steps.find(s => s.title.toLowerCase() === want)
  if (!step)
    throw new Error(
      `no step titled "${title}". The steps:\n${steps.map(s => `  ${'  '.repeat(s.depth)}${s.title}`).join('\n')}`,
    )
  if (step.checked === true) throw new Error(`"${step.title}" is ticked already`)
  const lines = source.split('\n')
  const first = step.node.position.start.line - 1
  const line = lines[first]!
  const marker = MARKER.exec(line)!
  const indent = ' '.repeat(marker[1]!.length)
  lines[first] = `${marker[1]}[x] ${line.slice(marker[0].length).trimEnd()} :when[${at}]`
  // under its description: before its sub steps, else at its end
  const sub = (step.node.children ?? []).find((c: MdNode) => c.type === 'list')
  const end = sub ? sub.position.start.line - 1 : step.node.position.end.line
  // the description's last line, past the blank lines before its sub steps
  let after = end
  while (after > first + 1 && !lines[after - 1]!.trim()) after--
  const body = reflection.trim().split('\n')
  const folded = [
    '',
    `${indent}<details><summary>How it went</summary>`,
    '',
    ...body.map(l => (l.trim() ? `${indent}${l}` : '')),
    '',
    `${indent}</details>`,
    // an HTML block runs to a blank line: one before the sub steps
    ...(sub ? [''] : []),
  ]
  lines.splice(after, sub ? end - after : 0, ...folded)
  return lines.join('\n')
}
