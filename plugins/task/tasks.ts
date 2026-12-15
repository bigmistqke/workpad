// A task list's steps, in the log: its plan is a `task:plan` event on its page, `{ id, title,
// description, steps }`, the steps as data (PlanData); an older workpad stored `{ id, text }`, the
// markdown of a plan, which is turned into that data where the plan is read from the log (planOf,
// with legacy.ts) and nowhere else. Each step ticked is a `task:tick` event `{ id, step, reflection }`,
// whose time and author are the event's own. The list as it is read is the latest plan with the ticks
// laid over it (taskOf): a step is ticked when a tick has its title, and its count is the ticked
// steps out of all of them. `workpad task new` appends a plan, `workpad task tick` a tick (index.ts);
// the window draws the list from windowOf (window.ts).
import type { WpEvent } from '../../src/define.ts'
import { planFromMarkdown } from './legacy.ts'

// the event types, in state.ts
import { PLAN, TICK, UPDATE } from './state.ts'
export { PLAN, TICK }

/** A title as a step is found by: spaces run together, any case. */
export const titleKey = (title: string) => title.replace(/\s+/g, ' ').trim().toLowerCase()

// ---- a plan as data ----------------------------------------------------------------------------

/** A plan: its title in one line, a description if any, and its steps, each a title on one line. */
export interface PlanData {
  title: string
  description?: string
  steps: string[]
}

/**
 * A plan given to `workpad task new` as JSON: `{ "title": "<one line>", "description"?: "<text>",
 * "steps": ["<title>", …] }`. Null when `source` is not JSON (it doesn't start with `{`), such as
 * markdown. The plan and what is wrong in it: a field but those three, a step that is not a line of
 * text, no steps at all, a title twice.
 */
export function stepsFromJson(source: string): { plan: PlanData; problems: string[] } | null {
  if (!source.trimStart().startsWith('{')) return null
  const plan: PlanData = { title: '', steps: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch (err) {
    return { plan, problems: [`not JSON: ${(err as Error).message}`] }
  }
  const shape = '`{ "title": "<one line>", "description": "<text>", "steps": ["<title>", …] }`, `description` optional'
  const problems: string[] = []
  const { title, description, steps, ...rest } = (parsed ?? {}) as { title?: unknown; description?: unknown; steps?: unknown }
  for (const key of Object.keys(rest)) problems.push(`the plan has a field "${key}": it is ${shape}`)
  if (typeof title !== 'string' || !title.trim()) problems.push(`the plan has no title: it is ${shape}`)
  else if (title.includes('\n')) problems.push('the title is more than one line')
  else plan.title = title.trim()
  if (description !== undefined) {
    if (typeof description !== 'string') problems.push('the description is text')
    else if (description.trim()) plan.description = description.trim()
  }
  if (!Array.isArray(steps)) problems.push(`the plan has no steps: it is ${shape}`)
  else {
    steps.forEach((step: unknown, i) => {
      if (typeof step !== 'string' || !step.trim())
        problems.push(
          `step ${i + 1} is not a title, a line of text: a step is a string, and is done by \`workpad task tick\`, the plan has no status`,
        )
      else if (step.includes('\n')) problems.push(`step ${i + 1} is more than one line: it is the step's title`)
      else plan.steps.push(step.trim())
    })
    if (!steps.length) problems.push('there are no steps')
    const seen = new Set<string>()
    for (const s of plan.steps) {
      if (seen.has(titleKey(s))) problems.push(`two steps titled "${s}": \`workpad task tick\` finds a step by its title`)
      seen.add(titleKey(s))
    }
  }
  return { plan, problems }
}

/**
 * The plan a `task:plan` event holds, as data: its own when it has `steps`, else (an older workpad)
 * its markdown `text` turned into data (legacy.ts). Null when it is neither. This is where the old
 * shape ends: everything after works on a PlanData.
 */
function planOfEvent(data: Record<string, unknown>): PlanData | null {
  if (Array.isArray(data.steps)) {
    const description = typeof data.description === 'string' && data.description.trim() ? data.description.trim() : null
    return {
      title: typeof data.title === 'string' ? data.title : '',
      ...(description ? { description } : {}),
      steps: data.steps.filter((s): s is string => typeof s === 'string'),
    }
  }
  return typeof data.text === 'string' ? planFromMarkdown(data.text) : null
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
export function planOf(events: WpEvent[], page: string, id: string): { plan: PlanData; ticks: Map<string, Tick> } | null {
  let plan: PlanData | null = null
  const ticks = new Map<string, Tick>()
  for (const e of events) {
    if (e.page !== page || e.from !== 'cli' || e.data?.id !== id) continue
    if (e.type === PLAN) plan = planOfEvent(e.data) ?? plan
    else if (e.type === TICK && typeof e.data.step === 'string')
      ticks.set(titleKey(e.data.step), {
        step: e.data.step,
        reflection: typeof e.data.reflection === 'string' ? e.data.reflection : '',
        ts: e.ts,
        by: e.by ?? null,
      })
  }
  return plan == null ? null : { plan, ticks }
}

/** A step of a task list as it is read: its title, and its tick when it is ticked. */
export interface TaskStep {
  title: string
  tick: Tick | null
}

/** A task list as it is read: the plan with its ticks laid over it, its count and its title. */
export interface TaskSteps {
  plan: PlanData
  steps: TaskStep[]
  /** the plan's title, or null without one */
  title: string | null
  /** the step it is on: the first not ticked, or null when every step is */
  step: string | null
  n: number
  total: number
}

/** A plan with its ticks laid over it. */
export function stepsOfPlan(plan: PlanData, ticks: Map<string, Tick>): TaskSteps {
  const steps = plan.steps.map((title): TaskStep => ({ title, tick: ticks.get(titleKey(title)) ?? null }))
  return {
    plan,
    steps,
    title: plan.title || null,
    step: steps.find(s => !s.tick)?.title ?? null,
    n: steps.filter(s => s.tick).length,
    total: steps.length,
  }
}

/** The task list `id` on `page` as it is read, from the log; null without a plan. */
export function taskOf(events: WpEvent[], page: string, id: string): TaskSteps | null {
  const read = planOf(events, page, id)
  return read && stepsOfPlan(read.plan, read.ticks)
}

/** The task list as `task show` prints it: its title and description, then each step `[x]` with its time and reflection, or `[ ]`. */
export function textOf(task: TaskSteps): string {
  const lines = [task.plan.title, ...(task.plan.description ? ['', task.plan.description] : []), '']
  for (const { title, tick } of task.steps) {
    lines.push(tick ? `[x] ${title} (${stamp(new Date(tick.ts))})` : `[ ] ${title}`)
    if (tick?.reflection.trim()) lines.push(...tick.reflection.trim().split('\n').map(l => (l.trim() ? `    ${l}` : '')))
  }
  return lines.join('\n').trim()
}

/**
 * What is wrong with `plan` as a new plan, given the ticks so far: a ticked step it drops (found by
 * title). The ticked steps stay ticked: the plan has no status to untick them by.
 */
export function replanProblems(plan: PlanData, ticks: Map<string, Tick>): string[] {
  const keys = new Set(plan.steps.map(titleKey))
  const problems: string[] = []
  for (const [key, tick] of ticks)
    if (!keys.has(key)) problems.push(`it drops "${tick.step}", which is ticked: a ticked step stays in the plan`)
  return problems
}

/** The steps not ticked, as lines: `  - [ ] Title`. */
export const openLines = (task: TaskSteps) => task.steps.filter(s => !s.tick).map(s => `  - [ ] ${s.title}`)

// ---- the log of a task list ---------------------------------------------------------------------

/** A time of day as the log's stamps say it, `10:42`. */
export const clock = (ms: number) => stamp(new Date(ms)).slice(11)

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

/** A step as the window draws it. */
export interface WindowStep {
  title: string
  /** its tick, when it is ticked */
  tick: Tick | null
  /** the step it is on: the first not ticked */
  current: boolean
  /** what the agent logged while on it */
  log: LogLine[]
}

/** The task list `id` as its window draws it: its title, description, steps with their ticks and their log; null without a plan. */
export function windowOf(
  events: WpEvent[],
  page: string,
  id: string,
): { title: string | null; description: string | null; steps: WindowStep[] } | null {
  const task = taskOf(events, page, id)
  if (!task) return null
  const logs = logOf(events, page, id, task.steps.at(-1)?.title ?? null)
  return {
    title: task.title,
    description: task.plan.description ?? null,
    steps: task.steps.map(s => ({
      ...s,
      current: s.title === task.step,
      log: logs.get(titleKey(s.title)) ?? [],
    })),
  }
}

/**
 * What an agent wrote in a reflection or a log line, as markdown with no HTML in it: `<` and `&`
 * outside code spans become entities, so `<title>` or `<page>` shows as text instead of opening an
 * element that swallows the rest of the window. Bold, code and links still work.
 */
export const noHtml = (text: string): string =>
  text
    .split(/(`+[^`]*`+)/)
    .map((part, i) => (i % 2 ? part : part.replace(/&/g, '&amp;').replace(/</g, '&lt;')))
    .join('')
