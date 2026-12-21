/** The `workpad handled` command: marks answers as handled. */
import { readEvents, handledIds, handle } from '../events.ts'
import { replyTo } from '../status.ts'
import { isRemotePage } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { first, positionals, pageOpt, needProject, remoteCall, projectConfig, whoAmI } = c

  // the agent acted on these answers: they are handled, and no wait hands them out again
  const proj = needProject()
  if (!positionals.length) throw new Error('usage: workpad handled <event id> [<event id>…] [--page <remote page>]')
  // answers on a remote's page (`--page mini:rg/develop/workpad-dev`): handled there, as this
  // agent, through the shared server
  if (isRemotePage(pageOpt)) {
    const answer = (await remoteCall(proj, 'handled', {
      page: pageOpt,
      ids: positionals,
      agent: await whoAmI(proj),
    })) as { already?: string[] }
    const already = answer.already ?? []
    for (const id of already) console.error(`workpad: ${id} was handled already`)
    const done = positionals.filter(id => !already.includes(id))
    if (done.length) console.log(`handled ${done.join(' ')}`)
    return
  }
  // the plugins say which of their events want a reply in a chat instead (EventSpec.replyIn)
  await projectConfig(proj)
  const events = readEvents(proj.eventsFile)
  const handled = handledIds(events)
  const me = await whoAmI(proj)
  // every id known first, so a typo among them handles none, nor one of the reader's messages: a
  // chat message or a comment gets its answer where it was asked, a reply that handles it. Then
  // the ids it handled now, in one line: the marks themselves are the log's
  for (const id of positionals) {
    const event = events.find(e => e.id === id)
    if (!event) throw new Error(`no event ${id} in ${proj.eventsFile}`)
    const reply = replyTo(event)
    if (reply) throw new Error(reply)
  }
  const done: string[] = []
  for (const id of positionals) {
    const event = events.find(e => e.id === id)!
    if (handled.has(id)) console.error(`workpad: ${id} was handled already`)
    else {
      handle(proj.eventsFile, event, me)
      handled.add(id)
      done.push(id)
    }
  }
  if (done.length) console.log(`handled ${done.join(' ')}`)
  return
}
