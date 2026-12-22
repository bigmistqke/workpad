/** The helpers of the commands that need nothing of the command line: lookups and prints on what they are given. */
import fs from 'node:fs'
import path from 'node:path'
import { pageId, type Project } from '../config.ts'
import { appendEvent, readEvents, SUBSCRIBE, subscriptions, currentId } from '../events.ts'
import { unifiedDiff } from '../diff.ts'
import { closest, hashOf, nearest } from '../anchors.ts'
import type { Change } from '../set.ts'
import { isShared, projectServer, recordedOrigin, slowLookup, stuck, stuckAt } from '../running.ts'
import { isSshRemote, machineServerFile, readMachineConfig, remotesOf } from '../entries.ts'
import { remotePage } from '../remote-relay.ts'
import { listen } from '../listen.ts'
import { keepLocalImages } from '../../plugins/chat/uploads.ts'

/**
 * The page a page or file named on the command line is now: as pageId, and for an id a page was
 * moved away from (`workpad mv`) with no page there now, where the page went (src/moves.ts).
 */
export function pageNow(proj: Project, target: string): string {
  const id = pageId(proj, target)
  // a page's path from the pages folder (`design/docking.md`) reads as a file of the repository from
  // the project's folder: the page it is when the repository has no such file and the pages do
  if (id.startsWith('-/') && !path.isAbsolute(target) && !fs.existsSync(path.join(proj.dir, id.slice(2)))) {
    const page = id.slice(2).replace(/\.md$/, '')
    if (fs.existsSync(path.join(proj.pagesDir, `${page}.md`))) return page
  }
  if (!id || id === '-' || id.startsWith('-/')) return id
  return currentId(readEvents(proj.eventsFile), id, x => fs.existsSync(path.join(proj.pagesDir, `${x}.md`)))
}

/** Every page of the project, by id. */
export function pageIds(proj: Project): string[] {
  const all = (dir: string, rel = ''): string[] =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap(e =>
            e.isDirectory()
              ? all(path.join(dir, e.name), `${rel}${e.name}/`)
              : e.name.endsWith('.md')
                ? [`${rel}${e.name.slice(0, -3)}`]
                : [],
          )
      : []
  return all(proj.pagesDir).sort()
}

/**
 * The page a page or file named on the command line is (pageNow), and its file; refused when there
 * is no such file, naming the pages nearest by name: what writes to a page, or reads its markdown,
 * never goes to a page nobody shows.
 */
export function existingPage(proj: Project, target: string): { id: string; file: string } {
  const id = pageNow(proj, target)
  if (!id) throw new Error(`no page ${target}`)
  const file =
    id === '-' || id.startsWith('-/') ? path.join(proj.dir, id.slice(2)) : path.join(proj.pagesDir, `${id}.md`)
  if (fs.existsSync(file) && fs.statSync(file).isFile()) return { id, file }
  const near = closest(id, pageIds(proj)).filter(p => p !== id)
  throw new Error(
    `no page ${target} (${relFile(file)})${near.length ? `; nearest: ${near.join(', ')}` : ''}. Pages are named from ${relFile(proj.pagesDir)}, without .md; \`workpad new\` makes one`,
  )
}

/** The running server of this project: the URL it is served at, or null (see projectServer). */
export const running = (proj: Project): Promise<string | null> => projectServer(proj)

/**
 * The pictures a message's text names on disk (`![](shot.png)`, from the working folder, or an
 * absolute path) kept for the chat (plugins/chat/uploads.ts), so they show on the page: at an
 * address under the base the server serves the project at.
 */
export async function keepImages(proj: Project, data: Record<string, unknown>) {
  if (typeof data.text !== 'string' || !data.text.includes('![')) return
  const at = await running(proj).catch(() => null)
  const base = at ? new URL(at).pathname.replace(/\/$/, '') : ''
  data.text = keepLocalImages(data.text, { cwd: process.cwd(), wp: proj.wp, base })
}

/** The file a page or repository file of the project is: `README.md`, `plan`, `.workpad/pages/plan.md`. */
export function fileOf(proj: Project, target: string): string {
  const id = pageId(proj, target)
  if (!id) throw new Error(`no page ${target}`)
  return id === '-' || id.startsWith('-/') ? path.join(proj.dir, id.slice(2)) : path.join(proj.pagesDir, `${id}.md`)
}

/** What `--dry-run` shows: a unified diff for each changed block, headed by its anchor. */
export function printDiffs(changes: Change[]) {
  for (const c of changes) {
    const diff = unifiedDiff(hashOf(c.block.id), c.before, c.after)
    if (diff) console.log(diff)
  }
}

/**
 * An event's data as the command line gives it: JSON from --data or --file (a file, or - for standard
 * input), with --text-file's contents (a file, or -) as its `text`. Nothing given: undefined.
 */
/** The names of the machine config's ssh remotes: a page named `<remote>:<path>` is one of theirs. */
export const sshRemoteNames = (): string[] => {
  const config = readMachineConfig()
  return config ? remotesOf(config).flatMap(([name, r]) => (isSshRemote(r) ? [name] : [])) : []
}

/** Is `page` a page of an ssh remote (`mini:rg/develop/workpad-dev`, src/remote-relay.ts)? */
export const isRemotePage = (page: string | undefined): page is string => !!page && !!remotePage(page, sshRemoteNames())

/**
 * A page as its server renders it, for a check: GET /api/wp/render, or POST with a source not
 * written yet.
 */
export type RenderedForCheck = { html?: string; notices?: string[]; data?: unknown }

/** A page's problems as `workpad check` prints them, under its id: how many. */
export function printProblems(id: string, problems: string[]): number {
  if (problems.length) console.log(`${id}\n${problems.map(p => `  ${p.replace(/\n/g, '\n    ')}`).join('\n')}`)
  return problems.length
}

/**
 * Does the log name a file of the repository, which is a page when it is a served markdown file
 * (site.ts, pages)? By its text, unparsed: the hooks ask it in projects with no pages.
 */
export function namesServedFiles(eventsFile: string): boolean {
  try {
    return fs.readFileSync(eventsFile, 'utf8').includes('"page":"-/')
  } catch {
    return false
  }
}

/** Is there a page (a markdown file) in this folder or below it? */
export function hasPages(dir: string): boolean {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return false
  }
  return entries.some(e =>
    e.isDirectory() ? !e.name.startsWith('.') && hasPages(path.join(dir, e.name)) : e.name.endsWith('.md'),
  )
}

/** How long a command waits for a server too busy to answer (a status over many pages can take seconds). */
export const BUSY_WAIT = 30_000

/**
 * The running server of `proj`, or null when none runs. One that accepts connections and gives its
 * health check no answer in time is busy, its event loop blocked by a slow request: it is waited
 * for, up to BUSY_WAIT, then said to be stuck. Taken for none, a question would be answered without
 * it, by a server in this process that knows nobody who listens.
 */
export async function runningOrBusy(proj: Project): Promise<string | null> {
  const base = await running(proj)
  if (base) return base
  const shared = isShared(proj)
  const at = recordedOrigin(shared ? machineServerFile() : proj.serverFile)
  if (!at) return null
  // its name still being looked up: not answered in this process either, as for a busy one
  const slow = slowLookup(at, shared ? 'the shared server' : 'the server')
  if (slow) throw new Error(slow)
  const deadline = Date.now() + BUSY_WAIT
  while (await stuckAt(at))
    if (Date.now() > deadline) throw new Error(stuck(at, shared ? 'its login service log' : proj.logFile))
  // it answers now (or nothing is there): whether it is this project's
  return running(proj)
}

export const relFile = (file: string) => path.relative(process.cwd(), file) || file

/**
 * What the config is made of, as modification times: the config file and the local plugins in
 * `.workpad/plugins/`. A different stamp means a command that runs for long (the channel) has an
 * old config.
 */
export function configStamp(proj: Project): string {
  const dir = path.join(proj.wp, 'plugins')
  let local: string[] = []
  try {
    local = (fs.readdirSync(dir, { recursive: true }) as string[])
      .filter(f => /\.(ts|js|mjs|mts)$/.test(f))
      .map(f => path.join(dir, f))
  } catch {
    /* no local plugins */
  }
  return [proj.configFile, ...local]
    .filter((f): f is string => !!f)
    .map(f => {
      try {
        return `${f}@${fs.statSync(f).mtimeMs}`
      } catch {
        return ''
      }
    })
    .join('|')
}

/**
 * Who runs this command: `--agent`, else `WORKPAD_AGENT`, else the agent session a plugin names; null
 * when none says (a bare process). Any harness, a shell or a script can name itself with the first
 * two: a plugin only fills it in for the agent programs it knows.
 */
/**
 * Subscribe `agent` to `page`, unless it is already (or nobody says who it is). `{ own: true }`: a
 * page it made, showed or checked, which a role hears only with `own` (roles.ts); a subscription by
 * name (a listen) covers that one, not the other way round.
 */
export function subscribe(proj: Project, page: string, agent: string | null, data?: Record<string, unknown>) {
  if (!agent) return
  const already = subscriptions(readEvents(proj.eventsFile)).some(
    e => e.page === page && e.by === agent && (!!data?.own || !e.data?.own),
  )
  if (!already) appendEvent(proj.eventsFile, { page, type: SUBSCRIBE, ...(data ? { data } : {}) }, 'cli', agent)
}

/** Where an answer on an unfollowed page is, under the shared server: its project's folder, and its page's address. */
export interface From {
  project: string
  url: string
}
