/**
 * Decides which of a project's own files workpad shows, serves, links to and watches.
 *
 * Which of a project's own files workpad shows: lists in a folder's page and the overview, serves
 * at `-/<path>`, links to, and watches for changes. The config's `files` says it: `false` none,
 * `true` (the default) all, or `{ include, exclude }`: globs relative to the project folder.
 * node_modules and .git are always left out, at any depth: a repository's tools keep them, and an
 * install or a checkout changes thousands of files there that nothing shows. So are credentials
 * (CREDENTIALS: `.env`, private keys and the like), whatever the config includes: the pages are
 * open to whoever reaches the server, and a secret has no business on one. `exclude` leaves out
 * more; with `include`, only what it names is shown. A glob naming a folder takes in what is in it.
 */
import path from 'node:path'

/** The config's `files` as an object: what to show of the project's own files. */
export interface FilesConfig {
  /** globs of what to show, relative to the project folder (`docs/**`, `*.md`); without it, all */
  include?: string[]
  /** globs of what to leave out as well, on top of node_modules, .git and credentials (`dist`, `**\/*.log`) */
  exclude?: string[]
}

/** Left out always: what a repository keeps for its tools. */
export const ALWAYS_EXCLUDED = ['**/node_modules', '**/.git']

/**
 * Left out always, as a file's or folder's name at any depth: what holds credentials. Environment
 * files, package registries' and machines' logins, private keys and certificates.
 */
export const CREDENTIALS = ['.env', '.env.*', '.npmrc', '.pypirc', '.netrc', '*.pem', '*.key', 'id_rsa*', 'id_ed25519*']

export interface FileFilter {
  /** the setting it was made from, to tell whether a new one changes anything */
  key: string
  /** Is this file or folder shown? `rel`: its path in the project folder, with `/` */
  shows(rel: string): boolean
  /** Can this folder hold something shown? A folder an include reaches into is walked, not shown. */
  mayHold(rel: string): boolean
}

/**
 * Does `rel` match `g`? As `path.posix.matchesGlob`, but a `**` takes in folders whose name starts
 * with a dot as well: matchesGlob's doesn't, so `**\/node_modules` left out nothing under `.claude/`,
 * and an install in a worktree kept there reached the watcher as thousands of changes. Segment by
 * segment: `**` stands for any number of folders, every other segment is matched by matchesGlob.
 */
export function glob(rel: string, g: string): boolean {
  const parts = g.split('/')
  const segs = rel.split('/')
  // matchesGlob compiles its pattern on each call, and a project's paths repeat the same few names
  // (docs, README.md) in every folder and worktree: each name and segment is matched once
  const segment = (name: string, part: string) => {
    const key = `${part}\0${name}`
    let hit = SEGMENTS.get(key)
    if (hit === undefined) {
      if (SEGMENTS.size > 100_000) SEGMENTS.clear()
      SEGMENTS.set(key, (hit = path.posix.matchesGlob(name, part)))
    }
    return hit
  }
  const seen = new Set<string>()
  const at = (i: number, j: number): boolean => {
    if (i === parts.length) return j === segs.length
    const key = `${i},${j}`
    if (seen.has(key)) return false
    seen.add(key)
    if (parts[i] === '**') {
      for (let k = j; k <= segs.length; k++) if (at(i + 1, k)) return true
      return false
    }
    return j < segs.length && segment(segs[j]!, parts[i]!) && at(i + 1, j + 1)
  }
  return at(0, 0)
}

// a glob segment against a name: whether it matches, as matchesGlob said the first time
const SEGMENTS = new Map<string, boolean>()

// the always-excluded by folder name: checked first, it settles most of a burst cheaply
const ALWAYS_NAMES = new Set(ALWAYS_EXCLUDED.map(g => g.slice('**/'.length)))

/** Is `name` (one file's or folder's) a credential's (CREDENTIALS)? */
const credential = (name: string) => CREDENTIALS.some(g => glob(name, g))

/** The path and each folder above it: `a/b/c` → `a/b/c`, `a/b`, `a`. */
function* upward(rel: string) {
  for (let p = rel; p && p !== '.'; p = path.posix.dirname(p)) yield p
}

/**
 * Can a match of `g` be inside the folder `rel`? Segment by segment, up to the glob's first `**`
 * (which can stand for any folders): `docs/*.md` reaches into `docs`, `*.md` into no folder at all.
 */
function reachesInto(g: string, rel: string): boolean {
  const parts = g.split('/')
  const dirs = rel.split('/')
  for (let i = 0; i < dirs.length; i++) {
    const part = parts[i]
    if (part === undefined) return false
    if (part === '**') return true
    // the glob's last segment names what is matched itself, not a folder to look in
    if (i === parts.length - 1) return false
    if (!path.posix.matchesGlob(dirs[i]!, part)) return false
  }
  return true
}

/** The filter for a project's `files` setting (anything but an object: everything but the always-excluded). */
/**
 * Inside a `.workpad/` folder, at any depth: anything but its pages. That is workpad's own state:
 * the project's token, the log, plugins' data and files (a chat's pictures, which it serves itself). Never shown or
 * served as a file, whatever the config says; the pages folder stays, for pictures beside a page.
 */
export function ownState(rel: string): boolean {
  const segs = rel.split('/')
  return segs.some((s, i) => s === '.workpad' && i + 1 < segs.length && segs[i + 1] !== 'pages')
}

export function fileFilter(files?: boolean | FilesConfig): FileFilter {
  const config = typeof files === 'object' && files ? files : {}
  const exclude = [...ALWAYS_EXCLUDED, ...(config.exclude ?? [])]
  const include = config.include?.length ? config.include : null
  // what a path itself matches, kept: each file's folders are asked again for every file in them
  const memo = (test: (p: string) => boolean) => {
    const seen = new Map<string, boolean>()
    return (p: string) => {
      let hit = seen.get(p)
      if (hit === undefined) {
        if (seen.size > 50_000) seen.clear()
        seen.set(p, (hit = test(p)))
      }
      return hit
    }
  }
  const excludes = memo(p => exclude.some(g => glob(p, g)))
  const includes = memo(p => !!include?.some(g => glob(p, g)))
  // left out: workpad's own state, or it, or a folder it is in, matches an exclude
  const excluded = (rel: string) =>
    ownState(rel) || rel.split('/').some(s => ALWAYS_NAMES.has(s) || credential(s)) || [...upward(rel)].some(excludes)
  // taken in: it, or a folder it is in, matches an include
  const included = (rel: string) => !include || [...upward(rel)].some(includes)
  return {
    key: JSON.stringify({ include, exclude }),
    shows: rel => !!rel && !excluded(rel) && included(rel),
    mayHold: rel => {
      if (!rel) return true
      if (excluded(rel)) return false
      if (!include || included(rel)) return true
      // a folder on the way to what an include names: `docs` for `docs/adr/**`; any for `**/*.md`
      return include.some(g => reachesInto(g, rel))
    },
  }
}
