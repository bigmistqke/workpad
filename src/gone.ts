/**
 * Archives a page whose file went some other way than workpad's own, after a grace period.
 *
 * A page whose file went some other way than workpad's own (`rm`, a git checkout, an editor) would
 * leave its events in the log for good: the log would hold a page that isn't there, and its name
 * would stay taken. Once its file has been gone a while (the grace: a branch switch takes files
 * away for a moment and brings them back), it is archived as `workpad archive` does it (archive.ts),
 * and its events leave the log. Such an archive is marked as one made for a page that went: a
 * record beside the archives, `.workpad/archive/.gone/<page>.json`, holding its events as the log
 * had them. When a file comes back under that page's id, its events go back into the log, its
 * archive and record go: a long branch switch loses nothing. A deliberate `workpad archive` writes
 * no record, and stays archived whatever file comes later.
 *
 * The server does it (watchGone, for each project it serves: started with the grace from its
 * start, so pages already gone when it starts are taken up too); `workpad migrate --write` does it
 * at once for a board whose server isn't running (migrateGone).
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin, WpEvent } from './define.ts'
import { archivePage } from './archive.ts'
import { read, readEvents, rewriteWith } from './events.ts'
import { climbs, inside, isRepoId } from './paths.ts'

/** What of a project this needs: its .workpad folder, its pages and its log. */
export interface GoneProject {
  wp: string
  pagesDir: string
  eventsFile: string
}

/** How long a page's file is gone before its events are archived: `WORKPAD_GONE_GRACE` ms, else a minute. */
export function goneGrace(): number {
  const ms = Number(process.env.WORKPAD_GONE_GRACE)
  return process.env.WORKPAD_GONE_GRACE && Number.isFinite(ms) && ms >= 0 ? ms : 60_000
}

/** What marks a page archived because its file went: its record, by page id. */
export const goneDir = (wp: string) => path.join(wp, 'archive', '.gone')
const recordFile = (wp: string, page: string) => inside(goneDir(wp), `${page}.json`)

/** A page archived because its file went: its archives (one per time it went) and its events as written. */
export interface GoneRecord {
  page: string
  /** the archives' files, relative to the .workpad folder */
  archives: string[]
  events: WpEvent[]
}

/**
 * Whether `page` is one of the pages folder's (not the overview, a repository file, the server's
 * own, nor an id with `..` that a log written by hand or before they were refused may hold).
 */
const isPageId = (page: string) => !!page && !isRepoId(page) && !page.startsWith('_/') && !climbs(page)

/** Whether page `page` is there: its file, or a folder of pages by that name. */
function there(project: GoneProject, page: string) {
  const at = inside(project.pagesDir, page)
  if (!at) return true // not a place in the pages folder: nothing of this module's
  return fs.existsSync(`${at}.md`) || fs.existsSync(at)
}

/** The pages with events in the log and no file, in the order they first came. */
export function gonePages(project: GoneProject, events: WpEvent[] = readEvents(project.eventsFile)): string[] {
  const pages = new Set<string>()
  for (const e of events) if (typeof e.page === 'string' && isPageId(e.page)) pages.add(e.page)
  return [...pages].filter(page => !there(project, page))
}

function readRecord(wp: string, page: string): GoneRecord | null {
  const file = recordFile(wp, page)
  if (!file) return null
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as GoneRecord
  } catch {
    return null
  }
}

/** The pages archived because their file went (their records), each by id. */
export function goneRecords(wp: string): string[] {
  const dir = goneDir(wp)
  let names: string[]
  try {
    names = fs.readdirSync(dir, { recursive: true }) as string[]
  } catch {
    return []
  }
  return names.filter(n => n.endsWith('.json')).map(n => n.slice(0, -'.json'.length).split(path.sep).join('/'))
}

/**
 * Archive page `page`, whose file is gone, as `workpad archive` does, marked as gone (its record):
 * with `source`, its text as last known, or without (null). A page gone before and not back has
 * one record: this time's archive and events are added to it. Returns the archive's file and how
 * many events left the log; null when it has none (nothing to archive).
 */
export async function archiveGone(
  project: GoneProject,
  page: string,
  { source = null, plugins }: { source?: string | null; plugins: Plugin[] },
): Promise<{ file: string; events: number } | null> {
  const record = recordFile(project.wp, page)
  if (!record || !isPageId(page)) return null
  if (!readEvents(project.eventsFile).some(e => e.page === page)) return null
  const done = await archivePage({ wp: project.wp, eventsFile: project.eventsFile, page, source, plugins })
  const before = readRecord(project.wp, page)
  const next: GoneRecord = {
    page,
    archives: [...(before?.archives ?? []), path.relative(project.wp, done.file).split(path.sep).join('/')],
    events: [...(before?.events ?? []), ...done.raw],
  }
  fs.mkdirSync(path.dirname(record), { recursive: true })
  fs.writeFileSync(record, JSON.stringify(next) + '\n')
  return { file: done.file, events: done.raw.length }
}

/**
 * Bring back page `page`, archived because its file went, now that a file is there again: its
 * events back into the log, each in its place by time (one the log has already, by id, not again),
 * its archives and record removed. Returns how many events came back; null when it has no record.
 */
export function restoreGone(project: GoneProject, page: string): number | null {
  const file = recordFile(project.wp, page)
  const record = readRecord(project.wp, page)
  if (!file || !record) return null
  let back = 0
  const has = new Set(read(project.eventsFile).events.map(e => e.id))
  const missing = record.events.filter(e => !has.has(e.id)).sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
  if (missing.length) {
    const written = rewriteWith(project.eventsFile, events => {
      const there = new Set(events.map(e => e.id))
      const todo = missing.filter(e => !there.has(e.id))
      const last = events[events.length - 1]
      let i = 0
      return e => {
        const before: WpEvent[] = []
        while (i < todo.length && todo[i]!.ts <= e.ts) before.push(todo[i++]!)
        if (e === last) return [...before, e, ...todo.slice(i)]
        return before.length ? [...before, e] : e
      }
    })
    back = written.added
    // a log with no events: each appended
    if (!written.added && !readEvents(project.eventsFile).length) {
      fs.mkdirSync(path.dirname(project.eventsFile), { recursive: true })
      fs.appendFileSync(project.eventsFile, missing.map(e => JSON.stringify(e) + '\n').join(''))
      back = missing.length
    }
  }
  for (const a of record.archives) {
    const at = inside(project.wp, a)
    if (at) fs.rmSync(at, { force: true })
  }
  fs.rmSync(file, { force: true })
  return back
}

/**
 * Make page `page`'s archive a deliberate one, as `workpad archive` leaves it: its record goes, its
 * archives stay, so a file made under its id later brings nothing back. `workpad new` calls it
 * before it writes the page's file: a page it makes under an old name starts empty. Returns whether
 * it had a record.
 */
export function keepArchived(wp: string, page: string): boolean {
  const file = recordFile(wp, page)
  if (!file || !fs.existsSync(file)) return false
  fs.rmSync(file, { force: true })
  return true
}

/** What watchGone gives: `changed` for a change in the pages folder, `stop` to end it. */
export interface GoneWatch {
  /**
   * Something changed in the pages folder: `rel` is its path there (`plan.md`, `design`, '' the
   * folder itself). A page's text is read again, and the pages looked over shortly after.
   */
  changed(rel: string): void
  stop(): void
}

/**
 * Follow `project`'s pages for files that go and come back, as the server does, told of each change
 * in the pages folder by the server's own watch (`changed`; it has none of its own): a page with
 * events whose file is gone for `grace` ms is archived (archiveGone), with its text as last read
 * here; a page archived so whose file is there again is brought back (restoreGone). Pages already
 * gone when it starts wait the grace from then. `plugins`: the config's, asked when a page is
 * archived. `say`: what it did, a line.
 */
export function watchGone(
  project: GoneProject,
  {
    grace = goneGrace(),
    plugins,
    say = () => {},
  }: { grace?: number; plugins: () => Promise<Plugin[]>; say?: (line: string) => void },
): GoneWatch {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  // each page's text as last read: what its archive keeps, once its file is gone
  const sources = new Map<string, string>()
  const remember = (page: string) => {
    const file = inside(project.pagesDir, `${page}.md`)
    if (!file) return
    try {
      sources.set(page, fs.readFileSync(file, 'utf8'))
    } catch {
      /* gone already, or a folder */
    }
  }
  let stopped = false

  function sweep() {
    if (stopped) return
    // back: its events into the log again
    for (const page of goneRecords(project.wp)) {
      if (!there(project, page)) continue
      try {
        const n = restoreGone(project, page)
        if (n != null) say(`${page} is back: ${n} event${n === 1 ? '' : 's'} back in the log from its archive`)
      } catch (err) {
        say(`${page} is back, but its events could not be put back: ${(err as Error).message}`)
      }
    }
    const gone = new Set(gonePages(project))
    for (const [page, t] of timers)
      if (!gone.has(page)) {
        clearTimeout(t)
        timers.delete(page)
      }
    for (const page of gone) {
      if (timers.has(page)) continue
      const t = setTimeout(() => void archive(page), grace)
      t.unref?.()
      timers.set(page, t)
    }
  }

  async function archive(page: string) {
    timers.delete(page)
    if (stopped || !gonePages(project).includes(page)) return
    try {
      const done = await archiveGone(project, page, { source: sources.get(page) ?? null, plugins: await plugins() })
      sources.delete(page)
      if (done)
        say(
          `${page}'s file is gone: archived in ${path.relative(project.wp, done.file)}, ${done.events} event${done.events === 1 ? '' : 's'} out of the log`,
        )
    } catch (err) {
      say(`${page}'s file is gone, but it could not be archived: ${(err as Error).message}`)
    }
  }

  // the text of each page with events, as it starts
  for (const e of readEvents(project.eventsFile)) if (isPageId(e.page) && !sources.has(e.page)) remember(e.page)

  let sweepTimer: ReturnType<typeof setTimeout> | undefined
  sweep()
  return {
    changed(rel) {
      if (stopped) return
      if (rel.endsWith('.md')) remember(rel.slice(0, -'.md'.length))
      clearTimeout(sweepTimer)
      sweepTimer = setTimeout(sweep, 100)
      sweepTimer.unref?.()
    },
    stop() {
      stopped = true
      clearTimeout(sweepTimer)
      for (const t of timers.values()) clearTimeout(t)
      timers.clear()
    },
  }
}

/**
 * The pages gone with events left in the log (`workpad migrate`), and with `write` each archived
 * at once as watchGone does (`--write`, for a board whose server isn't running). `plugins` is
 * asked only when there is one to archive.
 */
export async function migrateGone(
  project: GoneProject,
  write: boolean,
  plugins: () => Promise<Plugin[]>,
): Promise<{ page: string; events: number; file: string | null }[]> {
  const events = readEvents(project.eventsFile)
  const pages = gonePages(project, events)
  if (!pages.length) return []
  const loaded = write ? await plugins() : []
  const out: { page: string; events: number; file: string | null }[] = []
  for (const page of pages) {
    if (!write) {
      out.push({ page, events: events.filter(e => e.page === page).length, file: null })
      continue
    }
    const done = await archiveGone(project, page, { plugins: loaded })
    if (done) out.push({ page, events: done.events, file: done.file })
  }
  return out
}
