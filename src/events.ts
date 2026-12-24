/**
 * The project's event log: reading, following and appending.
 *
 * An event has a `type`: a submitted form's type is the form's name; a plugin can append events of
 * its own.
 *
 * Two layers. The primitives work on the log and nothing else: read it, follow it, append to it,
 * record that an agent received or handled an event. Handing out (`handOut`) is built from them alone: it gives
 * each answer to an agent once, also one given before it started, and never the agent's own. The
 * command line offers both (`events`, `events --follow`, `append`, `handled`; `listen`), and a
 * script can import them (`@bigmistqke/workpad/log`) to use the log in ways of its own.
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import type { ActionPlace, WpEvent } from './define.ts'
import {
  SETTLE,
  HANDLED,
  NAME,
  RECEIVED,
  SUBSCRIBE,
  UNSUBSCRIBE,
  fromReader,
  handledIds,
  isQuiet,
  namesOf,
  receivedIds,
  subscriptions,
  takesUnfollowed,
} from './status.ts'
import { ROLE, hearing } from './roles.ts'
import { withImagePaths } from '../plugins/chat/uploads.ts'
import { MOVED, afterMove, currentId, followMoves, movedTo } from './moves.ts'
import { CHAT_NEW, DOCUMENT, chatSources } from './chat-new.ts'
import { checkedPageId } from './paths.ts'
import { guardWrite } from './write-guard.ts'

export {
  CHAT_NEW,
  DOCUMENT,
  chatSources,
  MOVED,
  currentId,
  followMoves,
  movedTo,
  ROLE,
  hearing,
  SETTLE,
  HANDLED,
  NAME,
  RECEIVED,
  SUBSCRIBE,
  UNSUBSCRIBE,
  fromReader,
  handledIds,
  namesOf,
  receivedIds,
  subscriptions,
  takesUnfollowed,
}

/** What is appended: the id and time are added. */
export interface EventInput {
  /** the id the browser gave it, so a send it retries is appended once (see isEventId); else a new one */
  id?: unknown
  pad?: unknown
  type?: unknown
  action?: string | null
  data?: Record<string, unknown>
  /** where an action was pressed (WpEvent.at): kept only as an object of strings */
  at?: unknown
}

/** An action's place as sent (WpEvent.at): its string parts, or null when it is none. */
function placeOf(at: unknown): ActionPlace | null {
  if (!at || typeof at !== 'object' || Array.isArray(at)) return null
  const out: ActionPlace = {}
  for (const k of ['anchor', 'heading', 'item'] as const) {
    const v = (at as Record<string, unknown>)[k]
    if (typeof v === 'string' && v.trim()) out[k] = v.trim()
  }
  return out
}

/** Which events: `page` (and the pages below it) and `type`, as `workpad listen` takes them. */
export interface EventFilter {
  page?: string | null
  /** several pages: an event on any of them (each with the pages below it, unless `exact`) */
  pages?: string[] | null
  type?: string | null
  /** `page` alone, not the pages below it */
  exact?: boolean
}

// ---- primitives ----------------------------------------------------------------------------------

/** An event id as the log has them: the time in base 36, a dash, random hex. */
export const isEventId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-z]{6,12}-[0-9a-f]{6,32}$/.test(id)

/**
 * Append one event; `action` is the button that submitted a form, null for anything else. `from`
 * is set only for events the command line writes ('cli'), so that waits skip them and pages can
 * tell them apart; what the browser appends has none. `by` is who wrote it; `session`, the agent
 * session it was written in, when that is another id than `by` (`WORKPAD_AGENT` named the writer):
 * a channel that knows the agent by its session still knows the event for its own. Refused (a
 * NewerProjectError) when a newer workpad migrated the project than this code reaches (write-guard.ts).
 */
export function appendEvent(
  file: string,
  input: EventInput,
  from: 'cli' | null = null,
  by: string | null = null,
  session: string | null = null,
): WpEvent {
  guardWrite(path.dirname(file))
  const event: WpEvent = {
    id: isEventId(input.id) ? input.id : `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    ts: new Date().toISOString(),
    pad: writtenFor(file, checkedPageId(String(input.pad ?? ''))),
    type: String(input.type ?? ''),
    action: input.action ?? null,
    data: input.data ?? {},
    ...(placeOf(input.at) ? { at: placeOf(input.at)! } : {}),
    ...(from ? { from } : {}),
    ...(by ? { by } : {}),
    ...(session && session !== by ? { session } : {}),
  }
  fs.appendFileSync(file, JSON.stringify(event) + '\n')
  return event
}

/**
 * The page an event is written for: `page`, unless no page is there and a page was moved away from
 * it (moves.ts): then the id it moved to, so what still names the old id reaches the page. The
 * pages are the folder beside the log (`.workpad/pads`); a repository file's id (`-/…`), the
 * server's own (`_/…`) and no page (`''`) are as given.
 */
function writtenFor(file: string, page: string): string {
  if (!page || page.startsWith('-/') || page.startsWith('_/')) return page
  const pages = path.join(path.dirname(file), 'pads')
  return currentId(read(file).events, page, id => fs.existsSync(path.join(pages, `${id}.md`)))
}

export function parseLines(text: string): WpEvent[] {
  const out: WpEvent[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue /* a corrupt line */
    }
    /* not an event of this shape: no pad to tell where it belongs (an old workpad's `page`, left
       running after a migration, writes those). Left out, as a corrupt line is, so one such line
       doesn't fail every read of the log */
    if (!event || typeof event !== 'object' || typeof event.pad !== 'string') continue
    out.push(event)
  }
  return out
}

/**
 * The events in the log, as `read` gives them. A server reads a log many times a second (each
 * project's on every render of the root's server's overview), and it mostly only grows: so what was
 * parsed is kept, by the file and its size and time, and of a log that grew only the lines appended
 * are parsed. A log written anew (pruned, edited: a new file, or its bytes before the end not
 * as they were) is parsed whole again. Each call has a list of its own; the events are shared.
 */
export function readEvents(file: string): WpEvent[] {
  let st: fs.Stats
  try {
    st = fs.statSync(file)
  } catch {
    parsed.delete(file)
    return []
  }
  const had = parsed.get(file)
  // the same file (not one written anew in its place), or none
  const kept = had && had.dev === st.dev && had.ino === st.ino ? had : null
  if (kept && kept.size === st.size && kept.mtimeMs === st.mtimeMs) return kept.events.slice()
  const grown = kept && st.size > kept.size ? appended(file, kept, st.size) : null
  let next: ParsedLog
  if (kept && grown) {
    const raw = grown.events.length ? kept.raw.concat(grown.events) : kept.raw
    next = { ...kept, size: st.size, mtimeMs: st.mtimeMs, end: grown.end, tail: grown.tail, raw, events: grown.events.length ? followMoves(raw) : kept.events }
  } else {
    let buf: Buffer
    try {
      buf = fs.readFileSync(file)
    } catch {
      parsed.delete(file)
      return []
    }
    const end = buf.lastIndexOf(0x0a) + 1
    const raw = parseLines(buf.subarray(0, end).toString('utf8'))
    // the size read, which a write since the stat may have changed: the next call sees it differ
    next = { dev: st.dev, ino: st.ino, size: buf.length, mtimeMs: st.mtimeMs, end, tail: tailOf(buf, end), raw, events: followMoves(raw) }
  }
  parsed.delete(file)
  parsed.set(file, next)
  // the logs read last are kept: a server's projects' few, not every log a long test made
  if (parsed.size > PARSED_KEPT) parsed.delete(parsed.keys().next().value!)
  return next.events.slice()
}

/** A log as readEvents last parsed it: the file, its size and time, and its events up to `end`. */
interface ParsedLog {
  dev: number
  ino: number
  size: number
  mtimeMs: number
  /** the byte after the last whole line parsed */
  end: number
  /** the bytes before `end`: still there, the log only grew */
  tail: Buffer
  /** its events as written, and with the moves followed (moves.ts) */
  raw: WpEvent[]
  events: WpEvent[]
}
const parsed = new Map<string, ParsedLog>()
const PARSED_KEPT = 256
const TAIL = 256
const tailOf = (buf: Buffer, end: number) => Buffer.from(buf.subarray(Math.max(0, end - TAIL), end))

/** The whole lines appended to a log after `kept.end`, if the bytes before it are as they were. */
function appended(file: string, kept: ParsedLog, size: number): { events: WpEvent[]; end: number; tail: Buffer } | null {
  const from = kept.end - kept.tail.length
  const buf = Buffer.alloc(size - from)
  let fd: number
  try {
    fd = fs.openSync(file, 'r')
  } catch {
    return null
  }
  let got = 0
  try {
    while (got < buf.length) {
      const n = fs.readSync(fd, buf, got, buf.length - got, from + got)
      if (!n) break
      got += n
    }
  } finally {
    fs.closeSync(fd)
  }
  if (got < kept.tail.length || !buf.subarray(0, kept.tail.length).equals(kept.tail)) return null
  const last = buf.subarray(0, got).lastIndexOf(0x0a) + 1
  if (last <= kept.tail.length) return { events: [], end: kept.end, tail: kept.tail }
  const events = parseLines(buf.subarray(kept.tail.length, last).toString('utf8'))
  return { events, end: from + last, tail: tailOf(buf, last) }
}

/**
 * The events in the log, and the byte offset they end at: after its last whole line. A line still
 * being written is left out, and following from `end` gets it whole, so reading and then following
 * from `end` never loses or splits an event. `text`: the whole lines the events were read from.
 */
export function read(file: string): { events: WpEvent[]; end: number; text: string } {
  let buf: Buffer
  try {
    buf = fs.readFileSync(file)
  } catch {
    return { events: [], end: 0, text: '' }
  }
  const end = buf.lastIndexOf(0x0a) + 1
  const text = buf.subarray(0, end).toString('utf8')
  // each event on its page as it is now, the moves followed (moves.ts): here, where the log is read,
  // so whatever reads it (status, the overview, a listen, the server's lists) sees a moved page's
  // past as its own, and nothing needs to know a move happened
  return { events: followMoves(parseLines(text)), end, text }
}

/**
 * Call `onEvent` for each event appended to the log from byte `from` on (a line boundary, such as
 * `read`'s `end`), in order, as whole lines arrive. Checks every `interval` ms (default 200).
 * Returns a function that stops it.
 *
 * The log can be rewritten under it (`prune`: a page closed, its events gone): a new file, or a
 * shorter one. Then it reads the log again and goes on after the last event it had passed on (by
 * time, and by id among those of the same time), so nothing is passed on twice.
 */
export function follow(
  file: string,
  from: number,
  onEvent: (event: WpEvent) => void,
  { interval = 200 } = {},
): () => void {
  let offset = from
  let partial = ''
  let inode: number | null = null
  try {
    inode = fs.statSync(file).ino
  } catch {
    /* not there yet */
  }
  // where it is in the log, to find its place again after a rewrite
  let lastTs = ''
  let atLastTs = new Set<string>()
  // the events before `from` count as passed on: the place starts after the last of them
  if (from > 0) {
    let before: WpEvent[] = []
    try {
      before = parseLines(fs.readFileSync(file).subarray(0, from).toString('utf8'))
    } catch {
      /* not there */
    }
    for (const e of before) {
      if (e.ts > lastTs) {
        lastTs = e.ts
        atLastTs = new Set()
      }
      if (e.ts === lastTs) atLastTs.add(e.id)
    }
  }
  const pass = (e: WpEvent) => {
    if (e.ts > lastTs) {
      lastTs = e.ts
      atLastTs = new Set()
    }
    atLastTs.add(e.id)
    onEvent(e)
  }
  const poll = () => {
    let stat: fs.Stats
    try {
      stat = fs.statSync(file)
    } catch {
      return
    }
    if ((inode != null && stat.ino !== inode) || stat.size < offset) {
      // rewritten: read it again, and go on after the place reached
      inode = stat.ino
      const { events, end } = read(file)
      offset = end
      partial = ''
      for (const e of events) if (e.ts > lastTs || (e.ts === lastTs && !atLastTs.has(e.id))) pass(e)
      return
    }
    inode = stat.ino
    if (stat.size === offset) return
    const fd = fs.openSync(file, 'r')
    const buf = Buffer.alloc(stat.size - offset)
    fs.readSync(fd, buf, 0, buf.length, offset)
    fs.closeSync(fd)
    offset = stat.size
    const text = partial + buf.toString('utf8')
    const cut = text.lastIndexOf('\n')
    partial = text.slice(cut + 1)
    for (const e of parseLines(text.slice(0, cut + 1))) pass(e)
  }
  const timer = setInterval(poll, interval)
  return () => clearInterval(timer)
}

/**
 * Rewrite the log, event by event: `change` returns the event to keep (as it is, or changed), null
 * to drop it, or a list: the events put in its place, in order (new ones before it, say). The log is
 * written anew and put in place in one rename; when an event was appended while it was being
 * written, it starts over, so none is lost. A follow running across it reads it again and goes on
 * after the last event it passed on (see follow). Lines that aren't events are kept as they are.
 * Returns how many were dropped, changed and added. Refused as appendEvent is, on a project newer than this code.
 */
export function rewrite(
  file: string,
  change: (event: WpEvent) => WpEvent | WpEvent[] | null,
): { removed: number; changed: number; added: number } {
  return rewriteWith(file, () => change)
}

/**
 * `rewrite`, with `change` made from the log as it is read (`plan`, given its events as written, the
 * moves not followed): on each attempt anew, so a change that depends on the whole log (an event
 * added only when none like it is there) sees what was appended meanwhile.
 */
export function rewriteWith(
  file: string,
  plan: (events: WpEvent[]) => (event: WpEvent) => WpEvent | WpEvent[] | null,
): { removed: number; changed: number; added: number } {
  for (let attempt = 0; attempt < 10; attempt++) {
    let buf: Buffer
    try {
      buf = fs.readFileSync(file)
    } catch {
      return { removed: 0, changed: 0, added: 0 }
    }
    const lines = buf
      .toString('utf8')
      .split('\n')
      .filter(line => line.trim())
      .map(line => {
        let ev: WpEvent | null = null
        try {
          ev = JSON.parse(line)
        } catch {
          /* not an event: kept */
        }
        return { line, ev: ev && typeof ev === 'object' ? ev : null }
      })
    // the same objects the loop below hands `change`
    const change = plan(lines.flatMap(l => (l.ev ? [l.ev] : [])))
    const keep: string[] = []
    let removed = 0,
      changed = 0,
      added = 0
    for (const { line, ev } of lines) {
      if (!ev) {
        keep.push(line)
        continue
      }
      const out = change(ev)
      const list = out == null ? [] : Array.isArray(out) ? out : [out]
      // the event itself, by being the same object or reading the same: what else is in the list is added
      const own = list.find(x => x === ev) ?? list.find(x => x.id === ev.id)
      if (!own) removed++
      else if (JSON.stringify(own) !== JSON.stringify(ev)) changed++
      added += list.length - (own ? 1 : 0)
      for (const next of list) keep.push(next === ev ? line : JSON.stringify(next))
    }
    if (!removed && !changed && !added) return { removed, changed, added }
    guardWrite(path.dirname(file))
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, keep.length ? keep.join('\n') + '\n' : '')
    // appended to meanwhile: that event would be lost with the old file
    if (fs.statSync(file).size !== buf.length) {
      fs.rmSync(tmp, { force: true })
      continue
    }
    fs.renameSync(tmp, file)
    return { removed, changed, added }
  }
  throw new Error('the log kept changing while it was being rewritten; try again')
}

/** Remove a page's events from the log (`workpad archive` and `destroy`, `workpad prune`): those of exactly
 *  that page, and of them only those `which` says (all by default). Returns how many. Its page as it is
 *  now: what it had before it moved, and its moves, go with it. */
export function prune(file: string, page: string, which: (event: WpEvent) => boolean = () => true): number {
  return pruneEvents(file, page, which).length
}

/** `prune`, giving the events it removed, each as on its page now, in the order they came. */
export function pruneEvents(file: string, page: string, which: (event: WpEvent) => boolean = () => true): WpEvent[] {
  return pruneWithRaw(file, page, which).events
}

/**
 * `pruneEvents`, giving besides the events it removed as on their page now (`events`) the same ones
 * as the log had them written (`raw`): what puts them back as they were (gone.ts).
 */
export function pruneWithRaw(
  file: string,
  page: string,
  which: (event: WpEvent) => boolean = () => true,
): { events: WpEvent[]; raw: WpEvent[] } {
  // each event's page now, by id (`read` follows the moves); one appended meanwhile is on its page now
  const now = new Map(read(file).events.map(e => [e.id, e]))
  let events: WpEvent[] = []
  let raws: WpEvent[] = []
  rewriteWith(file, () => {
    // anew on each attempt: a log appended to meanwhile is read again
    events = []
    raws = []
    return raw => {
      const e = now.get(raw.id) ?? raw
      if (e.pad !== page || !which(e)) return raw
      events.push(e)
      raws.push(raw)
      return null
    }
  })
  return { events, raw: raws }
}

/**
 * Change an agent's event in place (`workpad edit`): `data` is merged into its data; its id, time
 * and everything else stay, so what refers to it (a reply, a mark, a read) still does. Only an
 * agent's own events (`from: cli`): what the reader sent stays as they sent it. Returns the event
 * as it is now.
 */
export function editEvent(file: string, id: string, data: Record<string, unknown>): WpEvent {
  const found = readEvents(file).find(e => e.id === id)
  if (!found) throw new Error(`no event ${id} in the log`)
  if (fromReader(found))
    throw new Error(
      `event ${id} is the reader's (${found.type}): what the reader sent stays as they sent it; an agent edits only its own`,
    )
  let edited: WpEvent | null = null
  rewrite(file, e => (e.id === id ? (edited = { ...e, data: { ...e.data, ...data } }) : e))
  return edited ?? found
}

// The chats whose birth (`chat:new`, chat-new.ts) the log holds, by `<page>\0<chat>`, per log file,
// while the file is the same one (its inode: a rewrite puts a new file in place). The server asks on
// every render of a page, which would otherwise read the whole log each time.
const born = new Map<string, { ino: number | null; keys: Set<string> }>()
const inodeOf = (file: string) => {
  try {
    return fs.statSync(file).ino
  } catch {
    return null
  }
}

/**
 * Write the birth of each of `chats` on `page` that has none in the log yet: a `chat:new { chat,
 * source }` each, once. `source` is `document` (DOCUMENT) for a chat the page's markdown draws, which
 * the server writes as it renders the page; a plugin that opens a chat of its own (in its window,
 * say) writes it with its own name, and its chat is then never gone from the page. A chat that has
 * one keeps it, whatever it is drawn by later. Returns those written. It reads and appends without
 * waiting in between, so two renders at once in one server write it once.
 */
export function chatNew(
  file: string,
  page: string,
  chats: readonly string[],
  source: string,
  by: string | null = null,
): WpEvent[] {
  const key = (chat: string) => `${page}\0${chat}`
  const kept = born.get(file)
  if (kept && kept.ino === inodeOf(file) && chats.every(c => kept.keys.has(key(c)))) return []
  const keys = new Set(
    read(file)
      .events.filter(e => e.type === CHAT_NEW && typeof e.data?.chat === 'string')
      .map(e => `${e.pad}\0${e.data.chat}`),
  )
  const written = [...new Set(chats)]
    .filter(chat => !keys.has(key(chat)))
    .map(chat => appendEvent(file, { pad: page, type: CHAT_NEW, data: { chat, source } }, 'cli', by))
  for (const chat of chats) keys.add(key(chat))
  born.set(file, { ino: inodeOf(file), keys })
  return written
}

/** `page` matches the page itself and every page below it, unless `exact`. */
const onPage = (event: WpEvent, page: string, exact?: boolean) =>
  event.pad === page || (!exact && event.pad.startsWith(page + '/'))

export function matches(event: WpEvent, { page, pages, type, exact }: EventFilter = {}): boolean {
  if (page && !onPage(event, page, exact)) return false
  if (pages && !pages.some(p => onPage(event, p, exact))) return false
  if (type && event.type !== type) return false
  return true
}

// When an agent receives an event, a `workpad:received` event naming it is appended; when the
// agent is done with it, a `workpad:handled` (status.ts says what else counts as handled). The
// log is the only record: pages and `status` read the same marks.

/** Record that an agent (`by`, when it is known) received `event`. */
export function receive(file: string, event: WpEvent, by: string | null = null): WpEvent {
  return appendEvent(file, { pad: event.pad, type: RECEIVED, data: { event: event.id } }, 'cli', by)
}

/** Record that an agent (`by`) handled `event` (`workpad handled`): it is no longer handed out. */
export function handle(file: string, event: WpEvent, by: string | null = null): WpEvent {
  return appendEvent(file, { pad: event.pad, type: HANDLED, data: { event: event.id } }, 'cli', by)
}

// ---- handing out ---------------------------------------------------------------------------------

/**
 * Which event types reach an agent unasked: a form's answers (types without a colon) always, and of
 * the plugins' events (`<plugin>:<what>`) those declared `handOut: true`, given in `handedOut`.
 */
export const forAgent =
  (handedOut: ReadonlySet<string> = new Set()) =>
  (type: string): boolean =>
    !type.includes(':') || handedOut.has(type)

export interface HandOutOptions {
  /** which event types it hands out unasked (see forAgent); a filter's `type` is handed out always */
  forAgent?: (type: string) => boolean
  /** stop after this many (default: no limit) */
  count?: number
  /**
   * `workpad listen --wait`: everything there is now at once, and with nothing there,
   * the first that comes (and any that come with it), then stop
   */
  batch?: boolean
  /** after the backlog, follow the log for new events (default true) */
  follow?: boolean
  /** how often to look for new events, in ms (default 200) */
  interval?: number
  /** stops following */
  signal?: AbortSignal
  /**
   * who it hands out to: an identity, or null for an unnamed process. Its own events are never
   * handed to it, other agents' are; its received marks say it; `again` is what it received before.
   */
  agent?: string | null
  /**
   * The other ids `agent` goes by, read as each event comes (a channel adds to it): the sessions
   * its conversation had before (a resume, a clear), the session beside its `WORKPAD_AGENT`. An
   * event any of them wrote (`by`, or the `session` it was written in) is its own too, and what
   * they received it received before.
   */
  aliases?: ReadonlySet<string>
  /**
   * Mark each as received once handed out (default true). Without, the receiver marks it itself
   * once it has it (a channel: once its message is in the session).
   */
  mark?: boolean
  /**
   * An event's id (a channel catches up from it: Hearing.since, roles.ts): of the backlog before it, what
   * someone already received is skipped, unless it is the reader's. A session that takes pages on
   * gets what is new, not other agents' talk from before; `listen --wait` still hands it all out.
   */
  skipReceivedBefore?: string
  /**
   * An event's id (a channel that hears the page only from then on: Hearing.fresh, roles.ts): the
   * backlog before it is skipped, the reader's too, unless `agent` received it before. What earlier
   * sessions left waiting is said to it once, not pushed; `listen --wait` still hands it all out.
   */
  skipBefore?: string
  /**
   * An event's id: only the backlog before it, and of that only what `agent` hasn't received;
   * nothing followed. What a channel that skipped it (`skipBefore`) catches up with once the page
   * becomes the agent's (it listened on it, showed it, took it on by name).
   */
  upTo?: string
  /**
   * A channel's catch-up: of the backlog (what is there before it follows), no agent's message
   * (agentsMessage): another agent's talk is news as it comes, not when a page is taken up or a
   * channel confirmed later. The reader's answers, messages and comments still come; what comes
   * after is handed out as without it.
   */
  catchUp?: boolean
  /**
   * Where the catch-up's backlog ends: the last event in the log when the page was taken up (null:
   * it had none). What came after it is news, an agent's message too, though it was written before
   * the hand-out read the log (the channel listens on the page first, and the agent writing to it
   * may answer that at once). Without it, the backlog is all the hand-out finds when it starts.
   */
  catchUpTo?: string | null
  /**
   * Only the reader's events, no agent's: a listen on the pages no one follows takes the answers
   * waiting there, not what the page's own agents said on them.
   */
  readerOnly?: boolean
  /**
   * Leave out what another agent received: it has it, and is on it (or handed it on). A listen on
   * the pages no one follows takes what reached nobody, not what a session left for between turns.
   */
  notReceivedByOthers?: boolean
}

/**
 * Hand the events that match `filter` to `onEvent`, for agent `agent`: the reader's, and other
 * agents' (an agent's event says who wrote it, `by`; one that doesn't is handed to no one), never
 * its own (written by `agent` or one of its `aliases`). Each is marked received by `agent` once
 * handed out. First the backlog: what is not handled, also from before this started; of the
 * reader's, those `agent` received before come again, saying so (`again`), until handled; another
 * agent's message it received before doesn't: a message is news once, and an agent's message is
 * never handled by a reply, so it would come back at every start. Then, with `follow`, every new one as
 * it comes. The backlog and the following split the log at one line boundary, so no event falls
 * between them. Any number hand out from one log at once: each gets every event. Of the plugins'
 * events only those for an agent (`forAgent`), unless the filter asks for a type by name.
 *
 * Resolves with how many were handed out: once `count` is reached, after the backlog without
 * `follow`, or when `signal` aborts.
 */
export function handOut(
  file: string,
  filter: EventFilter,
  onEvent: (event: WpEvent, again: boolean) => void,
  options: HandOutOptions = {},
): Promise<number> {
  const { count = Infinity, follow: following = true, interval, signal, batch = false, mark = true, agent = null, upTo } = options
  return new Promise(resolve => {
    let got = 0
    let stop = () => {}
    const finish = () => {
      stop()
      signal?.removeEventListener('abort', finish)
      resolve(got)
    }
    // the pages it is on: a page that moves while it follows is followed on to its new id (moves.ts)
    let on = filter
    const wanted = wantedBy(options)
    // false once enough were handed out
    const hand = (e: WpEvent, again: boolean) => {
      // a message that names pictures kept for a chat says where they are on disk, for the agent to read
      onEvent(withImagePaths(e, path.dirname(file)), again)
      if (mark) receive(file, e, agent)
      // onEvent may have aborted it (a hand-out over several logs that has enough)
      return ++got < count && !signal?.aborted
    }
    if (count <= 0 || signal?.aborted) return finish()
    const { events, end } = read(file)
    for (const { event, again } of backlog(events, filter, options)) if (!hand(event, again)) return finish()
    if (upTo) return finish()
    // a batch: what there was, if anything; else it goes on for the first to come
    if (batch && got) return finish()
    if (!following || upTo) return finish()
    signal?.addEventListener('abort', finish)
    stop = follow(
      file,
      end,
      e => {
        if (e.type === MOVED)
          on = { ...on, page: on.page ? afterMove(e, on.page) : on.page, pages: on.pages?.map(p => afterMove(e, p)) }
        if (got < count && wanted(e, on) && !hand(e, false)) return finish()
        // a batch ends with the first that came, once the events read with it are handed out too
        if (batch && got) queueMicrotask(finish)
      },
      { interval },
    )
  })
}

/** Which events a hand-out takes, by who wrote them and what they are (handOut): of `filter`'s. */
function wantedBy({ forAgent: isForAgent = forAgent(), agent = null, aliases = new Set<string>(), readerOnly = false }: HandOutOptions) {
  // whose events: the reader's, and another agent's that says who it is
  const me = (id: string | undefined) => !!id && (id === agent || aliases.has(id))
  const own = (e: WpEvent) => me(e.by) || me(e.session)
  const fromOthers = (e: WpEvent) => fromReader(e) || (!readerOnly && !!e.by && !own(e))
  // of those, the ones for an agent, unless the filter names a type; never a quiet chat message
  // (status.ts isQuiet: a tool call, a status line), which is no prompt, whatever is asked for
  return (e: WpEvent, on: EventFilter) => fromOthers(e) && !isQuiet(e) && matches(e, on) && (!!on.type || isForAgent(e.type))
}

/**
 * What a hand-out takes from a log as it is (`events`, in order): the backlog handOut hands out
 * before it follows, by the same `options`, each with whether `agent` received it before (`again`).
 * Pure: it marks nothing. A relayed listen on a remote's pad reads it of that pad's events.
 */
export function backlog(events: WpEvent[], filter: EventFilter, options: HandOutOptions = {}): { event: WpEvent; again: boolean }[] {
  const { agent = null, aliases = new Set<string>(), skipReceivedBefore, skipBefore, upTo, notReceivedByOthers = false, catchUp = false, catchUpTo } = options
  const me = (id: string | undefined) => !!id && (id === agent || aliases.has(id))
  const wanted = wantedBy(options)
  const handled = handledIds(events)
  // what this identity received before, by id: handed out again, it says so
  const before = receivedBy(events, agent)
  for (const alias of aliases) for (const id of receivedBy(events, alias)) before.add(id)
  const others = notReceivedByOthers
    ? new Set(
        events
          .filter(e => e.type === RECEIVED && !fromReader(e) && !me(e.by) && (e.by ?? null) !== agent)
          .map(e => String(e.data?.event)),
      )
    : new Set<string>()
  // the past before a channel's subscription: what someone received, unless it is the reader's
  let skipping = !!skipReceivedBefore
  const receivedAny = skipping ? receivedIds(events) : new Set<string>()
  // the past before the agent came to hear the page (skipBefore), or the past alone (upTo)
  let past = !!skipBefore
  // the catch-up's backlog, up to and with catchUpTo when given
  let catching = catchUp && catchUpTo !== null
  const out: { event: WpEvent; again: boolean }[] = []
  for (const e of events) {
    const inCatchUp = catching
    if (catching && catchUpTo !== undefined && e.id === catchUpTo) catching = false
    if (upTo && e.id === upTo) break
    if (upTo && before.has(e.id)) continue
    if (past && e.id === skipBefore) past = false
    if (past && !before.has(e.id)) continue
    if (skipping && e.id === skipReceivedBefore) skipping = false
    if (skipping && !fromReader(e) && receivedAny.has(e.id)) continue
    // another agent's message this agent had already: not again
    if (!fromReader(e) && before.has(e.id)) continue
    // a catch-up brings what waits for the agent, not other agents' talk from before
    if (inCatchUp && agentsMessage(e)) continue
    if (wanted(e, filter) && !handled.has(e.id) && !others.has(e.id)) out.push({ event: e, again: before.has(e.id) })
  }
  return out
}

/**
 * Is it an agent's message (or other event an agent wrote), not the reader's: what a channel's
 * catch-up leaves out (HandOutOptions.catchUp). The server's nudges (a stale task list's) are
 * written by no agent: they are not.
 */
export const agentsMessage = (e: WpEvent): boolean => !fromReader(e) && typeof e.data?.nudge !== 'string'

/** The ids of the events `agent` received (null: an unnamed process, whose marks say no one). */
export function receivedBy(events: WpEvent[], agent: string | null): Set<string> {
  const ids = new Set<string>()
  for (const e of events)
    if (e.type === RECEIVED && e.from === 'cli' && (e.by ?? null) === agent && typeof e.data?.event === 'string')
      ids.add(e.data.event)
  return ids
}
