/** The `workpad new` command: makes a page, or a chat on one. */
import fs from 'node:fs'
import path from 'node:path'
import { readEvents } from '../events.ts'
import { running, type RenderedForCheck, printProblems, relFile, subscribe } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const exit: (code: number) => never = c.exit
  const { opts, positionals, needProject, ensureServer, readInput, checker, api, loaded, followPage, whoAmI } = c

  const { keepArchived } = await import('../gone.ts') // loaded here: see the imports
  // a page of its own: the exclusive create fails when the file exists, so two agents asking at once
  // never get the same page; the second gets name-2
  const name = (positionals[0] ?? '')
    .replace(/\\/g, '/')
    .replace(/\.md$/, '')
    .replace(/^\/+|\/+$/g, '')
  if (!name || name.split('/').some(part => !part || part === '.' || part === '..' || part === '-' || part === '_'))
    throw new Error('usage: workpad new <name> [--file <file|->]   (a page name like plan or task/plan)')
  const proj = needProject()
  // with --file, its content: checked as the page would render before anything is written, so a
  // page with problems is never on the board, and its name is not taken (as visudo)
  const content = opts.file !== undefined ? readInput(opts.file, '--file') : null
  const base = content === null ? await running(proj) : await ensureServer()
  const check = content === null ? null : await checker(proj, base!)
  // a name with submits in the log stays taken after its page is deleted, so a new page never
  // receives the answers of an old one
  const answered = new Set(readEvents(proj.eventsFile).map(e => e.page))
  let made: { id: string; file: string } | null = null
  for (let n = 1; !made; n++) {
    const id = n === 1 ? name : `${name}-${n}`
    if (answered.has(id)) continue
    const file = path.join(proj.pagesDir, `${id}.md`)
    if (fs.existsSync(file)) continue
    if (check) {
      const res = await fetch(`${base}/api/wp/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: id, source: content }),
      })
      if (!res.ok) throw new Error(`the server could not render ${id}: ${(await res.text()) || res.statusText}`)
      let found = printProblems(id, await check.problemsOf(id, (await res.json()) as RenderedForCheck))
      for (const c of check.config) console.log(c)
      found += check.config.size
      if (found) {
        console.error(`workpad: ${id} has problems; nothing was written`)
        exit(1)
      }
    }
    // a page that went by hand and was archived under this name stays archived: the new page
    // gets none of its answers (src/gone.ts). Before the file is there, so a server seeing it
    // appear finds nothing to bring back
    keepArchived(proj.wp, id)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    try {
      fs.writeFileSync(file, content ?? '', { flag: 'wx' })
      made = { id, file }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  // who made the page is subscribed to it: what is left on it is theirs to see to
  const me = await whoAmI(proj)
  subscribe(proj, made.id, me, { own: true })
  // the reader's open tabs say a page was made (with no server running, none is open)
  if (base)
    await fetch(`${base}/api/wp/created`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page: made.id }),
    }).catch(() => {})
  // as show: its URL with --file (its path without, to write it), and the agent follows it, told
  // what brings the reader's answers, so a page with no forms yet is followed too
  console.log(content === null ? made.file : `${base}/${made.id}`)
  if (me) await followPage(proj, base, made.id)
  else
    console.error(
      `nobody follows ${made.id}: nothing says who you are (--agent, WORKPAD_AGENT, an agent plugin's session), so the reader's answers wait unreceived; \`workpad listen --wait --page ${relFile(made.file)}\` brings them`,
    )
  return
}
