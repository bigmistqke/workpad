/** The `workpad settle` command: settles forms. */
import fs from 'node:fs'
import { readEvents, fromReader } from '../events.ts'
import { settleForms } from '../formstate.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { first, opts, positionals, needProject, readInput, loaded, whoAmI, pageStatus, status } = c

  const { chatNames } = await import('../pages/markdown.ts') // loaded here: see the imports
  const { setBlock } = await import('../set.ts') // loaded here: see the imports
  // questions a conclusion reached elsewhere answered (in a chat, the design moving on): settled,
  // they stop counting as unanswered (status, the page's counter, the turn-end check). The page's
  // forms named, or with --all every open (and held) one (asked for, so it's never run by
  // mistake); an answer after it opens one again (status.ts, SETTLE)
  const proj = needProject()
  const target = positionals[0]
  if (!target) throw new Error('usage: workpad settle <pad|file> <form>… | --all')
  const p = await pageStatus(proj, target)
  const named = positionals.slice(1)
  if (named.length && opts.all) throw new Error('settle takes forms or --all, not both')
  if (!named.length && !opts.all)
    throw new Error(
      `name the forms to settle, or --all for every open one: open on ${p.page} ${p.open.length ? `are ${p.open.join(', ')}` : 'is none'}`,
    )
  // --replace-with: the form on the page becomes what was decided, in the same step. Made first,
  // so a form the page doesn't have settles nothing
  let replaced: string | null = null
  if (opts['replace-with'] !== undefined) {
    if (opts.all || named.length !== 1) throw new Error('--replace-with replaces one form: name it, without --all')
    const name = named[0]!
    // a form the reader answered stays: it folds into its box with their answer and its chat,
    // which is how the page shows the decision; a callout in its place would take them off it
    const answered = readEvents(proj.eventsFile).some(e => e.page === p.page && e.type === name && fromReader(e))
    if (answered)
      throw new Error(
        `the reader answered ${name} on ${p.page}: it stays, folded into its box with their answer. ` +
          `--replace-with is for a question nobody answered; change the text around the form instead`,
      )
    // a chat whose last message is the reader's is waiting for an answer: it would be left without
    // its form, and the reader without a reply
    const chat = readEvents(proj.eventsFile).filter(
      e => e.page === p.page && e.type === 'chat:message' && e.data?.chat === name,
    )
    if (chat.length && fromReader(chat[chat.length - 1]!))
      throw new Error(
        `the chat of ${name} on ${p.page} has a message from the reader without an answer: ` +
          `answer it in the chat first (workpad append), or settle without replacing (workpad settle ${p.page} ${name})`,
      )
    const source = fs.readFileSync(p.file, 'utf8')
    let markdown = readInput(opts['replace-with'], '--replace-with')
    // the form's chat stays where the form was, when it has messages: a chat block of its name
    // after the decision (unless the decision brings one), so it isn't left off the page
    const talked = readEvents(proj.eventsFile).some(
      e => e.page === p.page && e.type === 'chat:message' && e.data?.chat === name,
    )
    if (talked && !chatNames(markdown).includes(name)) markdown = `${markdown.trimEnd()}\n\n::chat{name=${name}}\n`
    replaced = setBlock(source, `form:${name}`, markdown)
  }
  const { forms, skipped } = settleForms(proj.eventsFile, p, opts.all ? 'all' : named, await whoAmI(proj))
  for (const { name, state } of skipped) console.error(`workpad: ${name} isn't open (${state}): left as it is`)
  console.log(forms.length ? `settled on ${p.page}: ${forms.join(', ')}` : `nothing to settle on ${p.page}`)
  if (replaced !== null) {
    fs.writeFileSync(p.file, replaced)
    console.log(`replaced the form ${named[0]} on ${p.page}`)
  }
  return
}
