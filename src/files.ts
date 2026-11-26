// Which of a project's own files whiteboard shows: lists in a folder's page and the overview, serves
// at `-/<path>`, links to, and watches for changes. The config's `files` says it: `false` none,
// `true` (the default) all, or `{ include, exclude }`: globs relative to the project folder.
// node_modules and .git are always left out, at any depth: a repository's tools keep them, and an
// install or a checkout changes thousands of files there that nothing shows. `exclude` leaves out
// more; with `include`, only what it names is shown. A glob naming a folder takes in what is in it.
import path from 'node:path'

/** The config's `files` as an object: what to show of the project's own files. */
export interface FilesConfig {
  /** globs of what to show, relative to the project folder (`docs/**`, `*.md`); without it, all */
  include?: string[]
  /** globs of what to leave out as well, on top of node_modules and .git (`dist`, `**\/*.log`) */
  exclude?: string[]
}

/** Left out always: what a repository keeps for its tools. */
export const ALWAYS_EXCLUDED = ['**/node_modules', '**/.git']

export interface FileFilter {
  /** the setting it was made from, to tell whether a new one changes anything */
  key: string
  /** Is this file or folder shown? `rel`: its path in the project folder, with `/` */
  shows(rel: string): boolean
  /** Can this folder hold something shown? A folder an include reaches into is walked, not shown. */
  mayHold(rel: string): boolean
}

const glob = (rel: string, g: string) => path.posix.matchesGlob(rel, g)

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
export function fileFilter(files?: boolean | FilesConfig): FileFilter {
  const config = typeof files === 'object' && files ? files : {}
  const exclude = [...ALWAYS_EXCLUDED, ...(config.exclude ?? [])]
  const include = config.include?.length ? config.include : null
  // left out: it, or a folder it is in, matches an exclude
  const excluded = (rel: string) => [...upward(rel)].some(p => exclude.some(g => glob(p, g)))
  // taken in: it, or a folder it is in, matches an include
  const included = (rel: string) => !include || [...upward(rel)].some(p => include.some(g => glob(p, g)))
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
