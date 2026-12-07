// Progress: how far a piece of work is, an event in the page's log and nothing in its text. The agent
// doing the work moves it with `workpad progress <page> <id> …`, which appends an event and never
// edits the page; the id is only a name for the work. It shows where events show: a quiet toast on
// its page (client.ts), `workpad status`, the overview's row. See README.md; where each one stands is
// read from the log by state.ts, here, on the command line and in the browser alike.
//
// The server watches the log for progress gone stale (past its ETA, or without an update for a
// while) and nudges the agent that last moved it: a `progress:stale` event, handed out like an
// answer, so a channel pushes it and a `listen --wait` returns with it.
import fs from 'node:fs'
import path from 'node:path'
import { definePlugin, html, type CommandContext, type Plugin } from '@bigmistqke/workpad'
import { appendEvent, handle, handledIds, read } from '@bigmistqke/workpad/log'
import { builtinPublic } from '../../src/package.ts'
import {
  MINUTE,
  NUDGER,
  NUDGE_EVERY,
  STALE,
  STALE_AFTER,
  UPDATE,
  isProgressId,
  keyOf,
  line,
  nudgesDue,
  openNudges,
  parseArgs,
  parseCount,
  progressOf,
} from './state.ts'
import { countOf, stepsOf, tasksFile } from './tasks.ts'

export interface ProgressOptions {
  /** a running progress without an update this long is stale, in ms (default 15 minutes) */
  staleAfter?: number
  /** a stale progress is nudged again at most this often, in ms (default 15 minutes) */
  nudgeEvery?: number
  /** how often the server looks for stale progress, in ms (default a minute) */
  checkEvery?: number
  /** the time, for tests: ms since the epoch */
  now?: () => number
}

// one watch per log: a config loaded again sets the plugin up again, and takes over the watch
const watches = new Map<string, ReturnType<typeof setInterval>>()

/** Append the nudges due at `now` to the log in `file`; returns them. */
export function nudgeStale(file: string, now: number, options: ProgressOptions = {}) {
  const due = nudgesDue(read(file).events, now, {
    staleAfter: options.staleAfter ?? STALE_AFTER,
    every: options.nudgeEvery ?? NUDGE_EVERY,
  })
  return due.map(n => appendEvent(file, n, 'cli', NUDGER))
}

/** Whether page `page` is there to show a progress: a page of `.workpad/pages/`, or a file of the repository. */
function pageExists(wp: string, dir: string, page: string) {
  if (page.startsWith('-/')) return fs.existsSync(path.join(dir, page.slice(2)))
  const pages = path.join(wp, 'pages')
  return fs.existsSync(path.join(pages, `${page}.md`)) || fs.existsSync(path.join(pages, page, 'index.md'))
}

export default function progress(options: ProgressOptions = {}): Plugin {
  const now = options.now ?? Date.now
  return definePlugin({
    name: 'progress',
    public: builtinPublic('progress'),
    events: {
      [UPDATE]: {
        description:
          'a progress moved (`workpad progress`): `{ id, n, total, note, eta, state }`, `n` and `total` null without a count, `eta` seconds from it, `state` running, done or failed',
      },
      [STALE]: {
        handOut: true,
        description:
          'the server nudges the agent that last moved a progress gone stale: `{ id, to, nudge, since, at }`, `to` that agent, `nudge` what to run. Moving the progress handles it',
      },
    },
    setup(ctx) {
      const file = path.join(ctx.project.wp, 'events.ndjson')
      clearInterval(watches.get(file))
      const timer = setInterval(() => {
        try {
          nudgeStale(file, now(), options)
        } catch (err) {
          console.error('progress: looking for stale progress failed:', err)
        }
      }, options.checkEvery ?? MINUTE)
      timer.unref()
      watches.set(file, timer)
      return {
        client: 'client.js',
        // when it counts as stale, for the page to grey it at the same time
        slots: () =>
          options.staleAfter != null
            ? { head: html`<meta name="wp-progress" data-stale-after="${String(options.staleAfter)}" />` }
            : null,
      }
    },
    commands: {
      '': {
        description:
          'move a progress on a page, named by an id of your choosing: how far (`287/1413`), a note, and `--eta`; or `done`, `failed`. Appends an event; the page is left as it is',
        args: '<page|file> <id> [<n>/<total> | done | failed] "<note>"',
        options: { eta: { type: 'string?', value: 'time', description: 'the time left: 20m, 90s, 1h30m' } },
        run(ctx) {
          const [target, id, ...rest] = ctx.positionals
          if (!target || !id || !rest.length)
            throw new Error(
              'usage: workpad progress <page> <id> <n>/<total> "<note>" [--eta 20m], or <page> <id> "<note>", <page> <id> done|failed "<note>"',
            )
          if (!isProgressId(id)) throw new Error(`progress id ${JSON.stringify(id)}: letters, digits, - and _`)
          const page = ctx.page(target)
          if (!pageExists(ctx.project.wp, ctx.project.dir, page)) throw new Error(`no page ${page}`)
          const tasks = readTasks(ctx.project.wp, id)
          // with a tasks file, the count is its ticked steps: a count given is left out
          if (tasks != null && parseCount(rest[0]!)) {
            console.error(`workpad: ${id} has a tasks file: its count is the ticked steps, not ${rest[0]}`)
            rest.shift()
          }
          const data = parseArgs(rest, (ctx.options.eta as string | undefined) ?? null)
          move(ctx, page, id, tasks == null ? data : { ...data, ...countOf(tasks) })
        },
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}

/** A progress's tasks file, or null when it has none. */
function readTasks(wp: string, id: string): string | null {
  try {
    return fs.readFileSync(tasksFile(wp, id), 'utf8')
  } catch {
    return null
  }
}

/**
 * Move progress `id` on `page`: append its update, answer the nudges about it, and print where it
 * stands; and say so when the page shows no marker for it.
 */
function move(ctx: CommandContext, page: string, id: string, data: Record<string, unknown>) {
  const before = read(ctx.eventsFile).events
  const event = appendEvent(ctx.eventsFile, { page, type: UPDATE, data: { id, ...data } }, 'cli', ctx.agent)
  // moving it answers the nudges about it
  for (const e of openNudges(before, page, id, handledIds(before))) handle(ctx.eventsFile, e, ctx.agent)
  const p = progressOf([...before, event]).get(keyOf(page, id))!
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

/**
 * `workpad task new <id>` writes a progress's tasks file. The progress plugin reads it for its
 * count (README.md).
 */
export function task(): Plugin {
  return definePlugin({
    name: 'task',
    docs: () => "A progress's tasks, `.workpad/tasks/<id>.md`: see **Tasks** in `workpad docs progress`.\n",
    commands: {
      new: {
        description:
          "write a progress's tasks, `.workpad/tasks/<id>.md`: a `:::timeline` holding a task list, a heading and a description above it if you like. Checked as `workpad check` checks a page; nothing is written on a problem",
        args: '<id>',
        options: { file: { type: 'string', value: 'file|-', description: 'the markdown: a file, or - for standard input' } },
        async run(ctx) {
          const [id, ...extra] = ctx.positionals
          if (!id || extra.length || ctx.options.file === undefined)
            throw new Error('usage: workpad task new <id> --file <file|->')
          if (!isProgressId(id)) throw new Error(`progress id ${JSON.stringify(id)}: letters, digits, - and _`)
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
            `${had ? 'replaced' : 'wrote'} ${path.relative(process.cwd(), file) || file}: ${n} / ${total} ticked. \`workpad progress <page> ${id} …\` counts from it`,
          )
        },
      },
    },
  })
}
