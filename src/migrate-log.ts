// `workpad migrate` for the log: events written by an older workpad, rewritten to the shape this one
// reads, as migrate.ts does for pages. Each migration is one change of an event type's shape; an event
// it has already done is one it leaves as it is, so running it again changes nothing. The log is
// rewritten through `rewrite` (events.ts): written anew and put in place in one rename, started over
// when an event was appended meanwhile, so nothing a server appends while it runs is lost.
import fs from 'node:fs'
import type { WpEvent } from './define.ts'
import { parseLines, rewrite } from './events.ts'
import { FLAG } from './status.ts'

export interface LogMigration {
  /** a short name, for the summary: `read → flag` */
  name: string
  /** what it rewrites, a line */
  description: string
  /** The event in the current shape: the same object when it needs no change. */
  apply(event: WpEvent): WpEvent
}

/** `workpad:read { ids }` is `workpad:flag { ids, flag: 'seen' }`: reading is the reader's `seen` flag. */
const readToFlag: LogMigration = {
  name: 'read → flag',
  description: 'workpad:read { ids } is workpad:flag { ids, flag: seen }',
  apply: e => (e.type === 'workpad:read' ? { ...e, type: FLAG, data: { ...e.data, flag: 'seen' } } : e),
}

/** `progress:update` and `progress:stale` are `task:update` and `task:stale`: progress is named task list. */
const progressToTask: LogMigration = {
  name: 'progress → task',
  description: 'progress:update and progress:stale are task:update and task:stale',
  apply: e =>
    e.type === 'progress:update' || e.type === 'progress:stale'
      ? { ...e, type: `task:${e.type.slice('progress:'.length)}` }
      : e,
}

/** The log's migrations, in the order they run: each release's at the end. */
export const LOG_MIGRATIONS: LogMigration[] = [readToFlag, progressToTask]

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
  const counts = new Map<LogMigration, number>()
  const migrated = (e: WpEvent, count: boolean) =>
    migrations.reduce((event, m) => {
      const next = m.apply(event)
      if (count && next !== event) counts.set(m, (counts.get(m) ?? 0) + 1)
      return next
    }, e)
  for (const e of parseLines(text)) migrated(e, true)
  if (write && counts.size) rewrite(file, e => migrated(e, false))
  return migrations.flatMap(m => (counts.get(m) ? [{ migration: m, changes: counts.get(m)! }] : []))
}

