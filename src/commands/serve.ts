/** The `workpad serve` command: starts the server that serves the project, or with no project the machine's root. */
import { readMachineConfig } from '../entries.ts'
import { whoServes } from '../running.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { project, needProject } = c
  // the server only for the commands that run one: every other command (the hooks' among them,
  // on every prompt) starts without it, a good part of its start-up time
  const { start } = await import('../serve.ts')
  // outside any project, with a machine config: the server of its root (to start at login, say)
  if (!project && readMachineConfig()) {
    await start({})
    return
  }
  // one that serves it already is left be (one of the root by an older workpad: taken over)
  await start(whoServes(needProject()))
  return
}
