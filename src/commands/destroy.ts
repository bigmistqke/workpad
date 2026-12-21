/** The `workpad archive` and `workpad destroy` commands: take a page away, with its events. */
import fs from 'node:fs'
import path from 'node:path'
import { readEvents } from '../events.ts'
import { usage } from '../plugins.ts'
import { removePage, type Removal } from '../remove.ts'
import type { Listener } from '../define.ts'
import { pageNow, running, relFile } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const exit: (code: number) => never = c.exit
  const { cmd, positionals, needProject, api, projectConfig } = c

  // a page that has done its job leaves the pages and the log, archived or not (src/remove.ts)
  const target = positionals[0]
  if (!target) throw new Error(`usage: workpad ${cmd} <page|file>`)
  const proj = needProject()
  const id = pageNow(proj, target)
  if (id.startsWith('-/'))
    throw new Error(
      `${target} is a file of the repository, not a page: ${cmd} is for the pages in ${relFile(proj.pagesDir)}`,
    )
  // nothing to remove: said before anything else
  if (!fs.existsSync(path.join(proj.pagesDir, `${id}.md`)) && !readEvents(proj.eventsFile).some(e => e.page === id)) {
    console.error(`workpad: there is no page ${id}, nor events of it`)
    exit(1)
  }
  // an agent still waiting on it would wait on nothing
  const base = await running(proj)
  if (base) {
    try {
      const listening = (
        (await (await fetch(`${base}/api/wp/listeners?page=${encodeURIComponent(id)}`)).json()) as Listener[]
      ).filter(l => l.page === id)
      if (listening.length)
        console.error(
          `workpad: ${listening.length} still listen${listening.length > 1 ? '' : 's'} on ${id}; stop ${listening.length > 1 ? 'them' : 'it'}, ${listening.length > 1 ? 'they' : 'it'} will hear nothing more`,
        )
    } catch {
      /* the server is going: nothing to say */
    }
  }
  const done = await removePage(proj, id, cmd as Removal, async () => (await projectConfig(proj)).plugins)
  const kept = done.archive ? `, kept with its answers in ${relFile(done.archive)}` : ''
  console.log(
    `${cmd === 'archive' ? 'archived' : 'destroyed'} ${id}: ${done.file ? 'removed its file' : 'it had no file'}${kept}, and ${done.events} event${done.events === 1 ? '' : 's'} from the log`,
  )
  return
}
