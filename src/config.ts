/**
 * The project, its files, and page ids.
 *
 * The project, its files, and page ids.
 *
 * A project is a folder (usually a repository root) with a `.workpad/` folder in it.
 * Everything workpad keeps lives in that folder:
 *   config.ts      what the project changes from the defaults (optional)
 *   pads/          the pads, served at /<pad>
 *   versions.json  which migration steps the project has had (src/steps.ts)
 *   events.ndjson  the events: form submits, chat messages, comments, and what agents received and handled
 *   token          the secret for what runs code (the terminal), made on first use
 *   server.json    the port of this project's server, and its process while it runs
 *   server.log     that server's output
 * Each project runs its own server; nothing is shared between projects.
 */
import path from 'node:path'
import fs from 'node:fs'
import { checkedPageId } from './paths.ts'

/** A project: its folders and files. */
export interface Project {
  /** the project folder */
  dir: string
  /** its .workpad folder */
  wp: string
  readonly configFile: string | null
  pagesDir: string
  eventsFile: string
  serverFile: string
  logFile: string
  readonly name: string
}

export const CONFIG_NAMES = ['config.ts', 'config.mts', 'config.js', 'config.mjs']
/** the port a project's server tries first; it takes the next free one when that is taken ($WORKPAD_PORT=0: any free one) */
export const DEFAULT_PORT = Number(process.env.WORKPAD_PORT || 4777)

/** The config file in a `.workpad` folder, or null. */
export function configFileIn(workpadDir: string): string | null {
  for (const name of CONFIG_NAMES) {
    const f = path.join(workpadDir, name)
    if (fs.existsSync(f)) return f
  }
  return null
}

const isDir = (p: string) => {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** The nearest folder upward from `from` (itself included) that has `name` in it, or null. */
function nearest(from: string, name: string, is: (p: string) => boolean): string | null {
  let dir = path.resolve(from)
  for (;;) {
    if (is(path.join(dir, name))) return dir
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

/**
 * The linked git worktree a path is in (`git worktree add`): its folder, and its main checkout's.
 * Null in a main checkout, a bare repository's worktree, or outside git. Read from the files git
 * keeps, without running it: the worktree's `.git` file names its folder in the main `.git`, and
 * that folder's `commondir` the main `.git` itself.
 */
export function linkedWorktree(from: string = process.cwd()): { root: string; main: string } | null {
  const root = nearest(from, '.git', p => fs.existsSync(p))
  if (!root) return null
  try {
    const dotGit = path.join(root, '.git')
    if (fs.statSync(dotGit).isDirectory()) return null
    const gitdir = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim()
    if (!gitdir) return null
    const at = path.resolve(root, gitdir)
    const common = path.resolve(at, fs.readFileSync(path.join(at, 'commondir'), 'utf8').trim())
    if (path.basename(common) !== '.git') return null
    // as the folder is when a command runs in it: the same project, whatever links lead there
    return { root, main: fs.realpathSync(path.dirname(common)) }
  } catch {
    return null
  }
}

/**
 * The project folder a path is in: the nearest folder upward with a `.workpad/` folder. In a linked
 * git worktree, the board is the main checkout's: a `.workpad/` there without a `pads/` folder of
 * its own is only the config git checked out, so the same folder in the main checkout is the
 * project, when that has a `.workpad/`. A worktree whose `.workpad/` has `pads/` (`workpad init`
 * there makes it) is a board of its own.
 */
export function findProjectDir(from: string = process.cwd()): string | null {
  const own = nearest(from, '.workpad', isDir)
  if (own && isDir(path.join(own, '.workpad', 'pads'))) return own
  const worktree = linkedWorktree(from)
  if (worktree && (!own || own === worktree.root || own.startsWith(worktree.root + path.sep))) {
    const main = path.join(worktree.main, path.relative(worktree.root, own ?? worktree.root))
    if (isDir(path.join(main, '.workpad'))) return main
  }
  return own
}

/**
 * The folder a command works from, as `git -C` has it: `-C <folder>` when given, else
 * `WORKPAD_PROJECT`, else the current folder. A relative one is read from the current folder. With
 * the project found from it (findProjectDir: the nearest `.workpad/` upward, the git worktree rule),
 * or null when there is none. A folder that isn't there is an error that names it. Links resolved.
 */
export function resolveProject(options: { flag?: string; env?: NodeJS.ProcessEnv; cwd?: string } = {}): {
  folder: string
  via: '-C' | 'WORKPAD_PROJECT' | null
  dir: string | null
} {
  const { flag, env = process.env, cwd = process.cwd() } = options
  const via = flag !== undefined ? '-C' : env.WORKPAD_PROJECT ? 'WORKPAD_PROJECT' : null
  const given = via === '-C' ? flag! : via === 'WORKPAD_PROJECT' ? env.WORKPAD_PROJECT! : cwd
  if (via && !given) throw new Error('-C needs a folder')
  const resolved = path.resolve(cwd, given)
  if (!isDir(resolved))
    throw new Error(
      `${via === '-C' ? `-C ${given}` : `WORKPAD_PROJECT=${given}`}: ${fs.existsSync(resolved) ? 'not a folder' : 'no such folder'} (${resolved})`,
    )
  // as the folder is when a command runs in it (its current folder), whatever links lead there: a
  // server says which project it serves by that name
  const folder = fs.realpathSync(resolved)
  return { folder, via, dir: findProjectDir(folder) }
}

/** What to say when no project was found from `folder` (resolveProject), and how it was given. */
export function noProject(folder: string, via: '-C' | 'WORKPAD_PROJECT' | null): string {
  const where = via ? `${folder} (from ${via})` : folder
  return `not inside a project (no .workpad/ folder in ${where} or above it)`
}

/** Everything about the project in `dir`, or null when `dir` is not one. */
export function project(dir: string | null | undefined): Project | null {
  if (!dir) return null
  const wp = path.join(dir, '.workpad')
  if (!isDir(wp)) return null
  return {
    dir,
    wp,
    /** the config file, or null: looked up each time, since one can be added or removed while a server runs */
    get configFile() {
      return configFileIn(wp)
    },
    pagesDir: path.join(wp, 'pads'),
    eventsFile: path.join(wp, 'events.ndjson'),
    serverFile: path.join(wp, 'server.json'),
    logFile: path.join(wp, 'server.log'),
    /** shown in titles and the overview: `name` in the config if it is a plain literal, else the folder name */
    get name() {
      const file = configFileIn(wp)
      return (
        (file && (/\bname\s*:\s*['"]([^'"]+)['"]/.exec(fs.readFileSync(file, 'utf8')) ?? [])[1]) || path.basename(dir)
      )
    },
  }
}

// ---- page ids ----------------------------------------------------------------------------------

const strip = (p: string) =>
  p
    .replace(/\\/g, '/')
    .replace(/\.md$/, '')
    .replace(/^\/+|\/+$/g, '')

/**
 * A file path or page name → the page id used in URLs and events.
 * - a file inside the pages folder → "<path>" without .md
 * - any other file inside the project folder → "-/<path>" (shown from the repository)
 * - anything else → the name as given, without .md
 * A name that climbs out of the pages folder (`../x`) is refused (paths.ts, `climbs`).
 */
export function pageId(proj: Project | null, input: unknown, cwd: string = process.cwd()): string {
  return checkedPageId(idOf(proj, input, cwd))
}

function idOf(proj: Project | null, input: unknown, cwd: string): string {
  if (!input) return ''
  const s = String(input)
  const looksLikeFile = path.isAbsolute(s) || s.startsWith('.') || /\.\w+$/.test(s)
  if (!looksLikeFile || !proj) return strip(s)
  const abs = path.resolve(cwd, s)
  if (abs.startsWith(proj.pagesDir + path.sep)) return strip(path.relative(proj.pagesDir, abs))
  if (abs === proj.dir || abs.startsWith(proj.dir + path.sep))
    return `-/${path.relative(proj.dir, abs).replace(/\\/g, '/')}`.replace(/\/$/, '')
  return strip(s)
}
