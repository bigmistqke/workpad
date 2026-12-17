// Paths in a project: inside a folder or not, and the ids of the repository's own files. Apart from
// site.ts, which parses frontmatter with the YAML parser, for what needs a path and not a page:
// `workpad new` asks gone.ts whether a page went (DESIGN.md, Load only what's needed).
import fs from 'node:fs'
import path from 'node:path'

/** Is `file` the folder `dir` or inside it? */
export const within = (file: string, dir: string) => file === dir || file.startsWith(dir + path.sep)

/**
 * Where `p` really is, its symlinks followed: for a path not there (yet), its nearest parent that
 * is, with the rest added. Null for a link that points nowhere: where a write to it lands is not
 * known until it does.
 */
export function realPath(p: string): string | null {
  const rest: string[] = []
  for (let at = path.resolve(p); ; at = path.dirname(at)) {
    try {
      return path.join(fs.realpathSync(at), ...rest)
    } catch {
      if (fs.lstatSync(at, { throwIfNoEntry: false })) return null
    }
    if (path.dirname(at) === at) return null
    rest.unshift(path.basename(at))
  }
}

/**
 * Resolve a path inside a base folder, refusing anything that escapes it by its text (`..`). Where
 * it really is, its links followed, is `inside.really`'s.
 */
export function inside(base: string, rel: string): string | null {
  const p = path.resolve(base, '.' + path.posix.normalize('/' + rel))
  return within(p, base) ? p : null
}

/**
 * `inside`, and inside where the folder really is once links are followed, so a symlink inside that
 * points outside (to the user's files, a parent folder) leads nowhere. Returns the path as asked
 * for, not the link's target. For what is served from a folder, not for what names a place (a
 * watch, a record) that a link may stand for on purpose.
 */
inside.really = (base: string, rel: string): string | null => {
  const p = inside(base, rel)
  return p && reallyWithin(p, base) ? p : null
}

/** Is `file`, its links followed, the folder `dir` or inside it, its links followed? */
export function reallyWithin(file: string, dir: string): boolean {
  const real = realPath(file)
  const root = realPath(dir)
  return !!real && !!root && within(real, root)
}

/**
 * Does page id `id` climb out of its folder? A `..` among its parts (by `/`, or `\\` as Windows
 * reads it). Such an id names no page, and a file made from it (an archive, a page) would land
 * wherever the `..` lead: refused wherever a page is named (pageId, appendEvent).
 */
export const climbs = (id: string) => id.split(/[\\/]/).includes('..')

/** `id`, or an error saying why not when it climbs (`climbs`); `status` 400, for a route. */
export function checkedPageId(id: string): string {
  if (climbs(id))
    throw Object.assign(new Error(`${JSON.stringify(id)} is no page id: a \`..\` in it would leave the pages folder`), {
      status: 400,
    })
  return id
}

/** A repository file's id: `-/` and its path in the project (`-` for the project's folder). */
export const isRepoId = (id: string) => id === '-' || id.startsWith('-/')
