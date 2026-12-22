/**
 * Works out where each task list stands from the log alone.
 *
 * Where each task list stands, from the log alone: no Node and no DOM in it, so the server (the
 * nudges), the command line (`workpad task`, `workpad status`), the overview and the page in the
 * browser all read the same thing.
 *
 * A task list is the latest `task:update` of its page and id: `{ id, n, total, note, state, plan }`.
 * A run starts at the first update after the last that ended one (done or failed), so a task list
 * moved again after it ended runs again. It is stale while it runs and has had no update for
 * STALE_AFTER; then the server appends a `task:stale` nudge for the agent that
 * last moved it, once, and again at most every NUDGE_EVERY while it stays stale.
 */
import type { WpEvent } from '../../src/define.ts'
import { countText as said } from '../../src/parts.ts'

/**
 * The event `workpad task log`, `done`, `failed` and `tick` append: `{ id, n, total, note, state,
 * plan }`, `plan` `{ title, step }` when the task list has a plan (tasks.ts): its title and
 * the step it is on, the first not ticked.
 */
export const UPDATE = 'task:update'
/**
 * The server's nudge to the agent that last moved a stale task list: `{ id, to, nudge, since, at }`,
 * `at` when it was due (the clock the server goes by, which a test sets).
 */
export const STALE = 'task:stale'
/** A task list's plan: `{ id, title, description, steps }`. The latest of its page and id is the plan. */
export const PLAN = 'task:plan'
/**
 * The server's nudge to the agent that last moved a task list gone past its ETA: `{ id, to, nudge,
 * since, at }`, as `task:stale` has them.
 */
export const OVERDUE = 'task:overdue'
/** A step of a task list ticked: `{ id, step, reflection }`, `step` the step's title as the plan has it. */
export const TICK = 'task:tick'

/** Who the server's nudges say they are by (their `by`): no agent, so every agent is handed them. */
export const NUDGER = 'workpad'

export const MINUTE = 60_000
/** A running task list with no update this long is stale. */
export const STALE_AFTER = 15 * MINUTE
/** A stale task list is nudged again at most this often. */
export const NUDGE_EVERY = 15 * MINUTE

export type TaskState = 'running' | 'done' | 'failed'

export interface TaskList {
  page: string
  id: string
  /** how far, out of `total`; both null for a task list without a count */
  n: number | null
  total: number | null
  note: string
  state: TaskState
  /**
   * when it is due (its ETA), in ms since the epoch: set by the `--eta` of an update, counted from
   * that update, and kept by the updates after it until a new one or the end of the run; null without
   */
  due: number | null
  /** from its plan, when it has one: its title and the step it is on, each or null */
  plan: { title: string | null; step: string | null } | null
  /** when it last moved: the latest update's time */
  ts: string
  /** when its run started: the first update after the last one that ended a run */
  started: string
  /** the agent that last moved it, when the command line knew */
  by: string | null
  /** the latest update's id */
  event: string
}

/** A key for a task list across pages: its page and id. */
export const keyOf = (page: string, id: string) => `${page}\n${id}`

/** A task list's id, as given on the command line: letters, digits, `-` and `_`. */
export const isTaskId = (id: string) => /^[A-Za-z0-9_-]+$/.test(id)

/**
 * The name of task list `id`'s chat, an ordinary page chat (plugins/chat) drawn under its steps:
 * `task-<id>`. A chat's name can't have a colon (those name events), and an id is letters, digits, `-`
 * and `_`, so this is always a chat's name. Its birth (`chat:new`) says `source: "task"`.
 */
export const chatOf = (id: string) => `task-${id}`

/** The task list a chat is the chat of (chatOf), or null for any other chat. */
export const taskOfChat = (chat: string): string | null => /^task-(.+)$/.exec(chat)?.[1] ?? null

/** The `source` of a task list's chat's birth: the task plugin draws it, not the page's markdown. */
export const CHAT_SOURCE = 'task'

/** `287/1413` (spaces and thousands separators allowed): the count and the total, or null. */
export function parseCount(s: string): { n: number; total: number } | null {
  const m = /^\s*([\d,_]+)\s*\/\s*([\d,_]+)\s*$/.exec(s)
  if (!m) return null
  const n = Number(m[1]!.replace(/[,_]/g, ''))
  const total = Number(m[2]!.replace(/[,_]/g, ''))
  if (!Number.isFinite(n) || !Number.isFinite(total) || total <= 0 || n < 0) return null
  return { n, total }
}

/** `20m`, `90s`, `1h30m`, `2h`; a bare number is minutes. Seconds, or null when it isn't one. */
export function parseDuration(s: string): number | null {
  const t = s.trim().toLowerCase()
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 60)
  const re = /(\d+(?:\.\d+)?)\s*(h|hr|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)/gy
  let total = 0
  let at = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(t))) {
    const unit = m[2]![0]
    total += Number(m[1]) * (unit === 'h' ? 3600 : unit === 'm' ? 60 : 1)
    at = re.lastIndex
    while (t[at] === ' ') at++
    re.lastIndex = at
  }
  return at === t.length && at > 0 ? Math.round(total) : null
}

/**
 * What `workpad task log <page> <id> …` says, after the page and id: how far (`287/1413`, optional)
 * and a note, and the `--eta`; the update's data, or why not. A count at its total is done.
 */
export function parseMove(
  args: string[],
  eta?: string | null,
): { n: number | null; total: number | null; note: string; state: TaskState; eta: number | null } {
  const [first, ...rest] = args
  if (first === undefined) throw new Error('say how far: `<n>/<total> "<note>"` or `"<note>"`')
  if (first === 'done' || first === 'failed')
    throw new Error(`\`workpad task ${first} <pad> <id> "<note>"\` ends a task list; \`task log\` logs it`)
  let n: number | null = null
  let total: number | null = null
  let state: TaskState = 'running'
  let words = args
  const count = parseCount(first)
  if (count) {
    ;({ n, total } = count)
    if (n > total) throw new Error(`${first}: the count is past its total`)
    words = rest
    if (n === total) state = 'done'
  }
  let seconds: number | null = null
  if (eta != null && eta !== '') {
    seconds = parseDuration(eta)
    if (seconds == null) throw new Error(`--eta ${eta}: a time such as 20m, 90s or 1h30m`)
  }
  return { n, total, note: words.join(' ').trim(), state, eta: state === 'running' ? seconds : null }
}

/** What `workpad task done|failed <page> <id> "<note>"` says: the update's data. */
export const ended = (state: 'done' | 'failed', args: string[]) => ({
  n: null,
  total: null,
  note: args.join(' ').trim(),
  state,
  eta: null,
})

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/**
 * Every task list in the log, by page and id (keyOf), each as its latest update says, with its run's
 * start. `events` in the log's order.
 */
export function taskListsOf(events: WpEvent[]): Map<string, TaskList> {
  const out = new Map<string, TaskList>()
  for (const e of events) {
    if (e.type !== UPDATE || e.from !== 'cli') continue
    const d = e.data ?? {}
    const id = typeof d.id === 'string' ? d.id : ''
    if (!id) continue
    const key = keyOf(e.page, id)
    const before = out.get(key)
    const state: TaskState = d.state === 'done' || d.state === 'failed' ? d.state : 'running'
    const n = num(d.n)
    const total = num(d.total)
    // a new run after one ended
    const fresh = !before || before.state !== 'running'
    const started = fresh ? e.ts : before.started
    const plan = d.plan && typeof d.plan === 'object' ? (d.plan as Record<string, unknown>) : null
    out.set(key, {
      page: e.page,
      id,
      n,
      total,
      note: typeof d.note === 'string' ? d.note : '',
      state,
      due:
        state !== 'running'
          ? null
          : num(d.eta) != null
            ? Date.parse(e.ts) + num(d.eta)! * 1000
            : fresh
              ? null
              : before.due,
      plan: plan && { title: str(plan.title), step: str(plan.step) },
      ts: e.ts,
      started,
      by: e.by ?? null,
      event: e.id,
    })
  }
  return out
}

/** The task lists of one page, in the order they first appeared. */
export const taskListsOn = (events: WpEvent[], page: string): TaskList[] => [
  ...taskListsOf(events.filter(e => e.page === page)).values(),
]

/** The running ones of every page, the latest moved first: by time, and moved in the same
 * millisecond, by which moved later in the log. */
export function running(events: WpEvent[]): TaskList[] {
  const last = new Map<string, number>()
  events.forEach((e, i) => {
    if (e.type === UPDATE && typeof e.data?.id === 'string') last.set(keyOf(e.page, e.data.id), i)
  })
  const at = (p: TaskList) => last.get(keyOf(p.page, p.id)) ?? 0
  return [...taskListsOf(events).values()]
    .filter(p => p.state === 'running')
    .sort((a, b) => b.ts.localeCompare(a.ts) || at(b) - at(a))
}

/** Is it stale at `now`: running, without an update for `after`, and not before its ETA (an agent
 * waiting hours on someone says so with `--eta`)? */
export function isStale(p: TaskList, now: number, after = STALE_AFTER): boolean {
  return p.state === 'running' && now - Date.parse(p.ts) >= after && !(p.due != null && now < p.due)
}

/** Is it overdue at `now`: running, and past its ETA? */
export const isOverdue = (p: TaskList, now: number): boolean => p.state === 'running' && p.due != null && p.due < now

// ---- words ------------------------------------------------------------------------------------

/** `1,413` */
export const thousands = (n: number) => n.toLocaleString('en-US')

/**
 * From how many task lists they are said together, as one: on a page they share one card in the
 * corner (client.ts), on the overview one line on their page's row (src/pages/render.ts).
 */
export const SHARED_FROM = 3

/**
 * What task lists said together say: how many (`6 task lists`), the steps done of all the steps of
 * those with a count (a done one's all done), and the one that moved last (moved in the same
 * millisecond, the later in the list). `done` and `total` are 0 when none has a count.
 */
export function together<T extends Pick<TaskList, 'n' | 'total' | 'ts'> & { state?: TaskState }>(
  lists: T[],
): { text: string; done: number; total: number; newest: T } {
  const counted = lists.filter(p => p.total)
  return {
    text: `${lists.length} task lists`,
    total: counted.reduce((sum, p) => sum + p.total!, 0),
    done: counted.reduce((sum, p) => sum + (p.state === 'done' ? p.total! : (p.n ?? 0)), 0),
    newest: lists.reduce((a, b) => (Date.parse(b.ts) >= Date.parse(a.ts) ? b : a)),
  }
}

/** `287 / 1,413`, or '' without a count. */
export const countText = (p: Pick<TaskList, 'n' | 'total'>) =>
  p.n != null && p.total != null ? said(p.n, p.total) : ''

/** A span of time in a few words: `40 s`, `2 min`, `1 h 20 min`. */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const min = Math.round(s / 60)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const rest = min % 60
  return rest ? `${h} h ${rest} min` : `${h} h`
}

/** `just now`, `40 s ago`, `2 min ago`. */
export const ago = (ms: number) => (ms < 10_000 ? 'just now' : `${span(ms)} ago`)

/** The line a task list is in words: `probe 287 / 1,413 · captures 3 and 4 · 2 min ago`. */
export function line(p: TaskList, now: number): string {
  const parts = [[p.id, countText(p)].filter(Boolean).join(' ')]
  if (p.state !== 'running') parts.push(p.state)
  if (p.note) parts.push(p.note)
  if (isStale(p, now)) parts.push(`no update for ${span(now - Date.parse(p.ts))}`)
  else parts.push(ago(now - Date.parse(p.ts)))
  return parts.join(' · ')
}

// ---- nudges -----------------------------------------------------------------------------------

/** What the server appends for a stale task list, once due: an event's input. */
export interface Nudge {
  page: string
  type: typeof STALE | typeof OVERDUE
  data: { id: string; to: string | null; nudge: string; since: string; at: string }
}

/** The nudge for a stale task list, in words: what is stale, and what to run. */
export function nudgeText(p: TaskList, now: number): string {
  const how = [countText(p), p.note].filter(Boolean).join(', ')
  return `${p.id} has had no update for ${span(now - Date.parse(p.ts))}${how ? ` (${how})` : ''} → workpad task log ${p.page} ${p.id} …, or task done/failed`
}

/** The nudge for a task list past its ETA, in words: how far past, and what to run. */
export function overdueText(p: TaskList, now: number): string {
  const how = [countText(p), p.note].filter(Boolean).join(', ')
  return `${p.id} is past its ETA by ${span(now - p.due!)}${how ? ` (${how})` : ''} → workpad task log ${p.page} ${p.id} "…" --eta <time> for a new ETA, or task done/failed`
}

/**
 * The nudges due at `now`: for each running task list at most one, past its ETA (`task:overdue`) or
 * else gone quiet (`task:stale`), never both. A list is nudged when it has had none, or its latest, of either kind, is `every` old, whether it moved since or not: one clock for both. The log is the only
 * record, so a server that restarts keeps count.
 */
export function nudgesDue(
  events: WpEvent[],
  now: number,
  { staleAfter = STALE_AFTER, every = NUDGE_EVERY }: { staleAfter?: number; every?: number } = {},
): Nudge[] {
  const last = new Map<string, number>()
  for (const e of events)
    if ((e.type === STALE || e.type === OVERDUE) && e.by === NUDGER && typeof e.data?.id === 'string')
      last.set(keyOf(e.page, e.data.id), Date.parse(typeof e.data.at === 'string' ? e.data.at : e.ts))
  const out: Nudge[] = []
  for (const p of taskListsOf(events).values()) {
    const overdue = isOverdue(p, now)
    if (!overdue && !isStale(p, now, staleAfter)) continue
    const before = last.get(keyOf(p.page, p.id))
    // nudged, whenever it moved since, and not long enough ago: the clock counts from the last nudge sent
    if (before != null && now - before < every) continue
    out.push({
      page: p.page,
      type: overdue ? OVERDUE : STALE,
      data: {
        id: p.id,
        to: p.by,
        nudge: overdue ? overdueText(p, now) : nudgeText(p, now),
        since: p.ts,
        at: new Date(now).toISOString(),
      },
    })
  }
  return out
}

/** The nudges for `page` and `id` no agent marked handled: `workpad task log`, `done` or `failed` handles them. */
export function openNudges(events: WpEvent[], page: string, id: string, handled: Set<string>): WpEvent[] {
  return events.filter(
    e => (e.type === STALE || e.type === OVERDUE) && e.page === page && e.data?.id === id && !handled.has(e.id),
  )
}
