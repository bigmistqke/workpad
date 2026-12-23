/** The `workpad paths` command: prints the folders the root's server needs. */
import fs from 'node:fs'
import { read } from '../events.ts'
import { PACKAGE_DIR } from '../package.ts'
import { machineDir, readMachineConfig, serverPaths, stateDir } from '../entries.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { opts } = c

  // what the root's server needs of the disk, from the machine config: for whatever boxes it in
  // (a sandbox wrapper: `safehouse --add-dirs="$(workpad paths --write)" …`)
  const config = readMachineConfig()
  if (!config) throw new Error(`no machine config: ${machineDir()}/config.json`)
  const paths = serverPaths(config, { packageDir: PACKAGE_DIR })
  // a sandbox grants only folders that exist: the state folder is workpad's own, so it is made
  // here; a root folder not there yet is left out (a restart grants it once it is)
  try {
    fs.mkdirSync(stateDir(), { recursive: true })
  } catch {
    /* made by whoever may: the wrapper runs outside the agents' sandboxes */
  }
  const write = paths.write.filter(d => fs.existsSync(d))
  const read = paths.read.filter(d => fs.existsSync(d))
  if (opts.write) console.log(write.join(':'))
  else if (opts.read) console.log(read.join(':'))
  else console.log(`write: ${write.join(':')}\nread:  ${read.join(':')}`)
  return
}
