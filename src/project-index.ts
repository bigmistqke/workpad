/**
 * Builds a project as the board gives it: its pages, what waits on each, and its conversations.
 *
 * A project as the board gives it (src/pages/board.ts): its pages, the latest changed first, with
 * what waits on each and the task lists running on it, and its conversations (src/conversations.ts).
 * The shared server's overview has one per project it serves; a project's own server has its own at
 * `/`, a board of one.
 */
import fs from 'node:fs'
import { readEvents } from './events.ts'
import { answersFor, firstAnchors, waitingOpen } from './status.ts'
import { isStale, running } from '../plugins/task/state.ts'
import type { IndexChat, IndexPage, IndexProject, PageStatus } from './define.ts'

/** Who the project is on the board: everything of an IndexProject but its pages. */
export type ProjectLabel = Pick<IndexProject, 'entry' | 'group' | 'name' | 'label' | 'dir' | 'base'>

/** A project's pages and what waits on each, from its pages' status and its log; its chats as they come. */
export async function projectIndex(
  at: ProjectLabel,
  status: () => Promise<{ statuses: PageStatus[]; chats: IndexChat[] }>,
  eventsFile: string,
): Promise<IndexProject> {
  let statuses: PageStatus[]
  let chats: IndexChat[]
  try {
    ;({ statuses, chats } = await status())
  } catch (err) {
    return { ...at, pages: [], active: 0, chats: [], error: (err as Error).message }
  }
  // each page's running task lists (plugins/task), the one moved last first: a line each on the card
  const now = Date.now()
  const runs = new Map<string, NonNullable<IndexPage['tasks']>>()
  for (const r of running(readEvents(eventsFile)))
    runs.set(r.page, [...(runs.get(r.page) ?? []), { id: r.id, title: r.plan?.title ?? null, step: r.plan?.step ?? null, note: r.note, n: r.n, total: r.total, ts: r.ts, stale: isStale(r, now) }])
  const pages = statuses
    .map((p): IndexPage => ({
      page: p.page,
      title: p.title,
      badges: p.badges,
      labels: p.labels,
      url: `${at.base}/${p.page.split('/').map(encodeURIComponent).join('/')}`,
      mtime: mtimeOf(p.file),
      updated: Math.max(mtimeOf(p.file), p.updated ? Date.parse(p.updated) : 0),
      open: waitingOpen(p),
      unread: p.unread.length,
      unreceived: answersFor(p, 'unreceived').length,
      first: firstAnchors(p),
      tasks: runs.get(p.page) ?? [],
    }))
    .toSorted((a, b) => b.updated - a.updated)
  return { ...at, pages, active: pages[0]?.updated ?? 0, chats }
}

const mtimeOf = (file: string) => {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return 0
  }
}
