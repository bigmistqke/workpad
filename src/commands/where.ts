/** The `workpad where` command: prints the folder where the current project's pads go. */
import fs from 'node:fs'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { needProject } = c

  const dir = needProject().pagesDir
  fs.mkdirSync(dir, { recursive: true })
  console.log(dir)
  return
}
