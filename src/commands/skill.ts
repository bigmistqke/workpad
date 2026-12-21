/** The `workpad skill` command: links the agent skill into a folder. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { packagePath } from '../package.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const exit: (code: number) => never = c.exit
  const { first, positionals } = c

  // the agent skill ships in this package; link it into whatever folder an agent reads skills from
  const source = packagePath('skills', 'workpad')
  if (!positionals[0]) {
    console.log(source)
    return
  }
  const target = path.join(path.resolve(positionals[0].replace(/^~(?=$|\/)/, os.homedir())), 'workpad')
  let existing = null
  try {
    existing = fs.lstatSync(target)
  } catch {}
  if (existing) {
    if (existing.isSymbolicLink() && path.resolve(path.dirname(target), fs.readlinkSync(target)) === source) {
      console.log(`already linked: ${target} -> ${source}`)
      return
    }
    console.error(`workpad: ${target} already exists; remove it first to link the skill there`)
    exit(1)
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.symlinkSync(source, target)
  console.log(`linked: ${target} -> ${source}`)
  return
}
