/**
 * The task plugin: how far a long piece of work is, kept in the page's log.
 *
 * Task lists: how far a long piece of work is, an event in the page's log and nothing in its text.
 * The agent doing the work plans it with `workpad task new`, logs it with `workpad task log <page>
 * <id> …` and ends it with `task done` or `task failed`, each of which appends an event and never
 * edits the page (and refuses a task list without a plan); the id is only a name for the work. Its
 * steps are in the log too (tasks.ts): `task new` appends
 * a plan, `task tick` a tick of one of its steps and moves the task list, `task show` prints the plan
 * with its ticks, and `GET /api/task/<page>/<id>` serves that text. It shows where
 * events show: a quiet toast on its page (client.ts), `workpad status`, the overview's line. See
 * README.md; where each one stands is read from the log by state.ts, here, on the command line and in
 * the browser alike.
 *
 * The server watches the log for task lists gone stale (without an update for a while) and nudges the agent that last moved one: a `task:stale` event, handed out like an answer,
 * so a channel pushes it and a `listen --wait` returns with it. A task list past its ETA (`--eta`)
 * is nudged the same way, with a `task:overdue` event.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  definePlugin,
  html,
  renameAttribute,
  step,
  type Block,
  type Command,
  type CommandContext,
  type DirectiveContext,
  type ServerContext,
  type Plugin,
} from '@bigmistqke/workpad'
import { appendEvent, chatNew, handle, handledIds, read } from '@bigmistqke/workpad/log'
import type { TaskBlockProps } from './block.ts'
import { builtinPublic } from '../../src/package.ts'
import { route } from '../../src/routes.ts'
import {
  MINUTE,
  NUDGER,
  NUDGE_EVERY,
  OVERDUE,
  STALE,
  STALE_AFTER,
  UPDATE,
  CHAT_SOURCE,
  chatOf,
  ended,
  isTaskId,
  keyOf,
  line,
  nudgesDue,
  openNudges,
  parseCount,
  parseMove,
  taskListsOf,
  taskOfChat,
  PLAN,
  TICK,
} from './state.ts'

/** The plans' reading (tasks.ts), loaded by what reads a plan: no command but this plugin's needs it. */
const plans = () => import('./tasks.ts')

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

/** Append the nudges due at `now` (stale, and past the ETA) to the log in `file`; returns them. */
export function nudgeStale(file: string, now: number, options: TaskOptions = {}) {
  const due = nudgesDue(read(file).events, now, {
    staleAfter: options.staleAfter ?? STALE_AFTER,
    every: options.nudgeEvery ?? NUDGE_EVERY,
  })
  return due.map(n => appendEvent(file, n, 'cli', NUDGER))
}

/** Whether page `page` is there to show a task list: a page of `.workpad/pads/`, or a file of the repository. */
function pageExists(wp: string, dir: string, page: string) {
  if (page.startsWith('-/')) return fs.existsSync(path.join(dir, page.slice(2)))
  const pages = path.join(wp, 'pads')
  return fs.existsSync(path.join(pages, `${page}.md`)) || fs.existsSync(path.join(pages, page, 'index.md'))
}

const ID_RULE = (id: string) => `task list id ${JSON.stringify(id)}: letters, digits, - and _`

/** The page and id a command names first, checked; and the rest of its words. */
function target(
  ctx: CommandContext,
  usage: string,
  words = true,
  noPage = (page: string, _id: string) => `no pad ${page}`,
): { page: string; id: string; rest: string[] } {
  const [name, id, ...rest] = ctx.positionals
  if (!name || !id || (words && !rest.length)) throw new Error(`usage: ${usage}`)
  if (!isTaskId(id)) throw new Error(ID_RULE(id))
  const page = ctx.pad(name)
  if (!pageExists(ctx.project.wp, ctx.project.dir, page)) throw new Error(noPage(page, id))
  return { page, id, rest }
}

/** How a task list gets the page it needs: `workpad new`, then the task list on it. */
const MAKE_PAGE = (id: string) =>
  `a task list needs a pad to show on: make one with \`workpad new <topic>\`, then \`workpad task new <topic> ${id} --file -\``

/** `task done` and `task failed`: the task list ended, with a note. */
const end = (state: 'done' | 'failed'): Command => ({
  description: `end a task list as ${state}, with a note. Appends an event; the pad is left as it is`,
  args: '<pad|file> <id> ["<note>"]',
  async run(ctx) {
    const { page, id, rest } = target(ctx, `workpad task ${state} <pad> <id> "<note>"`, false)
    await move(ctx, page, id, ended(state, rest))
  },
})

/**
 * `ctx.task(pad, id)` in any plugin's block (Plugin.context): the HTML the `::task` block renders
 * for task list `id` on `pad`. `pad` null, undefined or left out (`ctx.task(id)`) is the block's own pad.
 */
declare module '@bigmistqke/workpad' {
  interface DirectiveContext {
    task(id: string): Promise<string>
    task(pad: string | null | undefined, id: string): Promise<string>
  }
  interface FenceContext {
    task(id: string): Promise<string>
    task(pad: string | null | undefined, id: string): Promise<string>
  }
}

/** The plugin's migration steps (src/steps.ts). */
export const migrations = [
  // `::task{page=}` is `pad=`, once the pads are in pads/
  step(1, '::task{page=} is pad=', { after: { workpad: 1 }, blocks: { task: b => renameAttribute(b, 'page', 'pad') } }),
]

const quote = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** Plugin.context's `task`: the `::task` block for `id` on `pad` (the block's own when left out), rendered by the block's context. */
function taskHtml(ctx: ServerContext, ...args: [string] | [string | null | undefined, string]): Promise<string> {
  const [pad, id] = args.length === 1 ? [null, args[0]] : args
  return ctx.markdown(`::task{id="${quote(id ?? '')}"${pad ? ` pad="${quote(pad)}"` : ''}}`)
}

/**
 * `::task{id=<id> pad=<pad>}`: task list `id`'s window in the pad, the one its card docks, live
 * (block.ts); `pad` the pad it was planned on, by default the block's own. An island: the server
 * renders nothing of it, the browser draws it from the log.
 */
const taskBlock: Block<TaskBlockProps> = {
  menu: { group: 'show', summary: "a task list's window, live" },
  attrs: ['id', 'pad'],
  props: ctx => {
    const c = ctx as DirectiveContext
    const id = c.attrs.id ?? ''
    if (!id) c.problem('`::task` needs the task list\'s id: `::task{id=<id>}`')
    else if (!isTaskId(id)) c.problem(`\`::task\` reads ${ID_RULE(id)}`)
    return { id, pad: c.attrs.pad || c.pad }
  },
  html: () => '',
  client: 'block.js',
}

export default function task(options: TaskOptions = {}): Plugin {
  const now = options.now ?? Date.now
  return definePlugin({
    name: 'task',
    public: builtinPublic('task'),
    // its window has no ↖ (window.ts)
    style: 'style.css',
    blocks: { task: taskBlock },
    context: { task: taskHtml },
    // its chat is drawn only in its window, which a page shows docked (`?dock=task:<id>`)
    chats: {
      view: chat => {
        const id = taskOfChat(chat)
        return id ? { dock: `task:${id}` } : null
      },
    },
    events: {
      [UPDATE]: {
        description:
          'a task list moved (`workpad task log`, `done`, `failed`, `tick`): `{ id, n, total, note, eta, etaFrom, state, plan }`, `n` and `total` null without a count, `eta` seconds from it when this update set the ETA (null when it kept it), `etaFrom` when it moved an ETA: the old one, a time, `state` running, done or failed, `plan` `{ title, step }` with a plan: its first heading and the first step not ticked',
      },
      [PLAN]: {
        description:
          "a task list's steps planned (`workpad task new`): `{ id, title, description?, steps }`, `steps` an array of titles. The latest of its pad and id is its plan",
      },
      [TICK]: {
        description:
          "a step of a task list ticked (`workpad task tick`): `{ id, step, reflection }`, `step` its title in the plan; its time and author are the event's",
      },
      [OVERDUE]: {
        handOut: true,
        description:
          'the server nudges the agent that last moved a running task list past its ETA (one nudge per list, `task:overdue` or else `task:stale`, never both): `{ id, to, nudge, since, at }`, `to` that agent, `nudge` what to run. Moving the task list handles it',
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
        routes: {
          // a task list as it is read, its plan with its ticks folded in: for a page to show it
          'GET /*': route(
            {
              description:
                'a task list as it is read, `/api/task/<pad>/<id>`: its title, description and steps, each ticked one with its time and reflection, as text',
            },
            async req => {
              const { taskOf, textOf } = await plans()
              const parts = new URL(req.url).pathname.split('/').slice(3).map(decodeURIComponent)
              const id = parts.pop() ?? ''
              const steps = parts.length ? taskOf(read(file).events, parts.join('/'), id) : null
              if (!steps) return new Response(`no task list ${id} with a plan on ${parts.join('/')}\n`, { status: 404 })
              return new Response(textOf(steps), { headers: { 'content-type': 'text/plain; charset=utf-8' } })
            },
          ),
        },
        // when it counts as stale, for the page to grey it at the same time
        slots: () =>
          options.staleAfter != null
            ? { head: html`<meta name="wp-task" data-stale-after="${String(options.staleAfter)}" />` }
            : null,
      }
    },
    commands: {
      log: {
        description:
          'log a line on a task list on a pad, named by an id of your choosing. It needs its plan (`task new`), and its count is the ticked steps (a count given is left out). Appends an event; the pad is left as it is',
        args: '<pad|file> <id> [<n>/<total>] "<note>"',
        options: {
          eta: {
            type: 'string?',
            value: 'time',
            description:
              'the time left: 20m, 90s, 1h30m. It holds, counted from this line, until a new --eta or the end of the task list; a line without it keeps it',
          },
        },
        async run(ctx) {
          const { planOf } = await plans()
          const { page, id, rest } = target(ctx, 'workpad task log <pad> <id> [<n>/<total>] "<note>" [--eta 20m]')
          if (!planOf(read(ctx.eventsFile).events, page, id)) throw noPlan(page, id)
          // the count is its ticked steps: a count given is left out
          if (parseCount(rest[0]!)) {
            console.error(`workpad: ${id} has a plan: its count is the ticked steps, not ${rest[0]}`)
            rest.shift()
          }
          const data = parseMove(rest, (ctx.options.eta as string | undefined) ?? null)
          // an ETA that moves an existing one records the old: the list's window shows the move
          const was = taskListsOf(read(ctx.eventsFile).events).get(keyOf(page, id))
          await move(
            ctx,
            page,
            id,
            data.eta != null && was?.due != null ? { ...data, etaFrom: new Date(was.due).toISOString() } : data,
          )
        },
      },
      done: end('done'),
      failed: end('failed'),
      new: {
        description:
          "plan a task list's steps on a pad: JSON, `{ title, description?, steps }`: `title` one line, `description` text, `steps` an array of titles, each one line; a step's state comes from `task tick`, not the plan. Markdown is refused. Appends a `task:plan` event; checked against the steps ticked so far, and nothing is appended on a problem",
        args: '<pad|file> <id>',
        options: {
          file: {
            type: 'string',
            value: 'file|-',
            description: 'the steps as JSON: a file, or - for standard input',
          },
        },
        async run(ctx) {
          // only an id: no task list without a page, for now
          if (ctx.positionals.length === 1) {
            const [id] = ctx.positionals as [string]
            throw new Error(MAKE_PAGE(isTaskId(id) ? id : '<id>'))
          }
          if (ctx.options.file === undefined || ctx.positionals.length !== 2)
            throw new Error('usage: workpad task new <pad> <id> --file <file|->')
          const { page, id } = target(
            ctx,
            'workpad task new <pad> <id> --file <file|->',
            false,
            (page, id) => `no pad ${page}; ${MAKE_PAGE(id)}`,
          )
          const { planOf, replanProblems, stepsFromJson, taskOf } = await plans()
          const input = readInput(ctx.options.file as string, 'file')
          // the plan as JSON; markdown is refused
          const json = stepsFromJson(input)
          if (!json)
            throw new Error(
              'nothing appended; the plan is JSON, `{ "title": "<one line>", "steps": ["<title>", …] }`, not markdown',
            )
          const before = planOf(read(ctx.eventsFile).events, page, id)
          // the steps already ticked stay ticked: a re-plan is only checked for dropping one
          const problems = json.problems.length ? json.problems : replanProblems(json.plan, before?.ticks ?? new Map())
          // thrown, so the command exits 1 (an exit code a plugin's command sets is not kept)
          if (problems.length)
            throw new Error(`nothing appended; the plan of ${id}:\n${problems.map(p => `  ${p}`).join('\n')}`)
          appendEvent(
            ctx.eventsFile,
            { pad: page, type: PLAN, data: { id, ...json.plan } },
            'cli',
            ctx.agent,
          )
          // its chat's birth, once (state.ts chatOf): drawn by the task list's window, not the page's
          // markdown, so it is never gone from the page (plugins/chat)
          chatNew(ctx.eventsFile, page, [chatOf(id)], CHAT_SOURCE, ctx.agent)
          // a task list shows as its updates say (state.ts): its first one comes with its plan, so its
          // card is on the page from the moment it is planned, not from its first log
          const events = read(ctx.eventsFile).events
          if (!taskListsOf(events).has(keyOf(page, id)))
            appendEvent(
              ctx.eventsFile,
              { pad: page, type: UPDATE, data: { id, ...planned(taskOf(events, page, id)!) } },
              'cli',
              ctx.agent,
            )
          const { n, total } = taskOf(read(ctx.eventsFile).events, page, id)!
          console.log(
            `${before ? 'replanned' : 'planned'} ${id} on ${page}: ${n} / ${total} ticked. \`workpad task log ${page} ${id} "<note>"\` shows it, counted from it; \`workpad task tick ${page} ${id} "<title>" --reflection -\` ticks a step`,
          )
        },
      },
      tick: {
        description:
          'tick a step of a task list by its title, with its reflection (**Happened:**, **Why different:** when it went otherwise than planned, **Next:**): appends a `task:tick` event, moves the task list, and prints the steps still open',
        args: '<pad|file> <id> <title>',
        options: {
          reflection: {
            type: 'string?',
            value: 'file|-',
            description:
              "the after-action reflection: **Happened:** and **Next:**, with **Why different:** between them when the step didn't go as planned, and **Friction:** when it met a real obstacle (what it was, and what would remove it); a file, or - for standard input",
          },
        },
        async run(ctx) {
          const { missingParts, openLines, planOf, taskOf, titleKey } = await plans()
          const usage = 'workpad task tick <pad> <id> <title> --reflection <file|->'
          const { page, id, rest } = target(ctx, usage)
          const title = rest.join(' ').trim()
          if (!title) throw new Error(`usage: ${usage}`)
          const plan = planOf(read(ctx.eventsFile).events, page, id)
          if (!plan)
            throw new Error(`${id} on ${page} has no plan: \`workpad task new ${page} ${id} --file -\` plans its steps`)
          if (ctx.options.reflection == null)
            throw new Error(
              `a tick needs its reflection: --reflection - with **Happened:** and **Next:**, each a line (**Happened:** may be a markdown list under it), and **Why different:** when the step didn't go as planned`,
            )
          const reflection = readInput(ctx.options.reflection as string, 'reflection')
          const missing = missingParts(reflection)
          if (missing.length)
            throw new Error(
              `the reflection lacks ${missing.map(m => `**${m}:**`).join(', ')}: it has **Happened:** and **Next:**, each a line (**Happened:** may be a markdown list under it), and **Why different:** when the step didn't go as planned. Nothing was ticked`,
            )
          const { steps } = plan.plan
          const step = steps.find(s => titleKey(s) === titleKey(title))
          if (!step)
            throw new Error(`no step titled "${title}". The steps:\n${steps.map(s => `  ${s}`).join('\n')}`)
          if (plan.ticks.has(titleKey(step))) throw new Error(`"${step}" is ticked already`)
          appendEvent(
            ctx.eventsFile,
            { pad: page, type: TICK, data: { id, step, reflection: reflection.trim() } },
            'cli',
            ctx.agent,
          )
          // its last step ticked, it is done: completed, its card closable
          const open = openLines(taskOf(read(ctx.eventsFile).events, page, id)!)
          await move(ctx, page, id, {
            ...parseMove([`ticked ${step}`]),
            ...(open.length ? {} : { state: 'done' }),
          })
          console.log(open.length ? `Still open:\n${open.join('\n')}` : `Every step is ticked: ${id} is done.`)
        },
      },
      show: {
        description:
          'print a task list as it is read: its title and description, each ticked step `[x]` with its time and its reflection, the others `[ ]`',
        args: '<pad|file> <id>',
        async run(ctx) {
          const { taskOf, textOf } = await plans()
          const { page, id } = target(ctx, 'workpad task show <pad> <id>', false)
          const steps = taskOf(read(ctx.eventsFile).events, page, id)
          if (!steps)
            throw new Error(`${id} on ${page} has no plan: \`workpad task new ${page} ${id} --file -\` plans its steps`)
          console.log(textOf(steps))
        },
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
    migrations,
  })
}

/**
 * Move task list `id` on `page`: append its update (counted from its plan when it has one), answer
 * the nudges about it, and print where it stands.
 */
async function move(ctx: CommandContext, page: string, id: string, data: Record<string, unknown>) {
  const { taskOf } = await plans()
  const before = read(ctx.eventsFile).events
  // every task list has a plan: its count is the ticked steps, and it says its title and the step it is on
  const steps = taskOf(before, page, id)
  if (!steps) throw noPlan(page, id)
  const counted = { ...data, n: steps.n, total: steps.total, plan: { title: steps.title, step: steps.step } }
  const event = appendEvent(ctx.eventsFile, { pad: page, type: UPDATE, data: { id, ...counted } }, 'cli', ctx.agent)
  // moving it answers the nudges about it
  for (const e of openNudges(before, page, id, handledIds(before))) handle(ctx.eventsFile, e, ctx.agent)
  const p = taskListsOf([...before, event]).get(keyOf(page, id))!
  console.log(`${page}: ${line(p, Date.parse(event.ts))}`)
}

/** The first update of a task list, appended with its plan: nothing done yet, on its first step; no note, so it is no line in its log (tasks.ts logOf). */
const planned = (steps: { n: number; total: number; title: string | null; step: string | null }) => ({
  n: steps.n,
  total: steps.total,
  note: '',
  state: 'running',
  eta: null,
  plan: { title: steps.title, step: steps.step },
})

/** A task list moved, ended or ticked without a plan: refused, nothing written. */
const noPlan = (page: string, id: string) =>
  new Error(
    `${id} on ${page} has no plan, and nothing was written: \`workpad task new ${page} ${id} --file -\` plans its steps first`,
  )

/** What `--file` or `--reflection` gives: a file, or `-` for standard input. */
function readInput(from: string, option: string): string {
  if (from === '-') return fs.readFileSync(0, 'utf8')
  if (!fs.existsSync(from)) throw new Error(`--${option} ${from}: no such file`)
  return fs.readFileSync(from, 'utf8')
}
