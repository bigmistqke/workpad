/**
 * `workpad migrate` for the log: rewrites events an older workpad wrote to the shape this one reads.
 *
 * `workpad migrate` for the log: events written by an older workpad, rewritten to the shape this one
 * reads, as migrate.ts does for pages. Each migration is one change of an event type's shape, or an
 * event added where an older workpad wrote none; an event it has already done is one it leaves as it
 * is, so running it again changes nothing. The log is rewritten through `rewriteWith` (events.ts):
 * written anew and put in place in one rename, started over when an event was appended meanwhile, so
 * nothing a server appends while it runs is lost.
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import type { WpEvent } from './define.ts'
import { parseLines, rewriteWith } from './events.ts'
import { CHAT_MESSAGE, FLAG, HANDLED, RECEIVED } from './status.ts'
import { CHAT_NEW, DOCUMENT } from './chat-new.ts'
import { followMoves } from './moves.ts'
import { PLAN } from '../plugins/task/state.ts'
import { planFromMarkdown } from '../plugins/task/legacy.ts'

export interface LogMigration {
  /** a short name, for the summary: `read → flag` */
  name: string
  /** what it rewrites, a line */
  description: string
  /**
   * Its change, made from the whole log (its events as written, in order, after the migrations
   * before it): an event in the current shape, the same object when it needs no change, or a list,
   * the events in its place (one it adds before it, say).
   */
  plan(events: readonly WpEvent[]): (event: WpEvent) => WpEvent | WpEvent[]
}

/** `workpad:read { ids }` is `workpad:flag { ids, flag: 'seen' }`: reading is the reader's `seen` flag. */
const readToFlag: LogMigration = {
  name: 'read → flag',
  description: 'workpad:read { ids } is workpad:flag { ids, flag: seen }',
  plan: () => e => (e.type === 'workpad:read' ? { ...e, type: FLAG, data: { ...e.data, flag: 'seen' } } : e),
}

/** `progress:update` and `progress:stale` are `task:update` and `task:stale`: progress is named task list. */
const progressToTask: LogMigration = {
  name: 'progress → task',
  description: 'progress:update and progress:stale are task:update and task:stale',
  plan: () => e =>
    e.type === 'progress:update' || e.type === 'progress:stale'
      ? { ...e, type: `task:${e.type.slice('progress:'.length)}` }
      : e,
}

/**
 * A chat with messages and no `chat:new` (chat-new.ts) gets one, `source: document`, just before its
 * first message and with its time: every chat from before the event was drawn by a page's markdown,
 * also one whose block is gone since, which stays gone. Its page is that message's as written; which
 * chat it is goes by the page as it is now (the moves followed), so a page that moved gets one per chat.
 */
const chatNew: LogMigration = {
  name: 'chat:new',
  description: 'a chat with messages and no chat:new gets one, source: document, at its first message',
  plan(events) {
    const now = followMoves([...events])
    const key = (i: number) => `${now[i]!.page}\0${String(now[i]!.data?.chat)}`
    const born = new Set<string>()
    events.forEach((e, i) => {
      if (e.type === CHAT_NEW && typeof e.data?.chat === 'string') born.add(key(i))
    })
    // each chat's first message, of the chats without a chat:new
    const firsts = new Set<WpEvent>()
    events.forEach((e, i) => {
      if (e.type !== CHAT_MESSAGE || typeof e.data?.chat !== 'string' || born.has(key(i))) return
      born.add(key(i))
      firsts.add(e)
    })
    return e =>
      firsts.has(e)
        ? [
            {
              id: `${(Date.parse(e.ts) || Date.now()).toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
              ts: e.ts,
              page: e.page,
              type: CHAT_NEW,
              action: null,
              data: { chat: e.data.chat, source: DOCUMENT },
              from: 'cli',
            },
            e,
          ]
        : e
  },
}

/**
 * A comment's thread is a chat of its own, `comment-<the comment's id>` (plugins/comments): its
 * birth, `chat:new { chat, source: comments, about: <the comment's id> }`, right after the comment
 * and with its time, and each `comments:reply { replyTo, text }` a `chat:message { chat, text }` in
 * it, the rest of its data kept.
 */
const commentThreads: LogMigration = {
  name: 'comment threads → chats',
  description:
    'a comment gets its thread\'s chat:new (comment-<id>, source: comments, about: its id), and comments:reply { replyTo } is chat:message { chat: comment-<replyTo> }',
  plan(events) {
    const born = new Set(
      events.flatMap(e => (e.type === CHAT_NEW && typeof e.data?.chat === 'string' ? [`${e.page}\0${e.data.chat}`] : [])),
    )
    return e => {
      if (e.type === 'comments:reply' && typeof e.data?.replyTo === 'string') {
        const { replyTo, ...rest } = e.data
        return { ...e, type: CHAT_MESSAGE, data: { chat: `comment-${replyTo}`, ...rest } }
      }
      if (e.type !== 'comments:new' || born.has(`${e.page}\0comment-${e.id}`)) return e
      return [
        e,
        {
          id: `${(Date.parse(e.ts) || Date.now()).toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
          ts: e.ts,
          page: e.page,
          type: CHAT_NEW,
          action: null,
          data: { chat: `comment-${e.id}`, source: 'comments', about: e.id },
          from: e.from,
        },
      ]
    }
  },
}

/**
 * A task list's plan stored as markdown (0.23 to 0.27), `task:plan { id, text }`, is the plan as data,
 * `{ id, title, description?, steps }` (plugins/task/tasks.ts), turned into it by plugins/task/legacy.ts;
 * the rest of its data kept.
 */
const planAsData: LogMigration = {
  name: 'task:plan → data',
  description: 'task:plan { id, text }, a plan in markdown, is { id, title, description?, steps }',
  plan: () => e => {
    if (e.type !== PLAN || typeof e.data?.text !== 'string' || Array.isArray(e.data.steps)) return e
    const { text, ...rest } = e.data
    return { ...e, data: { ...rest, ...planFromMarkdown(text) } }
  },
}

/** `workpad:taken` and `workpad:picked` (0.10 and older) are `workpad:received` and `workpad:handled`. */
const RENAMED: Record<string, string> = { 'workpad:taken': RECEIVED, 'workpad:picked': HANDLED }
const takenToReceived: LogMigration = {
  name: 'taken → received',
  description: 'workpad:taken and workpad:picked are workpad:received and workpad:handled',
  plan: () => e => (RENAMED[e.type] ? { ...e, type: RENAMED[e.type]! } : e),
}

/** The log's migrations, in the order they run: each release's at the end. */
export const LOG_MIGRATIONS: LogMigration[] = [
  readToFlag,
  progressToTask,
  chatNew,
  commentThreads,
  planAsData,
  takenToReceived,
]

/** The log's events after `migrations`, each event's in a list in its place; with how many each changed. */
function migrated(events: WpEvent[], migrations: LogMigration[]) {
  let groups = events.map(e => [e])
  const counts = new Map<LogMigration, number>()
  for (const m of migrations) {
    const change = m.plan(groups.flat())
    groups = groups.map(group =>
      group.flatMap(e => {
        const out = change(e)
        if (out !== e) counts.set(m, (counts.get(m) ?? 0) + 1)
        return Array.isArray(out) ? out : [out]
      }),
    )
  }
  return { groups, counts }
}

/**
 * Migrate the log at `file`: each migration that would change events (`write`: does), with how many.
 * A log that isn't there has nothing to migrate.
 */
export function migrateLog(
  file: string,
  write: boolean,
  migrations: LogMigration[] = LOG_MIGRATIONS,
): { migration: LogMigration; changes: number }[] {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const { counts } = migrated(parseLines(text), migrations)
  if (write && counts.size)
    rewriteWith(file, events => {
      const { groups } = migrated(events, migrations)
      const by = new Map(events.map((e, i) => [e, groups[i]!]))
      return e => by.get(e) ?? e
    })
  return migrations.flatMap(m => (counts.get(m) ? [{ migration: m, changes: counts.get(m)! }] : []))
}
