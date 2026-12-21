/** The `workpad build` command: renders the project's pages to a static site. */
import path from 'node:path'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const exit: (code: number) => never = c.exit
  const { opts, positionals, needProject } = c

  // pages rendered once, as a static site: the config's `build`, with what is given here over it
  const proj = needProject()
  const { createServer } = await import('../server.ts') // as for serve: only when needed
  const server = createServer(proj)
  try {
    const result = await server.build({
      pages: positionals.length ? positionals : undefined,
      out: opts.out,
      skip:
        opts.skip != null
          ? opts.skip
              .split(',')
              .map(s => s.trim())
              .filter(Boolean)
          : undefined,
    })
    for (const w of result.warnings) console.error(`workpad build: ${w}`)
    console.log(
      `built ${result.pages.length} page${result.pages.length === 1 ? '' : 's'} into ${path.relative(process.cwd(), result.out) || '.'}`,
    )
  } finally {
    server.close()
  }
  exit(0)
}
