// A task list's steps, in the log: its plan is a `task:plan` event `{ id, text }` on its page, the
// markdown of a `:::timeline` whose steps are a task list (see the timeline's README), with a heading
// and a description above it if the agent likes. Each step ticked is a `task:tick` event `{ id, step,
// reflection }`, whose time and author are the event's own. The list as it is read is the latest
// plan with the ticks folded in (taskOf): each ticked step `[x]`, its `:when[<the tick's time>]`, and
// its reflection folded under it. Its count is the ticked steps out of all of them, at any depth, and
// its title the plan's first heading. `workpad task new` appends a plan, `workpad task tick` a tick
// (index.ts).
import { parseMarkdown, titleText, type MdNode } from '../../src/pages/parse.ts'
import type { WpEvent } from '../../src/define.ts'

// the event types, in state.ts: the browser reads them without the markdown parser
import { PLAN, TICK, UPDATE } from './state.ts'
export { PLAN, TICK }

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
const WHEN = /[ \t]*:when\[[^\]]*\]/g
const REFLECTION_OPEN = /^\s*<details><summary>How it went<\/summary>/
const REFLECTION_CLOSE = /<\/details>\s*$/

/** A title as a step is found by: spaces run together, any case. */
export const titleKey = (title: string) => title.replace(/\s+/g, ' ').trim().toLowerCase()

/** The title words of the line a step starts on. */
const titleOf = (line: string) => line.replace(MARKER, '').replace(WHEN, '').replace(/\s+/g, ' ').trim()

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

/** The steps of a plan, in order, sub steps after their step; and what is wrong in it. */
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
    else if (seen.has(titleKey(s.title)))
      problems.push(`two steps titled "${s.title}": \`workpad task tick\` finds a step by its title`)
    seen.add(titleKey(s.title))
  }
  return { steps, problems }
}

/** The ticked steps out of all of them. */
export function countOf(source: string): { n: number; total: number } {
  const { steps } = stepsOf(source)
  return { n: steps.filter(s => s.checked === true).length, total: steps.length }
}

/** The text of a plan's first heading, or null without one. */
export function titleOfPlan(source: string): string | null {
  const heading = (parseMarkdown(source).children ?? []).find(n => n.type === 'heading')
  return (heading && titleText(heading.children ?? [])) || null
}

/**
 * A plan without its first heading, which names it (titleOfPlan) where its name is shown apart (the
 * bar of its window): the heading's lines and the blank lines after them taken out.
 */
export function withoutTitle(source: string): string {
  const heading = (parseMarkdown(source).children ?? []).find(n => n.type === 'heading')
  if (!heading) return source
  const lines = source.split('\n')
  let end = heading.position.end.line
  while (end < lines.length && !lines[end]!.trim()) end++
  lines.splice(heading.position.start.line - 1, end - heading.position.start.line + 1)
  return lines.join('\n')
}

/** The parts a reflection must have, each a line that starts with its name and a colon. */
export const REFLECTION_PARTS = ['Happened', 'Why different', 'Next'] as const

/** The parts missing from a reflection: `**Happened:** …`, `Happened: …`, each with words after it. */
// the parts a tick needs: Why different is left out when the step went as planned
export const REQUIRED_PARTS = ['Happened', 'Next'] as const

export function missingParts(reflection: string): string[] {
  return REQUIRED_PARTS.filter(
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

// ---- the plan and its ticks ---------------------------------------------------------------------

/** A step ticked: its `task:tick`. */
export interface Tick {
  /** the step's title, as the plan had it when it was ticked */
  step: string
  reflection: string
  /** the event's time, and who ticked it */
  ts: string
  by: string | null
}

/** A task list's latest plan and its ticks (by titleKey), from the log; null without a plan. */
export function planOf(events: WpEvent[], page: string, id: string): { text: string; ticks: Map<string, Tick> } | null {
  let text: string | null = null
  const ticks = new Map<string, Tick>()
  for (const e of events) {
    if (e.page !== page || e.from !== 'cli' || e.data?.id !== id) continue
    if (e.type === PLAN && typeof e.data.text === 'string') text = e.data.text
    else if (e.type === TICK && typeof e.data.step === 'string')
      ticks.set(titleKey(e.data.step), {
        step: e.data.step,
        reflection: typeof e.data.reflection === 'string' ? e.data.reflection : '',
        ts: e.ts,
        by: e.by ?? null,
      })
  }
  return text == null ? null : { text, ticks }
}

/**
 * The lines of a step's own part: its first line, and its end (a line index, exclusive): before its
 * sub steps, else past its last line.
 */
function partOf(step: Step) {
  const first = step.node.position.start.line - 1
  const sub = (step.node.children ?? []).find((c: MdNode) => c.type === 'list')
  return { first, end: sub ? sub.position.start.line - 1 : step.node.position.end.line, sub: !!sub }
}

/** Take a step's `:when` and its folded reflection out of `lines`, in place; its new end. */
function bareStep(lines: string[], step: Step): number {
  let { first, end } = partOf(step)
  lines[first] = lines[first]!.replace(WHEN, '')
  for (let i = first + 1; i < end; i++) {
    if (!REFLECTION_OPEN.test(lines[i]!)) continue
    let j = i
    while (j < end - 1 && !REFLECTION_CLOSE.test(lines[j]!)) j++
    // and the blank line before it
    const from = i > first + 1 && !lines[i - 1]!.trim() ? i - 1 : i
    lines.splice(from, j + 1 - from)
    end -= j + 1 - from
    break
  }
  return end
}

/**
 * The plan with each ticked step folded in: `[x]`, a `:when[<at>]` at the end of its line, and the
 * reflection in a `<details>` under its description, before its sub steps. What a step already had
 * of these (a plan written from `workpad task show`) is replaced.
 */
export function fold(
  plan: string,
  ticks: Map<string, Tick>,
  at: (tick: Tick) => string = t => stamp(new Date(t.ts)),
  window?: { logs: Map<string, LogLine[]> },
): string {
  const lines = plan.split('\n')
  // the last step first: what changes is at or below a step's first line, so those above keep their place
  for (const step of stepsOf(plan).steps.toReversed()) {
    const tick = ticks.get(titleKey(step.title))
    const logged = window?.logs.get(titleKey(step.title)) ?? []
    if (!tick && !logged.length) continue
    const { first, sub } = partOf(step)
    const end = bareStep(lines, step)
    const line = lines[first]!
    const marker = MARKER.exec(line)!
    const indent = ' '.repeat(marker[1]!.length)
    if (tick) lines[first] = `${marker[1]}[x] ${line.slice(marker[0].length).trimEnd()} :when[${at(tick)}]`
    // the description's last line, past the blank lines before its sub steps
    let after = end
    while (after > first + 1 && !lines[after - 1]!.trim()) after--
    const body = tick ? tick.reflection.trim().split('\n') : []
    const folded = !tick
      ? []
      : window
        ? // in the window: its "Debrief", folded as its log is, each part its own line, set as a small table (style.css)
          [
            '',
            `${indent}<details class="wp-task-log wp-task-went"><summary>Debrief</summary>`,
            '',
            `${indent}<div class="wp-task-reflection">`,
            // its label without the colon: the column says it is one
            ...body.flatMap(l =>
              l.trim()
                ? [
                    '',
                    `${indent}${l.trim().replace(/^\*\*([^*]+?)(?::\*\*|\*\*:)/, (_, label: string) => `**${label === 'Happened' ? 'What happened' : label}**`)}`,
                  ]
                : [],
            ),
            '',
            `${indent}</div>`,
            '',
            `${indent}</details>`,
          ]
        : [
            '',
            `${indent}<details><summary>How it went</summary>`,
            '',
            ...body.map(l => (l.trim() ? `${indent}${l}` : '')),
            '',
            `${indent}</details>`,
          ]
    // what the agent logged while on it: folded, a line each with its time
    const log = logged.length
      ? [
          '',
          `${indent}<details class="wp-task-log"><summary>Log (${logged.length})</summary>`,
          '',
          `${indent}<div class="wp-task-loglines">`,
          '',
          ...logged.flatMap(l => [
            `${indent}**${stamp(new Date(l.ts)).slice(11)}** ${
              l.eta ? `ETA ${l.eta.from != null ? `${clock(l.eta.from)} → ` : ''}${clock(l.eta.to)}: ` : ''
            }${l.note}`,
            '',
          ]),
          `${indent}</div>`,
          '',
          `${indent}</details>`,
        ]
      : []
    // an HTML block runs to a blank line: one before the sub steps
    lines.splice(after, sub ? end - after : 0, ...folded, ...log, ...(sub ? [''] : []))
  }
  return lines.join('\n')
}

/** A time of day as the log's stamps say it, `10:42`. */
const clock = (ms: number) => stamp(new Date(ms)).slice(11)

/** A line the agent logged on a task list (`workpad task log`, `done`, `failed`): when, and what it said. */
export interface LogLine {
  ts: string
  note: string
  /** when the line set the ETA: the new one, and the old one when it moved it, ms since the epoch */
  eta?: { from?: number; to: number }
}

/**
 * The lines logged on task list `id`, by the step it was on then (titleKey; the last step once every
 * one is ticked). The update a tick writes along with it is no line of its own.
 */
export function logOf(events: WpEvent[], page: string, id: string, last: string | null): Map<string, LogLine[]> {
  const logs = new Map<string, LogLine[]>()
  let afterTick = false
  for (const e of events) {
    if (e.page !== page || e.from !== 'cli' || e.data?.id !== id) continue
    if (e.type === TICK) {
      afterTick = true
      continue
    }
    if (e.type !== UPDATE) continue
    const was = afterTick
    afterTick = false
    const note = typeof e.data.note === 'string' ? e.data.note.trim() : ''
    if (was || !note) continue
    const plan = e.data.plan as { step?: string | null } | undefined
    const step = plan?.step ?? last
    if (!step) continue
    const key = titleKey(step)
    const secs = typeof e.data.eta === 'number' ? e.data.eta : null
    const from = typeof e.data.etaFrom === 'string' ? Date.parse(e.data.etaFrom) : NaN
    const to = secs != null ? Date.parse(e.ts) + secs * 1000 : null
    const eta = to != null ? (Number.isFinite(from) ? { from, to } : { to }) : undefined
    logs.set(key, [...(logs.get(key) ?? []), { ts: e.ts, note, ...(eta ? { eta } : {}) }])
  }
  return logs
}

/** The task list `id` as its window shows it: its reflections set as small tables, and its log under each step; null without a plan. */
export function windowTextOf(events: WpEvent[], page: string, id: string): string | null {
  const plan = planOf(events, page, id)
  if (!plan) return null
  const steps = stepsOf(plan.text).steps
  const logs = logOf(events, page, id, steps.at(-1)?.title ?? null)
  return fold(plan.text, plan.ticks, undefined, { logs })
}

/** A task list as it is read: the plan with its ticks folded in, its count and its title. */
export interface TaskSteps {
  /** the folded markdown, for showing */
  text: string
  /** the plan's first heading, or null */
  title: string | null
  /** the step it is on: the first not ticked, or null when every step is */
  step: string | null
  n: number
  total: number
}

/** The task list `id` on `page` as it is read, from the log: its plan with its ticks folded in; null without a plan. */
export function taskOf(events: WpEvent[], page: string, id: string): TaskSteps | null {
  const plan = planOf(events, page, id)
  if (!plan) return null
  const text = fold(plan.text, plan.ticks)
  const { steps } = stepsOf(text)
  return {
    text,
    title: titleOfPlan(plan.text),
    step: steps.find(s => s.checked !== true)?.title ?? null,
    n: steps.filter(s => s.checked === true).length,
    total: steps.length,
  }
}

/**
 * What is wrong with `plan` as a new plan, given the ticks so far: a ticked step it drops or leaves
 * unticked (found by title), and a step `[x]` that no tick ticked.
 */
export function replanProblems(plan: string, ticks: Map<string, Tick>): string[] {
  const { steps } = stepsOf(plan)
  const byKey = new Map(steps.map(s => [titleKey(s.title), s]))
  const problems: string[] = []
  for (const [key, tick] of ticks) {
    const step = byKey.get(key)
    if (!step) problems.push(`it drops "${tick.step}", which is ticked: a ticked step stays in the plan`)
    else if (step.checked !== true) problems.push(`it unticks "${step.title}": a ticked step stays \`[x]\``)
  }
  for (const s of steps)
    if (s.checked === true && !ticks.has(titleKey(s.title)))
      problems.push(
        `"${s.title}" is \`[x]\` but no tick ticked it: \`workpad task tick\` ticks it, with its reflection`,
      )
  return problems
}

/** The steps not ticked, as lines: `  - [ ] Title`, a sub step a level in. */
export const openLines = (folded: string) =>
  stepsOf(folded)
    .steps.filter(s => s.checked !== true)
    .map(s => `  ${'  '.repeat(s.depth)}- [ ] ${s.title}`)

// ---- from a tasks file --------------------------------------------------------------------------

/**
 * A tasks file of an older workpad (`.workpad/tasks/<id>.md`, the plan with its ticks written in) as
 * what the log holds now: the plan, without the `:when` and the reflections of its ticked steps, and
 * a tick for each `[x]` step, at its `:when` (else `fallback`) with its reflection.
 */
export function fromTasksFile(
  source: string,
  fallback: Date,
): { plan: string; ticks: { step: string; reflection: string; ts: string }[] } {
  const lines = source.split('\n')
  const ticks: { step: string; reflection: string; ts: string }[] = []
  for (const step of stepsOf(source).steps.toReversed()) {
    if (step.checked !== true) continue
    const { first, end } = partOf(step)
    const when = /:when\[([^\]]*)\]/.exec(lines[first]!)?.[1]
    const time =
      when && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(when.trim()) ? new Date(when.trim().replace(' ', 'T')) : fallback
    let reflection = ''
    const open = lines.slice(first + 1, end).findIndex(l => REFLECTION_OPEN.test(l))
    if (open >= 0) {
      const body: string[] = []
      for (let i = first + 1 + open; i < end; i++) {
        body.push(lines[i]!)
        if (REFLECTION_CLOSE.test(lines[i]!)) break
      }
      const indent = MARKER.exec(lines[first]!)![1]!.length
      reflection = body
        .join('\n')
        .replace(REFLECTION_OPEN, '')
        .replace(REFLECTION_CLOSE, '')
        .split('\n')
        .map(l => l.slice(Math.min(indent, l.length - l.trimStart().length)))
        .join('\n')
        .trim()
    }
    bareStep(lines, step)
    ticks.unshift({ step: step.title, reflection, ts: (Number.isNaN(time.getTime()) ? fallback : time).toISOString() })
  }
  return { plan: lines.join('\n'), ticks }
}
