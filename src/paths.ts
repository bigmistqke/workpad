// Paths in a project: inside a folder or not, and the ids of the repository's own files. Apart from
// site.ts, which parses frontmatter with the YAML parser, for what needs a path and not a page:
// `workpad new` asks gone.ts whether a page went (DESIGN.md, Load only what's needed).
import path from 'node:path'

/** Is `file` the folder `dir` or inside it? */
export const within = (file: string, dir: string) => file === dir || file.startsWith(dir + path.sep)

/** Resolve a path inside a base folder, refusing anything that escapes it. */
export function inside(base: string, rel: string): string | null {
  const p = path.resolve(base, '.' + path.posix.normalize('/' + rel))
  return within(p, base) ? p : null
}

/** A repository file's id: `-/` and its path in the project (`-` for the project's folder). */
export const isRepoId = (id: string) => id === '-' || id.startsWith('-/')
