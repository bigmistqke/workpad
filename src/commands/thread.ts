/** The `workpad thread` command: prints a comment thread of a page. */
import fs from 'node:fs'
import path from 'node:path'
import { read, readEvents } from '../events.ts'
import { withImagePaths } from '../../plugins/chat/uploads.ts'
import type { WpEvent } from '../define.ts'
import { inside, isRepoId } from '../paths.ts'
import { isRemotePage } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, pageOpt, needProject, remoteCall, loaded, projectConfig } = c

  const { thread } = await import('../thread.ts') // loaded here: see the imports
  // an answer with its question: the form as written, the answers to it, and its chat (src/thread.ts)
  const eventId = positionals[0]
  if (!eventId) throw new Error('usage: workpad thread <event id> [--page <remote page>]')
  const proj = needProject()
  // an answer on a remote's page (`--page mini:rg/develop/workpad-dev`): read there, through the shared server
  if (isRemotePage(pageOpt)) {
    await projectConfig(proj)
    const there = (await remoteCall(proj, `thread?page=${encodeURIComponent(pageOpt)}`)) as {
      events: WpEvent[]
      source: string
    }
    if (!there.events.some(e => e.id === eventId)) throw new Error(`no event ${eventId} on ${pageOpt}`)
    console.log(thread(eventId, there.events, there.source))
    return
  }
  // what the plugins say a chat's messages are about (PluginChats.context)
  await projectConfig(proj)
  const events = readEvents(proj.eventsFile)
  const event = events.find(e => e.id === eventId)
  if (!event) throw new Error(`no event ${eventId} in ${proj.eventsFile}`)
  // a served file of the repository (`-/job/job.md`) is a page as one in the pages folder is
  const file = isRepoId(event.page) ? inside(proj.dir, event.page.slice(2)) : path.join(proj.pagesDir, `${event.page}.md`)
  const source = file && fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(file, 'utf8') : ''
  console.log(
    thread(
      eventId,
      // the pictures its messages name, with where they are on disk (plugins/chat/uploads.ts)
      events.filter(e => e.page === event.page).map(e => withImagePaths(e, proj.wp)),
      source,
    ),
  )
  return
}
