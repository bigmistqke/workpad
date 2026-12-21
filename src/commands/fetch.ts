/** The `workpad fetch` command: requests a route of the project's server. */
import { bodyOf, fetchTarget, parseFetchArgs, printResponse } from '../fetch.ts'
import { projectToken } from '../auth.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { io, rest, needProject, ensureServer, stdin } = c

  const args = parseFetchArgs(rest)
  const proj = needProject()
  const target = fetchTarget(args.url, await ensureServer())
  const headers = new Headers(args.headers)
  headers.set('x-workpad-token', projectToken(proj.wp))
  const res = await fetch(target, { method: args.method, headers, body: bodyOf(args.data, stdin) })
  return await printResponse(res, io.stdout, io.stderr)
}
