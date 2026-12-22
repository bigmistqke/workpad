/**
 * Takes a page off the live pages, archived or destroyed: `workpad archive` and `destroy`, and the API's POST /api/wp/archive and /destroy.
 *
 * Either way its file leaves the pages and its events leave the log (answers, chats, comments, what
 * was read, received and handled), so it lingers neither as a page nor in the log. Archived, the
 * file is kept in .workpad/archive/ with what was answered on it written in (archive.ts); destroyed,
 * nothing is kept, and each plugin that keeps something for those events hears they went
 * (Plugin.removed).
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin, WpEvent } from './define.ts'
import type { Project } from './config.ts'
import { archivePage } from './archive.ts'
import { pruneEvents, readEvents } from './events.ts'
import { withAssetsDir } from './assets.ts'
import { checkedPageId, isRepoId } from './paths.ts'

export type Removal = 'archive' | 'destroy'

/** What became of a removed page: whether it had a file, its archive (archived), how many events left the log. */
export interface Removed {
  pad: string
  how: Removal
  file: boolean
  archive: string | null
  events: number
}

/** A refusal with the status a route answers it with. */
const refused = (message: string, status: number) => Object.assign(new Error(message), { status })

/**
 * Events gone from the log for good (prune, destroy, --drop-answers; not archive), told to each
 * plugin that keeps something for them (Plugin.removed): one that fails is said, and the rest go on.
 */
export async function tellRemoved(
  project: Pick<Project, 'name' | 'dir' | 'wp'>,
  plugins: Plugin[],
  events: WpEvent[],
  warn: (text: string) => void = console.error,
) {
  if (!events.length) return
  for (const p of plugins) {
    if (!p.removed) continue
    const ctx = withAssetsDir({ project: { name: project.name, dir: project.dir, wp: project.wp } }, project.wp, p.name)
    try {
      await p.removed(events, ctx)
    } catch (err) {
      warn(`workpad: plugin ${p.name}, on the events removed: ${(err as Error).message}`)
    }
  }
}

/**
 * Archive or destroy page `page` (an id, as it is now). `plugins`: the project's, asked for only
 * when needed (an archive's sections, a destroy's Plugin.removed); a destroy whose config fails to
 * load still goes, said through `warn`. Refused (an error with `status`) for a repository file, an
 * id that climbs out of the pages, and a page with neither a file nor events.
 */
export async function removePage(
  project: Pick<Project, 'name' | 'dir' | 'wp' | 'pagesDir' | 'eventsFile'>,
  page: string,
  how: Removal,
  plugins: () => Promise<Plugin[]>,
  warn: (text: string) => void = console.error,
): Promise<Removed> {
  if (!page || isRepoId(page) || page.startsWith('_/'))
    throw refused(`${page || '""'} is not a pad: ${how} is for the pads in .workpad/pages`, 400)
  const file = path.join(project.pagesDir, `${checkedPageId(page)}.md`)
  const exists = fs.existsSync(file)
  if (!exists && !readEvents(project.eventsFile).some(e => e.page === page))
    throw refused(`there is no pad ${page}, nor events of it`, 404)
  if (how === 'archive') {
    const done = await archivePage({
      wp: project.wp,
      eventsFile: project.eventsFile,
      page,
      source: exists ? fs.readFileSync(file, 'utf8') : null,
      plugins: await plugins(),
    })
    if (exists) fs.rmSync(file)
    // archived, the page keeps what its events named (the archive holds them)
    return { pad: page, how, file: exists, archive: done.file, events: done.events.length }
  }
  if (exists) fs.rmSync(file)
  const gone = pruneEvents(project.eventsFile, page)
  if (gone.length) {
    let loaded: Plugin[] | null = null
    try {
      loaded = await plugins()
    } catch (err) {
      warn(`workpad: the config didn't load, so no plugin heard of the events removed: ${(err as Error).message}`)
    }
    if (loaded) await tellRemoved(project, loaded, gone, warn)
  }
  return { pad: page, how, file: exists, archive: null, events: gone.length }
}
