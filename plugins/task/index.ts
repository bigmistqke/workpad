// Task lists: how far a long piece of work is, an event in the page's log and nothing in its text.
// The agent doing the work plans it with `workpad task new`, logs it with `workpad task log <page>
// <id> …` and ends it with `task done` or `task failed`, each of which appends an event and never
// edits the page (and refuses a task list without a plan); the id is only a name for the work. Its
// steps are in the log too (tasks.ts): `task new` appends
// a plan, `task tick` a tick of one of its steps and moves the task list, `task show` prints the plan
// with its ticks folded in, and `GET /api/task/<page>/<id>` serves that markdown. It shows where
// events show: a quiet toast on its page (client.ts), `workpad status`, the overview's line. See
// README.md; where each one stands is read from the log by state.ts, here, on the command line and in
// the browser alike.
//
// The server watches the log for task lists gone stale (without an update for a while) and nudges the agent that last moved one: a `task:stale` event, handed out like an answer,
// so a channel pushes it and a `listen --wait` returns with it. A task list past its ETA (`--eta`)
// is nudged the same way, with a `task:overdue` event.
import fs from 'node:fs'
import path from 'node:path'
import {
  anchorTaken,
  definePlugin,
  html,
  raw,
  type Block,
  type Command,
  type CommandContext,
  type DirectiveContext,
  type Plugin,
} from '@bigmistqke/workpad'
import { appendEvent, chatNew, handle, handledIds, read } from '@bigmistqke/workpad/log'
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
} from './state.ts'
import { PLAN, TICK, missingParts, openLines, planOf, replanProblems, stepsOf, taskOf, titleKey } from './tasks.ts'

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

/** Whether page `page` is there to show a task list: a page of `.workpad/pages/`, or a file of the repository. */
function pageExists(wp: string, dir: string, page: string) {
  if (page.startsWith('-/')) return fs.existsSync(path.join(dir, page.slice(2)))
  const pages = path.join(wp, 'pages')
  return fs.existsSync(path.join(pages, `${page}.md`)) || fs.existsSync(path.join(pages, page, 'index.md'))
}

const ID_RULE = (id: string) => `task list id ${JSON.stringify(id)}: letters, digits, - and _`

/** The page and id a command names first, checked; and the rest of its words. */
function target(
  ctx: CommandContext,
  usage: string,
  words = true,
  noPage = (page: string, _id: string) => `no page ${page}`,
): { page: string; id: string; rest: string[] } {
  const [name, id, ...rest] = ctx.positionals
  if (!name || !id || (words && !rest.length)) throw new Error(`usage: ${usage}`)
  if (!isTaskId(id)) throw new Error(ID_RULE(id))
  const page = ctx.page(name)
  if (!pageExists(ctx.project.wp, ctx.project.dir, page)) throw new Error(noPage(page, id))
  return { page, id, rest }
}

/** How a task list gets the page it needs: `workpad new`, then its block in it. */
const MAKE_PAGE = (id: string) =>
  `a task list needs a page to show on: make one with \`workpad new <topic>\`, put \`::tasklist{id=${id}}\` in it where the task list goes, then \`workpad task new <topic> ${id} --file -\``

/** The island inside `::tasklist`, which draws the task list in the browser (block.ts). */
export const VIEW_BLOCK = 'tasklist-view'

const view: Block<{ id: string }> = {
  attrs: ['task'],
  props: ctx => ({ id: (ctx as DirectiveContext).attrs.task ?? '' }),
  html: () => '',
  client: 'block.js',
  // what it shows changes with the log, not the page's text: no news of the page
  quiet: true,
}

/**
 * `::tasklist{id=…}`: where on the page task list `id` shows, drawn live as its docked window
 * (block.ts). A leaf, on a line of its own: the plan and its ticks are events, never in the text.
 * `#tasklist:<id>` and `#task:<id>` go to it (src/anchors.ts), and while it is in view its corner card stays away
 * (client.ts).
 */
const tasklist: Block = {
  menu: { group: 'show', summary: 'a task list, live in place: its steps as they are ticked' },
  attrs: [],
  async html(ctx) {
    const c = ctx as DirectiveContext
    const id = c.attrs.id ?? ''
    if (c.kind === 'textDirective') {
      c.problem('`:tasklist` is a block, on a line of its own: `::tasklist{id=<id>}`')
      return ''
    }
    if (c.kind === 'containerDirective')
      c.problem(
        '`:::tasklist` holds nothing: its steps are events (`workpad task new`). Write it as a line, `::tasklist{id=<id>}`',
      )
    if (!id) {
      c.problem('`::tasklist` needs the id of its task list: `::tasklist{id=<id>}`')
      return ''
    }
    if (!isTaskId(id)) {
      c.problem(`\`::tasklist\`: ${ID_RULE(id)}`)
      return ''
    }
    const anchor = c.anchor('tasklist', id)
    // `#task:<id>`, the task list's own link (the overview's line), goes to the block too
    const alias = anchor ? c.anchor('task', id) : null
    return html`<section class="wp-tasklist" data-task="${id}"${anchor ? html` id="${anchor}"` : ''}>
      ${alias ? html`<span class="wp-tasklist-alias" id="${alias}"></span>` : ''}${!anchor ? anchorTaken('tasklist', id) : ''}${raw(await c.markdown(`::${VIEW_BLOCK}{task=${id}}`))}
    </section>`
  },
}

/** `task done` and `task failed`: the task list ended, with a note. */
const end = (state: 'done' | 'failed'): Command => ({
  description: `end a task list as ${state}, with a note. Appends an event; the page is left as it is`,
  args: '<page|file> <id> ["<note>"]',
  run(ctx) {
    const { page, id, rest } = target(ctx, `workpad task ${state} <page> <id> "<note>"`, false)
    move(ctx, page, id, ended(state, rest))
  },
})

export default function task(options: TaskOptions = {}): Plugin {
  const now = options.now ?? Date.now
  return definePlugin({
    name: 'task',
    public: builtinPublic('task'),
    // its window has no ↖ (window.ts)
    style: 'style.css',
    blocks: { tasklist, [VIEW_BLOCK]: view },
    events: {
      [UPDATE]: {
        description:
          'a task list moved (`workpad task log`, `done`, `failed`, `tick`): `{ id, n, total, note, eta, etaFrom, state, plan }`, `n` and `total` null without a count, `eta` seconds from it when this update set the ETA (null when it kept it), `etaFrom` when it moved an ETA: the old one, a time, `state` running, done or failed, `plan` `{ title, step }` with a plan: its first heading and the first step not ticked',
      },
      [PLAN]: {
        description:
          "a task list's steps planned (`workpad task new`): `{ id, text }`, the markdown of a `:::timeline` holding a task list. The latest of its page and id is its plan",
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
                'a task list as it is read, `/api/task/<page>/<id>`: its plan with its ticks folded in, as markdown',
            },
            req => {
              const parts = new URL(req.url).pathname.split('/').slice(3).map(decodeURIComponent)
              const id = parts.pop() ?? ''
              const steps = parts.length ? taskOf(read(file).events, parts.join('/'), id) : null
              if (!steps) return new Response(`no task list ${id} with a plan on ${parts.join('/')}\n`, { status: 404 })
              return new Response(steps.text, { headers: { 'content-type': 'text/markdown; charset=utf-8' } })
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
          'log a line on a task list on a page, named by an id of your choosing. It needs its plan (`task new`), and its count is the ticked steps (a count given is left out). Appends an event; the page is left as it is',
        args: '<page|file> <id> [<n>/<total>] "<note>"',
        options: {
          eta: {
            type: 'string?',
            value: 'time',
            description:
              'the time left: 20m, 90s, 1h30m. It holds, counted from this line, until a new --eta or the end of the task list; a line without it keeps it',
          },
        },
        run(ctx) {
          const { page, id, rest } = target(ctx, 'workpad task log <page> <id> [<n>/<total>] "<note>" [--eta 20m]')
          if (!planOf(read(ctx.eventsFile).events, page, id)) throw noPlan(page, id)
          // the count is its ticked steps: a count given is left out
          if (parseCount(rest[0]!)) {
            console.error(`workpad: ${id} has a plan: its count is the ticked steps, not ${rest[0]}`)
            rest.shift()
          }
          const data = parseMove(rest, (ctx.options.eta as string | undefined) ?? null)
          // an ETA that moves an existing one records the old: the list's window shows the move
          const was = taskListsOf(read(ctx.eventsFile).events).get(keyOf(page, id))
          move(
            ctx,
            page,
            id,
            data.eta != null && was?.due != null ? { ...data, etaFrom: new Date(was.due).toISOString() } : data,
          )
        },
      },
      // the old name: refused, nothing written
      move: {
        description: 'gone: it is `task log` now',
        args: '<page|file> <id> [<n>/<total>] "<note>"',
        run() {
          throw new Error('`task move` is now `task log`: `workpad task log <page> <id> "<line>"`')
        },
      },
      done: end('done'),
      failed: end('failed'),
      new: {
        description:
          "plan a task list's steps on a page: a `:::timeline` holding a task list, a heading and a description above it if you like. Appends a `task:plan` event; checked as `workpad check` checks a page, and against the steps ticked so far, and nothing is appended on a problem",
        args: '<page|file> <id>',
        options: {
          file: { type: 'string', value: 'file|-', description: 'the markdown: a file, or - for standard input' },
        },
        async run(ctx) {
          // only an id: no task list without a page, for now
          if (ctx.positionals.length === 1) {
            const [id] = ctx.positionals as [string]
            throw new Error(MAKE_PAGE(isTaskId(id) ? id : '<id>'))
          }
          if (ctx.options.file === undefined || ctx.positionals.length !== 2)
            throw new Error('usage: workpad task new <page> <id> --file <file|->')
          const { page, id } = target(
            ctx,
            'workpad task new <page> <id> --file <file|->',
            false,
            (page, id) => `no page ${page}; ${MAKE_PAGE(id)}`,
          )
          const source = readInput(ctx.options.file as string, 'file')
          const before = planOf(read(ctx.eventsFile).events, page, id)
          const problems = [
            ...(await tasksProblems(ctx, page, source)),
            ...replanProblems(source, before?.ticks ?? new Map()),
          ]
          // thrown, so the command exits 1 (an exit code a plugin's command sets is not kept)
          if (problems.length)
            throw new Error(`nothing appended; the plan of ${id}:\n${problems.map(p => `  ${p}`).join('\n')}`)
          appendEvent(ctx.eventsFile, { page, type: PLAN, data: { id, text: source } }, 'cli', ctx.agent)
          // its chat's birth, once (state.ts chatOf): drawn by the task list's window, not the page's
          // markdown, so it is never gone from the page (plugins/chat)
          chatNew(ctx.eventsFile, page, [chatOf(id)], CHAT_SOURCE, ctx.agent)
          const { n, total } = taskOf(read(ctx.eventsFile).events, page, id)!
          console.log(
            `${before ? 'replanned' : 'planned'} ${id} on ${page}: ${n} / ${total} ticked. \`workpad task log ${page} ${id} "<note>"\` shows it, counted from it; \`workpad task tick ${page} ${id} "<title>" --reflection -\` ticks a step`,
          )
        },
      },
      tick: {
        description:
          'tick a step of a task list by its title, with its reflection (**Happened:**, **Why different:** when it went otherwise than planned, **Next:**): appends a `task:tick` event, moves the task list, and prints the steps still open',
        args: '<page|file> <id> <title>',
        options: {
          reflection: {
            type: 'string?',
            value: 'file|-',
            description:
              "the after-action reflection: **Happened:** and **Next:**, with **Why different:** between them when the step didn't go as planned; a file, or - for standard input",
          },
        },
        run(ctx) {
          const usage = 'workpad task tick <page> <id> <title> --reflection <file|->'
          const { page, id, rest } = target(ctx, usage)
          const title = rest.join(' ').trim()
          if (!title) throw new Error(`usage: ${usage}`)
          const plan = planOf(read(ctx.eventsFile).events, page, id)
          if (!plan)
            throw new Error(`${id} on ${page} has no plan: \`workpad task new ${page} ${id} --file -\` plans its steps`)
          if (ctx.options.reflection == null)
            throw new Error(
              `a tick needs its reflection: --reflection - with **Happened:** and **Next:**, each a line, and **Why different:** when the step didn't go as planned`,
            )
          const reflection = readInput(ctx.options.reflection as string, 'reflection')
          const missing = missingParts(reflection)
          if (missing.length)
            throw new Error(
              `the reflection lacks ${missing.map(m => `**${m}:**`).join(', ')}: it has **Happened:** and **Next:**, each a line, and **Why different:** when the step didn't go as planned. Nothing was ticked`,
            )
          const { steps } = stepsOf(plan.text)
          const step = steps.find(s => titleKey(s.title) === titleKey(title))
          if (!step)
            throw new Error(
              `no step titled "${title}". The steps:\n${steps.map(s => `  ${'  '.repeat(s.depth)}${s.title}`).join('\n')}`,
            )
          if (plan.ticks.has(titleKey(step.title))) throw new Error(`"${step.title}" is ticked already`)
          appendEvent(
            ctx.eventsFile,
            { page, type: TICK, data: { id, step: step.title, reflection: reflection.trim() } },
            'cli',
            ctx.agent,
          )
          // its last step ticked, it is done: completed, its card closable
          const open = openLines(taskOf(read(ctx.eventsFile).events, page, id)!.text)
          move(ctx, page, id, {
            ...parseMove([`ticked ${step.title}`]),
            ...(open.length ? {} : { state: 'done' }),
          })
          console.log(open.length ? `Still open:\n${open.join('\n')}` : `Every step is ticked: ${id} is done.`)
        },
      },
      show: {
        description:
          'print a task list as it is read: its latest plan, each ticked step `[x]` with its time and its reflection',
        args: '<page|file> <id>',
        run(ctx) {
          const { page, id } = target(ctx, 'workpad task show <page> <id>', false)
          const steps = taskOf(read(ctx.eventsFile).events, page, id)
          if (!steps)
            throw new Error(`${id} on ${page} has no plan: \`workpad task new ${page} ${id} --file -\` plans its steps`)
          console.log(steps.text.replace(/\n$/, ''))
        },
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}

/**
 * Move task list `id` on `page`: append its update (counted from its plan when it has one), answer
 * the nudges about it, and print where it stands.
 */
function move(ctx: CommandContext, page: string, id: string, data: Record<string, unknown>) {
  const before = read(ctx.eventsFile).events
  // every task list has a plan: its count is the ticked steps, and it says its title and the step it is on
  const steps = taskOf(before, page, id)
  if (!steps) throw noPlan(page, id)
  const counted = { ...data, n: steps.n, total: steps.total, plan: { title: steps.title, step: steps.step } }
  const event = appendEvent(ctx.eventsFile, { page, type: UPDATE, data: { id, ...counted } }, 'cli', ctx.agent)
  // moving it answers the nudges about it
  for (const e of openNudges(before, page, id, handledIds(before))) handle(ctx.eventsFile, e, ctx.agent)
  const p = taskListsOf([...before, event]).get(keyOf(page, id))!
  console.log(`${page}: ${line(p, Date.parse(event.ts))}`)
}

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

/**
 * What is wrong in a plan: its shape (a `:::timeline` holding a task list, each step titled once),
 * then what a render on its page says of it, from the project's server, as `workpad check` asks.
 */
export async function tasksProblems(ctx: CommandContext, page: string, source: string): Promise<string[]> {
  const { problems } = stepsOf(source)
  const res = await fetch(`${await ctx.server()}/api/wp/blocks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-workpad-token': ctx.token },
    body: JSON.stringify({ page, texts: [source] }),
  })
  const out = (await res.json().catch(() => ({}))) as { problems?: string[][]; error?: string }
  if (!res.ok) throw new Error(`the server couldn't check it: ${out.error ?? res.statusText}`)
  return [...new Set([...problems, ...(out.problems?.[0] ?? [])])]
}
