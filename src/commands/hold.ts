/** The `workpad hold` command: holds forms open for an answer. */
import { holdForms } from '../formstate.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, needProject, whoAmI, pageStatus, status } = c

  // a question that waits on something else than the reader (another merge, a decision
  // elsewhere): held, with why, it stops counting as waiting for them, and is open again once
  // released (status.ts, HOLD)
  const proj = needProject()
  const [target, ...rest] = positionals
  const reason = rest.length > 1 ? rest.at(-1)! : ''
  const forms = rest.slice(0, -1)
  if (!target || !forms.length || !reason.trim()) throw new Error('usage: workpad hold <page|file> <form>… "<reason>"')
  const p = await pageStatus(proj, target)
  holdForms(proj.eventsFile, p, forms, reason, await whoAmI(proj))
  console.log(`held on ${p.page}: ${forms.join(', ')} (${reason.trim()})`)
  return
}
