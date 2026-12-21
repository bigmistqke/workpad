/** The `workpad serve` command: starts the project's server, or the shared one. */
import { isShared } from '../running.ts'
import { readMachineConfig } from '../entries.ts'
import { running } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const exit: (code: number) => never = c.exit
  const { project, needProject } = c

  // outside any project, with a machine config: the shared server (to start at login, say)
  if (!project && readMachineConfig()) {
    const { startShared } = await import('../serve.ts')
    await startShared()
    return
  }
  const proj = needProject()
  if (isShared(proj)) {
    // the shared server, for every project of the root; it takes over from an older one itself
    const { startShared } = await import('../serve.ts')
    await startShared()
    return
  }
  const base = await running(proj)
  if (base) {
    console.error(`workpad: ${proj.name} is already served at ${base}`)
    exit(1)
  }
  // the server only for the commands that run one: every other command (the hooks' among them,
  // on every prompt) starts without it, a good part of its start-up time
  const { start } = await import('../serve.ts')
  await start(proj)
  return
}
