/** The `workpad release` command: releases held forms. */
import { releaseForms } from '../formstate.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, needProject, whoAmI, pageStatus } = c

  // held questions, open again
  const proj = needProject()
  const [target, ...forms] = positionals
  if (!target || !forms.length) throw new Error('usage: workpad release <page|file> <form>…')
  const p = await pageStatus(proj, target)
  releaseForms(proj.eventsFile, p, forms, await whoAmI(proj))
  console.log(`released on ${p.page}: ${forms.join(', ')}`)
  return
}
