/** The `workpad check` command: finds the problems of pages. */
import fs from 'node:fs'
import path from 'node:path'
import { projectToken } from '../auth.ts'
import type { Plugin } from '../define.ts'
import { projectRefusal } from '../migrate.ts'
import { type RenderedForCheck, printProblems } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const exit: (code: number) => never = c.exit
  const { positionals, needProject, pageIn, serverOf, checker, api, followPage } = c

  // what is wrong on pages, as their server renders them: the notices above a page (Rendered.problems,
  // a config or its frontmatter), the errors blocks show in place (a diagram that doesn't parse),
  // broken links, and what the plugins find from the log (Plugin.check)
  const proj = needProject()
  // the plugins' steps as well as workpad's own: a check loads the plugins, so it compares every owner
  const refusal = await projectRefusal(proj)
  if (refusal) {
    console.error(`workpad: ${refusal}`)
    exit(1)
  }
  const base = await serverOf(proj)
  const all = (dir: string, rel = ''): string[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap(e =>
        e.isDirectory()
          ? all(path.join(dir, e.name), `${rel}${e.name}/`)
          : e.name.endsWith('.md')
            ? [`${rel}${e.name.slice(0, -3)}`]
            : [],
      )
  const ids = positionals.length ? positionals.map(p => pageIn(p).id) : all(proj.pagesDir).sort()
  const { problemsOf, config } = await checker(proj, base)
  let found = 0
  for (const id of ids) {
    // with the token: a file of the repository (`-/…`) is rendered only for it
    const res = await fetch(`${base}/api/wp/render?page=${encodeURIComponent(id)}`, {
      headers: { 'x-workpad-token': projectToken(proj.wp) },
    })
    if (!res.ok) {
      console.log(`${id}\n  no such pad`)
      found++
      continue
    }
    found += printProblems(id, await problemsOf(id, (await res.json()) as RenderedForCheck))
  }
  // the config's errors are every page's: said once, at the end
  for (const n of config) console.log(n)
  found += config.size
  // an agent checks the page it wrote: it follows it. Only the pages named: a check of every
  // page makes none of them the agent's
  for (const p of positionals) {
    const { proj: of, id } = pageIn(p)
    await followPage(of, of.dir === proj.dir ? base : await serverOf(of), id)
  }
  if (!found) console.log(`nothing wrong on ${ids.length === 1 ? ids[0] : `${ids.length} pads`}`)
  else exit(1)
  return
}
