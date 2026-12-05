// :progress{id=…} — how far a piece of work is, shown live where it is written on a page; the agent
// doing the work moves it with `workpad progress`, which appends an event and never edits the page.
// See README.md; where each one stands is read from the log by state.ts, here, on the command line
// and in the browser alike.
//
// The server watches the log for progress gone stale (past its ETA, or without an update for a
// while) and nudges the agent that last moved it: a `progress:stale` event, handed out like an
// answer, so a channel pushes it and a `listen --wait` returns with it.
import fs from 'node:fs'
import path from 'node:path'
import { definePlugin, html, anchorTaken, type DirectiveContext, type Plugin } from '@bigmistqke/workpad'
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
  markedOn,
  nudgesDue,
  openNudges,
  parseArgs,
  progressOf,
} from './state.ts'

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

/** `:progress{id=probe}`: the marker, drawn by the page's client from the log; "waiting to start" until then. */
function render(ctx: DirectiveContext) {
  const id = ctx.attrs.id ?? ''
  if (!id) {
    ctx.problem('`:progress` needs an id, which `workpad progress` moves it by: `:progress{id=probe}`')
    return html``
  }
  if (!isProgressId(id)) ctx.problem(`\`:progress{id=${id}}\`: an id is letters, digits, - and _`)
  const anchor = ctx.anchor('progress', id)
  // the body is the browser's to draw: quiet, so a progress moving never marks the block new, and
  // drawn, so a patch of the page leaves it as it is instead of flashing the placeholder
  return html`<span class="wp-progress" data-progress="${id}" ${anchor ? html` id="${anchor}"` : ''}
    >${!anchor ? anchorTaken('progress', id) : ''}<span class="wp-progress-body" data-wp-quiet data-wp-drawn
      ><span class="wp-progress-dot"></span><span class="wp-progress-note">waiting to start</span></span
    ></span
  >`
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

/** The page's source, when it has one to look in for its marker. */
function sourceOf(wp: string, page: string): string | null {
  const pages = path.join(wp, 'pages')
  for (const file of [path.join(pages, `${page}.md`), path.join(pages, page, 'index.md')])
    try {
      return fs.readFileSync(file, 'utf8')
    } catch {
      /* not this one */
    }
  return null
}

export default function progress(options: ProgressOptions = {}): Plugin {
  const now = options.now ?? Date.now
  return definePlugin({
    name: 'progress',
    public: builtinPublic('progress'),
    blocks: {
      progress: {
        menu: { group: 'mark', summary: 'how far a long piece of work is, moved live by `workpad progress`' },
        attrs: ['id'],
        style: 'style.css',
        html: ctx => render(ctx as DirectiveContext),
      },
    },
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
          'move a `:progress{id=…}` on a page: how far (`287/1413`), a note, and `--eta`; or `done`, `failed`. Appends an event; the page is left as it is',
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
          const data = parseArgs(rest, (ctx.options.eta as string | undefined) ?? null)
          const before = read(ctx.eventsFile).events
          const event = appendEvent(ctx.eventsFile, { page, type: UPDATE, data: { id, ...data } }, 'cli', ctx.agent)
          // moving it answers the nudges about it
          for (const e of openNudges(before, page, id, handledIds(before))) handle(ctx.eventsFile, e, ctx.agent)
          const p = progressOf([...before, event]).get(keyOf(page, id))!
          console.log(`${page}: ${line(p, Date.parse(event.ts))}`)
          const source = sourceOf(ctx.project.wp, page)
          // a marker in one of the agent's chat messages on the page shows it as well as one in its text
          if (source != null && !markedOn(source, before, page, id))
            console.error(
              `workpad: ${page} has no :progress{id=${id}}, in its text or a chat message of yours: put one where it should show (the corner shows it all the same)`,
            )
        },
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
