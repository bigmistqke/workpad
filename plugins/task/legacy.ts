/**
 * Reads the plans an older workpad stored, for `workpad migrate`.
 *
 * Plans an older workpad stored, for `workpad migrate`: a `task:plan` event `{ id, text }`, the
 * markdown of a plan (a heading, a description, a `:::timeline` holding a task list; src/migrate-log.ts),
 * and a tasks file (`.workpad/tasks/<id>.md`, migrate.ts), the same with its ticks written in. They are
 * read line by line, without the markdown parser, into the data a plan is now (tasks.ts `PlanData`);
 * this is the only place that knows the markdown.
 *
 * What the data has no place for is left out: a step's own text under its title, a sub step's
 * level (its steps come after their step, as steps of their own), what follows the timeline, and the
 * box of a step (a step is ticked by its tick, not by its plan).
 */
import type { PlanData } from './tasks.ts'

/** A list item: its marker (with its indent), its box if any, and what follows: a step's line. */
const ITEM = /^(\s*(?:[-*+]|\d+[.)])[ \t]+)(?:\[([ xX])\][ \t]*)?(.*)$/
const WHEN = /[ \t]*:when\[[^\]]*\]/g
const REFLECTION_OPEN = /^\s*<details><summary>How it went<\/summary>/
const REFLECTION_CLOSE = /<\/details>\s*$/
const FENCE = /^\s*(```|~~~)/

const words = (s: string) => s.replace(WHEN, '').replace(/\s+/g, ' ').trim()

/** Where a plan's first `:::timeline` is, as line indexes: its opening line, and its closing one (exclusive end of its content). */
function timelineRange(lines: string[]): { open: number; to: number } | null {
  let open = -1
  let colons = 0
  for (let i = 0; i < lines.length; i++) {
    if (open < 0) {
      const m = /^(:{3,})timeline\b/.exec(lines[i]!)
      if (m) [open, colons] = [i, m[1]!.length]
    } else if (new RegExp(`^:{${colons}}\\s*$`).test(lines[i]!)) return { open, to: i }
  }
  return open < 0 ? null : { open, to: lines.length }
}

interface Item {
  title: string
  checked: boolean | null
  /** the line it starts on, and where its own part ends: the next step's line, or the timeline's end */
  first: number
  end: number
}

/** The steps in a timeline's lines, all depths in order; what is in a reflection's `<details>` or a code fence is no step. */
function itemsIn(lines: string[], from: number, to: number): Item[] {
  const items: Item[] = []
  let skipping: 'details' | 'fence' | null = null
  for (let i = from; i < to; i++) {
    const line = lines[i]!
    if (skipping === 'details') {
      if (REFLECTION_CLOSE.test(line)) skipping = null
      continue
    }
    if (skipping === 'fence') {
      if (FENCE.test(line)) skipping = null
      continue
    }
    if (REFLECTION_OPEN.test(line)) {
      if (!REFLECTION_CLOSE.test(line.replace(REFLECTION_OPEN, ''))) skipping = 'details'
      continue
    }
    if (FENCE.test(line)) {
      skipping = 'fence'
      continue
    }
    const m = ITEM.exec(line)
    if (m) items.push({ title: words(m[3]!), checked: m[2] == null ? null : m[2] !== ' ', first: i, end: to })
  }
  items.forEach((item, k) => {
    if (items[k + 1]) item.end = items[k + 1]!.first
  })
  return items
}

/** A plan's markdown as data: its first heading the title, the text before the timeline the description, the items in it the steps. */
export function planFromMarkdown(text: string): PlanData {
  const lines = text.split('\n')
  const range = timelineRange(lines)
  const before = lines.slice(0, range ? range.open : lines.length)
  const at = before.findIndex(l => /^#{1,6}\s/.test(l))
  const title = at >= 0 ? words(before[at]!.replace(/^#{1,6}\s+/, '').replace(/\s+#+\s*$/, '')) : ''
  const description = before
    .filter((_, i) => i !== at)
    .join('\n')
    .trim()
  const steps = range ? itemsIn(lines, range.open + 1, range.to).map(i => i.title) : []
  return { title, ...(description ? { description } : {}), steps: steps.filter(Boolean) }
}

/**
 * A tasks file of an older workpad as what the log holds now: the plan, and a tick for each `[x]`
 * step, at its `:when` (else `fallback`) with its reflection.
 */
export function fromTasksFile(
  source: string,
  fallback: Date,
): { plan: PlanData; ticks: { step: string; reflection: string; ts: string }[] } {
  const lines = source.split('\n')
  const range = timelineRange(lines)
  const ticks: { step: string; reflection: string; ts: string }[] = []
  for (const item of range ? itemsIn(lines, range.open + 1, range.to) : []) {
    if (item.checked !== true || !item.title) continue
    const when = /:when\[([^\]]*)\]/.exec(lines[item.first]!)?.[1]
    const time =
      when && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(when.trim()) ? new Date(when.trim().replace(' ', 'T')) : fallback
    let reflection = ''
    const open = lines.slice(item.first + 1, item.end).findIndex(l => REFLECTION_OPEN.test(l))
    if (open >= 0) {
      const body: string[] = []
      for (let i = item.first + 1 + open; i < item.end; i++) {
        body.push(lines[i]!)
        if (REFLECTION_CLOSE.test(lines[i]!)) break
      }
      const indent = ITEM.exec(lines[item.first]!)![1]!.length
      reflection = body
        .join('\n')
        .replace(REFLECTION_OPEN, '')
        .replace(REFLECTION_CLOSE, '')
        .split('\n')
        .map(l => l.slice(Math.min(indent, l.length - l.trimStart().length)))
        .join('\n')
        .trim()
    }
    ticks.push({ step: item.title, reflection, ts: (Number.isNaN(time.getTime()) ? fallback : time).toISOString() })
  }
  return { plan: planFromMarkdown(source), ticks }
}
