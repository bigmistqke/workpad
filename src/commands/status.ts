/** The `workpad status` command: prints what is open on the pages. */

import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { status } = c

  await status()
}
