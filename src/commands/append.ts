/** The `workpad append` command: appends an event to the log. */
import path from 'node:path'
import { appendEvent, read } from '../events.ts'
import { usage } from '../plugins.ts'
import { formOfChat, refusal, whose } from '../status.ts'
import { settleForms } from '../formstate.ts'
import type { PadStatus } from '../define.ts'
import { existingPage, keepImages } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const {
    rest,
    opts,
    pageOpt,
    needProject,
    remoteCall,
    isRemotePad,
    eventData,
    refuseBrokenMessage,
    projectConfig,
    whoAmIWithSession,
    pageStatus,
    status,
  } = c

  // the agent's side of the log: anything a page's plugins understand, such as a reply to a
  // comment. Waits skip what is appended here, so an agent does not hear its own events.
  const proj = needProject()
  if (!pageOpt || !opts.type)
    throw new Error(
      "usage: workpad append --pad <pad|file> --type <type> [--data '<json>' | --file <file|->] [--text-file <file|->] [--settles [<form>,…]] [--quiet]",
    )
  // a remote's pad (`mini:rg/develop/workpad-dev`): appended there as this agent, through the
  // project's server with the remote's token (src/remote-relay.ts)
  if (await isRemotePad(proj, pageOpt)) {
    const data = (eventData() ?? {}) as Record<string, unknown>
    if (opts.settles !== undefined) throw new Error("--settles isn't taken on a remote's pad. Nothing was appended.")
    if (opts.quiet) {
      if (opts.type !== 'chat:message') throw new Error('--quiet goes with a chat message (--type chat:message)')
      data.quiet = true
    }
    const refused = refusal(opts.type, data, (await projectConfig(proj)).requires)
    if (refused)
      throw new Error(
        `${refused}\nNothing was appended. Pass it so the shell's quoting can't lose it: the JSON in a file with --file message.json, or the text on standard input with --text-file -`,
      )
    const { me, session } = await whoAmIWithSession(proj)
    if (!me)
      throw new Error(
        "who writes it? A remote's pad takes an agent's reply: --agent, WORKPAD_AGENT, or a plugin's session",
      )
    const event = (await remoteCall(proj, 'append', { pad: pageOpt, type: opts.type, data, agent: me, session })) as {
      id: string
    }
    console.log(`appended ${event.id}`)
    return
  }
  // a page that exists: events for one nobody shows are lost to everyone (a page's path read as a
  // file of the repository once wrote to `-/design/docking.md`)
  const page = existingPage(proj, pageOpt).id
  const data = (eventData() ?? {}) as Record<string, unknown>
  // --quiet: a chat message that is status, not prose (a tool call, a progress line): no news
  // to the reader and no prompt for an agent (status.ts isQuiet). One that settles a question is
  // prose by definition
  if (opts.quiet) {
    if (opts.type !== 'chat:message') throw new Error('--quiet goes with a chat message (--type chat:message)')
    data.quiet = true
  }
  if (opts.type === 'chat:message' && data.quiet === true && opts.settles !== undefined)
    throw new Error(
      'a quiet message settles nothing: --settles is for a reply that decided the question, which is news to the reader. Send it without --quiet. Nothing was appended.',
    )
  if (opts.type === 'chat:message') await keepImages(proj, data)
  // an event without the data its type requires shows nowhere (a chat message with no text):
  // most often its JSON was lost to the shell's quoting
  const refused = refusal(opts.type, data as Record<string, unknown>, (await projectConfig(proj)).requires)
  if (refused)
    throw new Error(
      `${refused}\nNothing was appended. Pass it so the shell's quoting can't lose it: the JSON in a file with --file message.json, or the text on standard input with --text-file -`,
    )
  // --settles: the reply decided forms of the page; they are settled by it in the same step, each
  // with this message as what settled it. Checked before anything is written: a name the page
  // lacks appends nothing
  let settles: { p: PadStatus; forms: string[] } | null = null
  if (opts.settles !== undefined) {
    if (opts.type !== 'chat:message') throw new Error('--settles goes with a chat message (--type chat:message)')
    const p = await pageStatus(proj, page)
    const open = `open on ${p.pad} ${p.open.length ? `are ${p.open.join(', ')}` : 'is none'}`
    const named = String(opts.settles)
      .split(',')
      .map(n => n.trim())
      .filter(Boolean)
    // the form whose chat it is: its own, or one written in it (`<form>/<name>`)
    const own = formOfChat(String(data.chat), p.asks)
    if (!named.length && !own)
      throw new Error(
        `--settles without names settles the form whose chat the message is in, and ${data.chat} is no form's chat on ${p.pad}: name the forms (--settles a,b); ${open}. Nothing was appended.`,
      )
    const unknown = named.filter(n => !p.asks.includes(n))
    if (unknown.length) throw new Error(`no form ${unknown.join(', ')} on ${p.pad}: ${open}. Nothing was appended.`)
    settles = { p, forms: named.length ? named : [own!] }
  }
  // a chat message is checked as a page is: one with problems is refused
  if (typeof data.text === 'string')
    await refuseBrokenMessage(
      proj,
      page,
      opts.type,
      data.text,
      `${page}: the message in ${data.chat}`,
      'nothing was appended',
    )
  const { me, session } = await whoAmIWithSession(proj)
  // its id alone, for `workpad edit` or a `replaces`: the agent just wrote the rest, and an agent
  // pays for every byte printed (a chat reply echoed back cost its length twice)
  const event = appendEvent(proj.eventsFile, { pad: page, type: opts.type, data }, 'cli', me, session)
  console.log(`appended ${event.id}`)
  if (settles) {
    const { forms, skipped } = settleForms(proj.eventsFile, settles.p, settles.forms, me, event.id)
    for (const { name, state } of skipped) console.error(`workpad: ${name} isn't open (${state}): left as it is`)
    if (forms.length) console.log(`settled ${forms.join(', ')}`)
  }
  return
}
