// Where each task list stands, from the log alone: no Node and no DOM in it, so the server (the
// nudges), the command line (`workpad task`, `workpad status`), the overview and the page in the
// browser all read the same thing.
//
// A task list is the latest `task:update` of its page and id: `{ id, n, total, note, eta, state }`.
// A run starts at the first update after the last that ended one (done or failed), so a task list
// moved again after it ended runs again. It is stale while it runs and is past its ETA, or has had
// no update for STALE_AFTER; then the server appends a `task:stale` nudge for the agent that
// last moved it, once, and again at most every NUDGE_EVERY while it stays stale.
import type { WpEvent } from '../../src/define.ts'

/** The event `workpad task move`, `done` and `failed` append: `{ id, n, total, note, eta, state }`. */
export const UPDATE = 'task:update'
/**
 * The server's nudge to the agent that last moved a stale task list: `{ id, to, nudge, since, at }`,
 * `at` when it was due (the clock the server goes by, which a test sets).
 */
export const STALE = 'task:stale'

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
  /** the time left the agent gave (`--eta`), in seconds from `ts`; null without one */
  eta: number | null
  /** when it last moved: the latest update's time */
  ts: string
  /** when its run started: the first update after the last one that ended a run */
  started: string
  /** the first update with a count in this run, for a rate when no ETA was given */
  first: { n: number; ts: string } | null
  /** the agent that last moved it, when the command line knew */
  by: string | null
  /** the latest update's id */
  event: string
}

/** A key for a task list across pages: its page and id. */
export const keyOf = (page: string, id: string) => `${page}\n${id}`

/** A task list's id, as given on the command line: letters, digits, `-` and `_`. */
export const isTaskId = (id: string) => /^[A-Za-z0-9_-]+$/.test(id)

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
 * What `workpad task move <page> <id> …` says, after the page and id: how far (`287/1413`, optional)
 * and a note; the update's data, or why not. A count at its total is done.
 */
export function parseMove(
  args: string[],
  eta?: string | null,
): { n: number | null; total: number | null; note: string; state: TaskState; eta: number | null } {
  const [first, ...rest] = args
  if (first === undefined) throw new Error('say how far: `<n>/<total> "<note>"` or `"<note>"`')
  if (first === 'done' || first === 'failed')
    throw new Error(`\`workpad task ${first} <page> <id> "<note>"\` ends a task list; \`task move\` moves it`)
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
    const first = fresh ? null : before.first
    out.set(key, {
      page: e.page,
      id,
      n,
      total,
      note: typeof d.note === 'string' ? d.note : '',
      state,
      eta: num(d.eta),
      ts: e.ts,
      started,
      first: first ?? (n != null ? { n, ts: e.ts } : null),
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

/** The running ones of every page, the latest moved first. */
export const running = (events: WpEvent[]): TaskList[] =>
  [...taskListsOf(events).values()].filter(p => p.state === 'running').sort((a, b) => b.ts.localeCompare(a.ts))

/**
 * Milliseconds left, as the agent said (`--eta`), else as the rate since the run's first count
 * says; null when neither can tell. Below zero: past it.
 */
export function timeLeft(p: TaskList, now: number): number | null {
  if (p.state !== 'running') return null
  const at = Date.parse(p.ts)
  if (p.eta != null) return at + p.eta * 1000 - now
  if (p.n == null || p.total == null || !p.first || p.n <= p.first.n) return null
  const rate = (p.n - p.first.n) / (at - Date.parse(p.first.ts))
  if (!(rate > 0)) return null
  return at + (p.total - p.n) / rate - now
}

/** Is it stale at `now`: running, and past the ETA it was given, or without an update for `after`? */
export function isStale(p: TaskList, now: number, after = STALE_AFTER): boolean {
  if (p.state !== 'running') return false
  if (now - Date.parse(p.ts) >= after) return true
  return p.eta != null && Date.parse(p.ts) + p.eta * 1000 < now
}

// ---- words ------------------------------------------------------------------------------------

/** `1,413` */
export const thousands = (n: number) => n.toLocaleString('en-US')

/** `287 / 1,413`, or '' without a count. */
export const countText = (p: Pick<TaskList, 'n' | 'total'>) =>
  p.n != null && p.total != null ? `${thousands(p.n)} / ${thousands(p.total)}` : ''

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

/** `~20 min left`, or '' when it can't tell or is past it. */
export function leftText(p: TaskList, now: number): string {
  const left = timeLeft(p, now)
  return left == null || left <= 0 ? '' : `~${span(left)} left`
}

/** The line a task list is in words: `probe 287 / 1,413 · captures 3 and 4 · ~20 min left · 2 min ago`. */
export function line(p: TaskList, now: number): string {
  const parts = [[p.id, countText(p)].filter(Boolean).join(' ')]
  if (p.state !== 'running') parts.push(p.state)
  if (p.note) parts.push(p.note)
  if (isStale(p, now)) parts.push(`no update for ${span(now - Date.parse(p.ts))}`)
  else {
    const left = leftText(p, now)
    if (left) parts.push(left)
    parts.push(ago(now - Date.parse(p.ts)))
  }
  return parts.join(' · ')
}

// ---- nudges -----------------------------------------------------------------------------------

/** What the server appends for a stale task list, once due: an event's input. */
export interface Nudge {
  page: string
  type: typeof STALE
  data: { id: string; to: string | null; nudge: string; since: string; at: string }
}

/** The nudge for a stale task list, in words: what is stale, and what to run. */
export function nudgeText(p: TaskList, now: number): string {
  const how = [countText(p), p.note].filter(Boolean).join(', ')
  return `${p.id} has had no update for ${span(now - Date.parse(p.ts))}${how ? ` (${how})` : ''}${
    isStale(p, now) && p.eta != null && now - Date.parse(p.ts) < STALE_AFTER ? ', past its ETA' : ''
  } → workpad task move ${p.page} ${p.id} …, or task done/failed`
}

/**
 * The nudges due at `now`: one for each stale task list that has had none since it last moved, or
 * whose latest is `every` old. The log is the only record, so a server that restarts keeps count.
 */
export function nudgesDue(
  events: WpEvent[],
  now: number,
  { staleAfter = STALE_AFTER, every = NUDGE_EVERY }: { staleAfter?: number; every?: number } = {},
): Nudge[] {
  const last = new Map<string, number>()
  for (const e of events)
    if (e.type === STALE && e.by === NUDGER && typeof e.data?.id === 'string')
      last.set(keyOf(e.page, e.data.id), Date.parse(typeof e.data.at === 'string' ? e.data.at : e.ts))
  const out: Nudge[] = []
  for (const p of taskListsOf(events).values()) {
    if (!isStale(p, now, staleAfter)) continue
    const before = last.get(keyOf(p.page, p.id))
    // nudged since it last moved, and not long enough ago
    if (before != null && before >= Date.parse(p.ts) && now - before < every) continue
    out.push({
      page: p.page,
      type: STALE,
      data: { id: p.id, to: p.by, nudge: nudgeText(p, now), since: p.ts, at: new Date(now).toISOString() },
    })
  }
  return out
}

/** The nudges for `page` and `id` no agent marked handled: `workpad task move`, `done` or `failed` handles them. */
export function openNudges(events: WpEvent[], page: string, id: string, handled: Set<string>): WpEvent[] {
  return events.filter(e => e.type === STALE && e.page === page && e.data?.id === id && !handled.has(e.id))
}
