/** A project a test makes by hand: its pads folder, and the record of a project that has had every step. */
import fs from 'node:fs'
import path from 'node:path'
import { builtins } from '../plugins/index.ts'
import { ownersOf } from '../src/migrate.ts'
import { newest, writeRecord, type Versions } from '../src/steps.ts'

/** Each owner's newest number: workpad's own, and each built-in plugin's with steps. */
export function newestVersions(): Versions {
  return Object.fromEntries(ownersOf(builtins()).map(o => [o.name, newest(o.steps)]))
}

/**
 * `<dir>/.workpad/` recorded as having had every step of workpad's own and of the built-in plugins,
 * as `workpad init` leaves a new project: without it the project is at step 0 of each, and every
 * command but `migrate` refuses it. A record already there is kept. Returns the `.workpad` folder.
 */
export function upToDate(dir: string): string {
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(wp, { recursive: true })
  if (!fs.existsSync(path.join(wp, 'versions.json'))) writeRecord(wp, newestVersions())
  return wp
}

/** `<dir>/.workpad/pads/`, made, in a project that is up to date (upToDate). Returns the pads folder. */
export function padsFolder(dir: string): string {
  const pads = path.join(upToDate(dir), 'pads')
  fs.mkdirSync(pads, { recursive: true })
  return pads
}
