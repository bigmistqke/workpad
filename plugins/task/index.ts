// Task lists: how far a long piece of work is, an event in the page's log and nothing in its text.
// The agent doing the work moves it with `workpad task move <page> <id> …` and ends it with `task
// done` or `task failed`, each of which appends an event and never edits the page; the id is only a
// name for the work. Its steps, when it has them, are a file of their own, `.workpad/tasks/<id>.md`
// (tasks.ts): `task new` writes it, `task tick` ticks a step and moves the task list. It shows where
// events show: a quiet toast on its page (client.ts), `workpad status`, the overview's line. See
// README.md; where each one stands is read from the log by state.ts, here, on the command line and in
// the browser alike.
//
// The server watches the log for task lists gone stale (past their ETA, or without an update for a
// while) and nudges the agent that last moved one: a `task:stale` event, handed out like an answer,
// so a channel pushes it and a `listen --wait` returns with it.
import fs from 'node:fs'
import path from 'node:path'
import { definePlugin, html, type Command, type CommandContext, type Plugin } from '@bigmistqke/workpad'
import { appendEvent, handle, handledIds, read } from '@bigmistqke/workpad/log'
import { builtinPublic } from '../../src/package.ts'
import {
  MINUTE,
  NUDGER,
  NUDGE_EVERY,
  STALE,
  STALE_AFTER,
  UPDATE,
  ended,
  isTaskId,
  keyOf,
  line,
  nudgesDue,
  openNudges,
  parseCount,
  parseMove,
  taskListsOf,
} from './state.ts'
import { countOf, missingParts, stamp, stepsOf, tasksFile, tick } from './tasks.ts'

export interface TaskOptions {
  /** a running task list without an update this long is stale, in ms (default 15 minutes) */
  staleAfter?: number
  /** a stale task list is nudged again at most this often, in ms (default 15 minutes) */
  nudgeEvery?: number
  /** how often the server looks for stale task lists, in ms (default a minute) */
  checkEvery?: number
  /** the time, for tests: ms since the epoch */
  now?: () => number
}

// one watch per log: a config loaded again sets the plugin up again, and takes over the watch
const watches = new Map<string, ReturnType<typeof setInterval>>()

/** Append the nudges due at `now` to the log in `file`; returns them. */
export function nudgeStale(file: string, now: number, options: TaskOptions = {}) {
  const due = nudgesDue(read(file).events, now, {
    staleAfter: options.staleAfter ?? STALE_AFTER,
    every: options.nudgeEvery ?? NUDGE_EVERY,
  })
  return due.map(n => appendEvent(file, n, 'cli', NUDGER))
}

/** Whether page `page` is there to show a task list: a page of `.workpad/pages/`, or a file of the repository. */
function pageExists(wp: string, dir: string, page: string) {
  if (page.startsWith('-/')) return fs.existsSync(path.join(dir, page.slice(2)))
  const pages = path.join(wp, 'pages')
  return fs.existsSync(path.join(pages, `${page}.md`)) || fs.existsSync(path.join(pages, page, 'index.md'))
}

const ID_RULE = (id: string) => `task list id ${JSON.stringify(id)}: letters, digits, - and _`

/** The page and id a command names first, checked; and the rest of its words. */
function target(ctx: CommandContext, usage: string, words = true): { page: string; id: string; rest: string[] } {
  const [name, id, ...rest] = ctx.positionals
  if (!name || !id || (words && !rest.length)) throw new Error(`usage: ${usage}`)
  if (!isTaskId(id)) throw new Error(ID_RULE(id))
  const page = ctx.page(name)
  if (!pageExists(ctx.project.wp, ctx.project.dir, page)) throw new Error(`no page ${page}`)
  return { page, id, rest }
}

/** `task done` and `task failed`: the task list ended, with a note. */
const end = (state: 'done' | 'failed'): Command => ({
  description: `end a task list as ${state}, with a note. Appends an event; the page is left as it is`,
  args: '<page|file> <id> ["<note>"]',
  run(ctx) {
    const { page, id, rest } = target(ctx, `workpad task ${state} <page> <id> "<note>"`, false)
    const tasks = readTasks(ctx.project.wp, id)
    const data = ended(state, rest)
    move(ctx, page, id, tasks == null ? data : { ...data, ...countOf(tasks) })
  },
})

export default function task(options: TaskOptions = {}): Plugin {
  const now = options.now ?? Date.now
  return definePlugin({
    name: 'task',
    public: builtinPublic('task'),
    events: {
      [UPDATE]: {
        description:
          'a task list moved (`workpad task move`, `done`, `failed`, `tick`): `{ id, n, total, note, eta, state }`, `n` and `total` null without a count, `eta` seconds from it, `state` running, done or failed',
      },
      [STALE]: {
        handOut: true,
        description:
          'the server nudges the agent that last moved a task list gone stale: `{ id, to, nudge, since, at }`, `to` that agent, `nudge` what to run. Moving the task list handles it',
      },
    },
    setup(ctx) {
      const file = path.join(ctx.project.wp, 'events.ndjson')
      clearInterval(watches.get(file))
      const timer = setInterval(() => {
        try {
          nudgeStale(file, now(), options)
        } catch (err) {
          console.error('task: looking for stale task lists failed:', err)
        }
      }, options.checkEvery ?? MINUTE)
      timer.unref()
      watches.set(file, timer)
      return {
        client: 'client.js',
        // when it counts as stale, for the page to grey it at the same time
        slots: () =>
          options.staleAfter != null
            ? { head: html`<meta name="wp-task" data-stale-after="${String(options.staleAfter)}" />` }
            : null,
      }
    },
    commands: {
      move: {
        description:
          'move a task list on a page, named by an id of your choosing: how far (`287/1413`), a note, and `--eta`. With a tasks file its count is the ticked steps. Appends an event; the page is left as it is',
        args: '<page|file> <id> [<n>/<total>] "<note>"',
        options: { eta: { type: 'string?', value: 'time', description: 'the time left: 20m, 90s, 1h30m' } },
        run(ctx) {
          const { page, id, rest } = target(ctx, 'workpad task move <page> <id> [<n>/<total>] "<note>" [--eta 20m]')
          const tasks = readTasks(ctx.project.wp, id)
          // with a tasks file, the count is its ticked steps: a count given is left out
          if (tasks != null && parseCount(rest[0]!)) {
            console.error(`workpad: ${id} has a tasks file: its count is the ticked steps, not ${rest[0]}`)
            rest.shift()
          }
          const data = parseMove(rest, (ctx.options.eta as string | undefined) ?? null)
          move(ctx, page, id, tasks == null ? data : { ...data, ...countOf(tasks) })
        },
      },
      done: end('done'),
      failed: end('failed'),
      new: {
        description:
          "write a task list's steps, `.workpad/tasks/<id>.md`: a `:::timeline` holding a task list, a heading and a description above it if you like. Checked as `workpad check` checks a page; nothing is written on a problem",
        args: '<id>',
        options: { file: { type: 'string', value: 'file|-', description: 'the markdown: a file, or - for standard input' } },
        async run(ctx) {
          const [id, ...extra] = ctx.positionals
          if (!id || extra.length || ctx.options.file === undefined)
            throw new Error('usage: workpad task new <id> --file <file|->')
          if (!isTaskId(id)) throw new Error(ID_RULE(id))
          const source = readInput(ctx.options.file as string, 'file')
          const problems = await tasksProblems(ctx, id, source)
          if (problems.length) {
            process.exitCode = 1
            console.error(`workpad: nothing written; the tasks of ${id}:\n${problems.map(p => `  ${p}`).join('\n')}`)
            return
          }
          const file = tasksFile(ctx.project.wp, id)
          const had = fs.existsSync(file)
          fs.mkdirSync(path.dirname(file), { recursive: true })
          fs.writeFileSync(file, source.endsWith('\n') ? source : `${source}\n`)
          const { n, total } = countOf(source)
          console.log(
            `${had ? 'replaced' : 'wrote'} ${path.relative(process.cwd(), file) || file}: ${n} / ${total} ticked. \`workpad task move <page> ${id} "<note>"\` shows it on a page, counted from it; \`workpad task tick ${id} "<title>" --reflection -\` ticks a step`,
          )
        },
      },
      tick: {
        description:
          "tick a step of a task list by its title: `[x]`, when, and the reflection (**Happened:**, **Why different:**, **Next:**) folded under it; moves the task list, and prints the steps still open",
        args: '<id> <title>',
        options: {
          reflection: {
            type: 'string?',
            value: 'file|-',
            description: 'the after-action reflection: **Happened:**, **Why different:** and **Next:**; a file, or - for standard input',
          },
          eta: { type: 'string?', value: 'time', description: 'the time left, as `workpad task move` takes it: 20m, 90s, 1h30m' },
        },
        run(ctx) {
          const [id, ...words] = ctx.positionals
          const title = words.join(' ').trim()
          if (!id || !title) throw new Error('usage: workpad task tick <id> <title> --reflection <file|->')
          if (!isTaskId(id)) throw new Error(ID_RULE(id))
          const source = readTasks(ctx.project.wp, id)
          if (source == null) throw new Error(`${id} has no tasks: \`workpad task new ${id} --file -\` writes them`)
          if (ctx.options.reflection == null)
            throw new Error(
              `a tick needs its reflection: --reflection - with **Happened:**, **Why different:** and **Next:**, each a line`,
            )
          const reflection = readInput(ctx.options.reflection as string, 'reflection')
          const missing = missingParts(reflection)
          if (missing.length)
            throw new Error(
              `the reflection lacks ${missing.map(m => `**${m}:**`).join(', ')}: it has three parts, each a line, **Happened:**, **Why different:** and **Next:**. Nothing was ticked`,
            )
          const next = tick(source, title, reflection, stamp(new Date()))
          fs.writeFileSync(tasksFile(ctx.project.wp, id), next)
          const step = stepsOf(source).steps.find(s => s.title.toLowerCase() === title.replace(/\s+/g, ' ').toLowerCase())!
          // the task list of that id moved last, on whichever page
          const latest = [...taskListsOf(read(ctx.eventsFile).events).values()]
            .filter(p => p.id === id)
            .sort((a, b) => b.ts.localeCompare(a.ts))[0]
          if (latest) {
            const data = parseMove([`ticked ${step.title}`], (ctx.options.eta as string | undefined) ?? null)
            move(ctx, latest.page, id, { ...data, ...countOf(next) })
          } else {
            const { n, total } = countOf(next)
            console.log(`ticked "${step.title}": ${n} / ${total}`)
            console.error(`workpad: task list ${id} is on no page yet: \`workpad task move <page> ${id} "<note>"\` shows it`)
          }
          const open = openLines(next)
          console.log(
            open.length
              ? `Still open:\n${open.join('\n')}`
              : `Every step is ticked. \`workpad task done ${latest?.page ?? '<page>'} ${id} "<note>"\` ends it`,
          )
        },
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}

/** A task list's tasks file, or null when it has none. */
function readTasks(wp: string, id: string): string | null {
  try {
    return fs.readFileSync(tasksFile(wp, id), 'utf8')
  } catch {
    return null
  }
}

/**
 * Move task list `id` on `page`: append its update, answer the nudges about it, and print where it
 * stands.
 */
function move(ctx: CommandContext, page: string, id: string, data: Record<string, unknown>) {
  const before = read(ctx.eventsFile).events
  const event = appendEvent(ctx.eventsFile, { page, type: UPDATE, data: { id, ...data } }, 'cli', ctx.agent)
  // moving it answers the nudges about it
  for (const e of openNudges(before, page, id, handledIds(before))) handle(ctx.eventsFile, e, ctx.agent)
  const p = taskListsOf([...before, event]).get(keyOf(page, id))!
  console.log(`${page}: ${line(p, Date.parse(event.ts))}`)
}

/** What `--file` or `--reflection` gives: a file, or `-` for standard input. */
function readInput(from: string, option: string): string {
  if (from === '-') return fs.readFileSync(0, 'utf8')
  if (!fs.existsSync(from)) throw new Error(`--${option} ${from}: no such file`)
  return fs.readFileSync(from, 'utf8')
}

/**
 * What is wrong in a tasks file: its shape (a `:::timeline` holding a task list, each step titled
 * once), then what a page's render says of it, from the project's server, as `workpad check` asks.
 */
export async function tasksProblems(ctx: CommandContext, id: string, source: string): Promise<string[]> {
  const { problems } = stepsOf(source)
  const res = await fetch(`${await ctx.server()}/api/blocks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-workpad-token': ctx.token },
    body: JSON.stringify({ page: `-/${path.relative(ctx.project.dir, tasksFile(ctx.project.wp, id))}`, texts: [source] }),
  })
  const out = (await res.json().catch(() => ({}))) as { problems?: string[][]; error?: string }
  if (!res.ok) throw new Error(`the server couldn't check it: ${out.error ?? res.statusText}`)
  return [...new Set([...problems, ...(out.problems?.[0] ?? [])])]
}

/** The steps not ticked, as lines: `  - [ ] Title`, a sub step a level in. */
const openLines = (source: string) =>
  stepsOf(source)
    .steps.filter(s => s.checked !== true)
    .map(s => `  ${'  '.repeat(s.depth)}- [ ] ${s.title}`)
