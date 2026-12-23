/**
 * Refuses a write to a project's log when a newer workpad migrated the project than this process's code reaches.
 *
 * A process started before an update (a channel, a listen) keeps its old code in memory for days;
 * after `workpad migrate --write` it would append events in the old shape to a log every reader now
 * takes for the new one. So each write first compares the project's record (`.workpad/versions.json`,
 * src/steps.ts) with the steps this code has: workpad's own (src/migrations.ts) and those of the
 * plugins this process loaded for the project (knowSteps). An owner the record has ahead of them
 * refuses the write (NewerProjectError). The record is read again only when its file changed, so a
 * write costs one stat. A project older than the code is refused where commands start (`workpad
 * migrate`); one without a record is written as before.
 */
import fs from 'node:fs'
import { migrations } from './migrations.ts'
import { newest, ownerAt, readRecord, recordFile, type StepVersion } from './steps.ts'
import { timer } from './timers.ts'

/** A write refused because the project is newer than this process's code. */
export class NewerProjectError extends Error {
  override name = 'NewerProjectError'
}

export const isNewerProject = (err: unknown): err is NewerProjectError => err instanceof NewerProjectError

/** The newest step of each plugin loaded for a project, by its `.workpad` folder (the loader says them). */
const pluginSteps = new Map<string, Map<string, StepVersion>>()

/** The record of each project as last read: by its file's change time, size and inode. */
const cache = new Map<string, { key: string; refusal: string | null }>()

/** The plugins loaded for the project in `wp`: their steps count as this code's from now on. */
export function knowSteps(wp: string, plugins: readonly { name: string; migrations?: readonly { version: StepVersion }[] }[]) {
  const steps = new Map<string, StepVersion>()
  for (const p of plugins) if (p.migrations?.length) steps.set(p.name, newest(p.migrations))
  pluginSteps.set(wp, steps)
  cache.delete(wp)
}

/** What the record says this process's code can't write: the message, or null when it can. */
export function newerRefusal(wp: string): string | null {
  const stat = fs.statSync(recordFile(wp), { throwIfNoEntry: false })
  if (!stat) {
    cache.delete(wp)
    return null
  }
  const key = `${stat.mtimeMs}:${stat.size}:${stat.ino}`
  const kept = cache.get(wp)
  if (kept?.key === key) return kept.refusal
  const refusal = refusalOf(wp)
  cache.set(wp, { key, refusal })
  return refusal
}

function refusalOf(wp: string): string | null {
  let record: Record<string, StepVersion>
  try {
    record = readRecord(wp)
  } catch {
    // a record that isn't one is said by the commands that start on it (src/cli.ts), not here
    return null
  }
  const known = new Map(pluginSteps.get(wp) ?? [])
  known.set('workpad', newest(migrations))
  const ahead = [...known].filter(([owner, reach]) => owner in record && record[owner]! > reach)
  if (!ahead.length) return null
  return `This project was migrated by a newer workpad (${ahead.map(([o]) => ownerAt(o, record[o]!)).join(', ')}; this process's code reaches ${ahead.map(([o, v]) => ownerAt(o, v)).join(', ')}): restart this process on the current workpad.`
}

/** Throws NewerProjectError when the project in `wp` is newer than this process's code. */
export function guardWrite(wp: string): void {
  const refusal = newerRefusal(wp)
  if (refusal) throw new NewerProjectError(refusal)
}

/**
 * For a process that runs on (a listen, a channel): `quit` is called once, with the reason, when the
 * project in `wp` turns newer than this code (the record is looked at every `versionsCheck` ms), or
 * when a write anywhere in the process was refused for it and nothing caught that. Any other error
 * nothing caught ends the process as it would have. Returns what stops it.
 */
export function quitWhenNewer(wp: string, quit: (reason: string) => void): () => void {
  let done = false
  const once = (reason: string) => {
    if (done) return
    done = true
    stop()
    quit(reason)
  }
  const poll = setInterval(() => {
    const refusal = newerRefusal(wp)
    if (refusal) once(refusal)
  }, timer('versionsCheck'))
  poll.unref()
  const onError = (err: unknown) => {
    if (isNewerProject(err)) return once(err.message)
    // as without this handler: the process ends on it
    stop()
    setImmediate(() => {
      throw err
    })
  }
  process.on('uncaughtException', onError)
  process.on('unhandledRejection', onError)
  function stop() {
    clearInterval(poll)
    process.off('uncaughtException', onError)
    process.off('unhandledRejection', onError)
  }
  return stop
}
