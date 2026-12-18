/**
 * `workpad migrate` for the tasks files of an older workpad: moves them into the log.
 *
 * `workpad migrate` for the tasks files of an older workpad: `.workpad/tasks/<id>.md`, a task list's
 * plan with its ticks written in, becomes what the log holds now (tasks.ts): a `task:plan` event on the
 * page the task list of that id last moved on, and a `task:tick` for each ticked step, at its `:when`
 * time with its reflection. Then the file goes, and the folder with its last one.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { readEvents } from '../../src/events.ts'
import { taskListsOf } from './state.ts'
import { fromTasksFile } from './legacy.ts'
import { PLAN, TICK, planOf } from './tasks.ts'

export interface TasksFileMigration {
  /** the tasks file */
  file: string
  id: string
  /** the page its events go on; null when no task list of its id moved anywhere */
  page: string | null
  /** how many steps it has ticked */
  ticks: number
  /** why it is left as it is, when it is */
  skipped: string | null
}

/**
 * The tasks files in `.workpad/tasks/` of the project at `wp`, each as what it becomes in the log at
 * `eventsFile`; `write`: appends their events and removes them.
 */
export function migrateTasksFiles(wp: string, eventsFile: string, write: boolean): TasksFileMigration[] {
  const dir = path.join(wp, 'tasks')
  let names: string[]
  try {
    names = fs
      .readdirSync(dir)
      .filter(n => n.endsWith('.md'))
      .sort()
  } catch {
    return []
  }
  const events = readEvents(eventsFile)
  const lists = [...taskListsOf(events).values()]
  const out = names.map((name): TasksFileMigration => {
    const file = path.join(dir, name)
    const id = name.slice(0, -'.md'.length)
    // the page its task list moved on last
    const page = lists.filter(l => l.id === id).sort((a, b) => b.ts.localeCompare(a.ts))[0]?.page ?? null
    const stat = fs.statSync(file)
    const { plan, ticks } = fromTasksFile(fs.readFileSync(file, 'utf8'), stat.mtime)
    const skipped = !page
      ? `no task list ${id} moved on any page: \`workpad task new <page> ${id} --file ${path.relative(process.cwd(), file)}\` plans it on one`
      : planOf(events, page, id)
        ? `${id} on ${page} has a plan in the log already`
        : null
    if (write && page && !skipped) {
      // the plan when the file was made, before its ticks
      const made = [stat.birthtime, stat.mtime, ...ticks.map(t => new Date(t.ts))].reduce((a, b) => (b < a ? b : a))
      const lines = [
        line(made.toISOString(), page, PLAN, { id, ...plan }),
        ...ticks.map(t => line(t.ts, page, TICK, { id, step: t.step, reflection: t.reflection })),
      ]
      fs.appendFileSync(eventsFile, lines.join(''))
      fs.rmSync(file)
    }
    return { file, id, page, ticks: ticks.length, skipped }
  })
  if (write && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
  return out
}

/** An event's line in the log, at `ts`, as the command line writes it. */
function line(ts: string, page: string, type: string, data: Record<string, unknown>) {
  const id = `${Date.parse(ts).toString(36)}-${crypto.randomBytes(3).toString('hex')}`
  return `${JSON.stringify({ id, ts, page, type, action: null, data, from: 'cli' })}\n`
}
