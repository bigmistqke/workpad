/**
 * Maps a page's id to its file and address, and parses its frontmatter, for serving and building.
 *
 * Where things are, for the pages: a page's id ↔ its file ↔ its address, its source with its
 * frontmatter (parsed here, once), the folders of pages, and the address of a file a page links
 * to. The server serves a project through one (servedSite); `workpad build` writes one out (see
 * build.ts), with ids, files and addresses of its own.
 */
import fs from 'node:fs'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'
import type { Project } from './config.ts'
import { NO_LABEL } from './pages/board.ts'
import { fileFilter, type FileFilter } from './files.ts'
import type { PageSource, PagesSource, StoredPage, WpEvent } from './define.ts'
import { inside, isRepoId, realPath, within } from './paths.ts'

export { inside, isRepoId, within }

/** A page's frontmatter: YAML between `---` lines, at the very start. */
export const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/


/** A page's frontmatter, parsed as YAML; empty, with the reason, when it isn't fields. */
export function parseFrontmatter(source: string): { data: Record<string, unknown>; error: string | null } {
  const m = FRONTMATTER.exec(source)
  if (!m) return { data: {}, error: null }
  let data: unknown
  try {
    data = parseYaml(m[1]!)
  } catch (err) {
    return { data: {}, error: (err as Error).message }
  }
  if (data == null) return { data: {}, error: null }
  if (typeof data !== 'object' || Array.isArray(data))
    return { data: {}, error: 'it must be fields (`key: value` lines), not a single value or a list' }
  return { data: data as Record<string, unknown>, error: null }
}

/**
 * A page's labels, from its frontmatter's `labels` (`labels: [design, chat]`, or one word as
 * `labels: design`): words the writer chose, which the core gives no meaning; the overview shows
 * them, filters by them and makes a column of each. Each as written, trimmed, once; what isn't a
 * word (a field, an empty one) is left out, and so is NO_LABEL, which Labels ▾ keeps for the pads without one.
 */
export function labelsOf(frontmatter: Record<string, unknown>): string[] {
  const given = frontmatter.labels
  const list = Array.isArray(given) ? given : given == null ? [] : [given]
  const words = list.flatMap(l => (typeof l === 'string' || typeof l === 'number' ? [String(l).trim()] : []))
  return [...new Set(words.filter(w => w && w !== NO_LABEL))]
}

/** A markdown file as a page: its source, the body after its frontmatter, and the frontmatter parsed. */
export function pageSource(id: string, file: string): PageSource {
  return pageOf(id, file, fs.readFileSync(file, 'utf8'), fs.statSync(file).mtimeMs)
}

/** A page from its source, whether or not its file holds it yet (`workpad new --file` checks it first). */
export function pageOf(id: string, file: string, source: string, mtime: number | null): PageSource {
  const { data, error } = parseFrontmatter(source)
  return {
    kind: 'page',
    id,
    file,
    mtime,
    source,
    body: source.replace(FRONTMATTER, ''),
    frontmatter: data,
    frontmatterError: error,
  }
}

/** Text files show as files; anything with a NUL byte near the start is binary. */
function isText(file: string): boolean {
  const fd = fs.openSync(file, 'r')
  const buf = Buffer.alloc(8192)
  const n = fs.readSync(fd, buf, 0, buf.length, 0)
  fs.closeSync(fd)
  return !buf.subarray(0, n).includes(0)
}


/** A project as the server serves it: its pages under its base, its files under `-/` when it serves them. */
export interface ServedSite {
  /**
   * A page id → the stored page, or { raw: file } (serve the bytes), or null (nothing there). A
   * folder of pages without an index lists its pages; a repository folder lists its entries.
   */
  page(id: string): StoredPage | { raw: string } | null
  /** The pages in a folder of the pages folder, newest first (what waits on each is the status's). */
  pagesIn(dir: string): PagesSource['pages']
  /**
   * The project's pages, as its status, its listens and the API's lists take them: the pages
   * folder's, and each markdown file it serves (`-/<path>`) that the log `events` names, newest first.
   */
  pages(events: WpEvent[]): PagesSource['pages']
  /** The address that serves a file or folder on disk, or null when nothing here serves it. */
  urlOf(file: string): string | null
  /** For links: the target if it exists (also with .md added), as its address. */
  urlFor(file: string): string | null
}

/**
 * The project as its server serves it, below `base`. `files()` says whether it serves the project's
 * own files (`-/…`), which the config can change while it runs.
 */
export function servedSite(
  project: Project,
  { base, files, filter = () => fileFilter() }: { base: string; files: () => boolean; filter?: () => FileFilter },
): ServedSite {
  function pagesIn(dir: string): PagesSource['pages'] {
    const out: PagesSource['pages'] = []
    // a pages folder linked in from outside the project holds no page (see `inPages`)
    const walk = (d: string) => {
      if (!fs.existsSync(d) || !inPages(path.relative(project.pagesDir, d))) return
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        if (ent.name.startsWith('.') || ent.name === 'node_modules') continue
        const full = path.join(d, ent.name)
        if (ent.isSymbolicLink() && !inPages(path.relative(project.pagesDir, full))) continue
        if (ent.isDirectory()) walk(full)
        else if (ent.name.endsWith('.md')) {
          const id = path.relative(project.pagesDir, full).split(path.sep).join('/').replace(/\.md$/, '')
          out.push({ id, file: full, mtime: fs.statSync(full).mtimeMs, lastEvent: null, awaiting: 0, first: null })
        }
      }
    }
    walk(dir)
    return out.sort((a, b) => b.mtime - a.mtime)
  }

  /**
   * `rel` in the pages folder, where it really is in it, and the pages folder really in the project:
   * a link out of it (to the token, a key, a folder elsewhere) leads to no page or file.
   */
  const inPages = (rel: string) => inside(project.pagesDir, rel, project.dir)

  /**
   * Is the project's file `file` (inside it: see `inside`) shown, as the config's `files` says
   * (node_modules, .git and workpad's own state never: src/files.ts)? Asked of its path and of
   * where it really is, so a link to the token, or to a file left out, shows nothing either.
   */
  function served(file: string, dir: boolean): boolean {
    const real = realPath(file)
    const root = realPath(project.dir)
    if (!real || !root) return false
    const rels = new Set([path.relative(project.dir, file), path.relative(root, real)].map(r => r.split(path.sep).join('/')))
    return [...rels].every(rel => !rel || (dir ? filter().mayHold(rel) : filter().shows(rel)))
  }

  function page(id: string): StoredPage | { raw: string } | null {
    if (!id) return { kind: 'pages', id: '', file: project.pagesDir, mtime: null, pages: pagesIn(project.pagesDir) }
    if (isRepoId(id)) {
      const target = inside(project.dir, id.slice(2))
      if (!target || !fs.existsSync(target)) return null
      const stat = fs.statSync(target)
      if (!served(target, stat.isDirectory())) return null
      if (stat.isDirectory()) {
        const entries = fs
          .readdirSync(target, { withFileTypes: true })
          .flatMap(e => {
            if (e.name === '.DS_Store') return []
            const child = path.join(target, e.name)
            // a link is listed as what it points to, when that is served
            const dir = e.isSymbolicLink() ? !!fs.statSync(child, { throwIfNoEntry: false })?.isDirectory() : e.isDirectory()
            if (e.isSymbolicLink() && !inside(project.dir, path.relative(project.dir, child))) return []
            return served(child, dir) ? [{ name: e.name, dir }] : []
          })
          .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
        return { kind: 'folder', id, file: target, mtime: stat.mtimeMs, entries }
      }
      if (/\.(md|markdown)$/i.test(target)) return pageSource(id, target)
      if (stat.size > 1e6 || !isText(target)) return { raw: target }
      return { kind: 'file', id, file: target, mtime: stat.mtimeMs, source: fs.readFileSync(target, 'utf8') }
    }
    const target = inPages(id)
    if (!target) return null
    if (path.extname(id) && fs.existsSync(target) && fs.statSync(target).isFile()) return { raw: target }
    const file = target + '.md'
    // a page, or a folder's index, there and really in the pages folder
    const there = (f: string) => fs.existsSync(f) && !!inPages(path.relative(project.pagesDir, f))
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      const index = path.join(target, 'index.md')
      if (there(index)) return pageSource(id, index)
      // a folder next to the page of its name (its screenshots, say) leaves the page its address;
      // the files in it are still served at theirs
      if (there(file)) return pageSource(id, file)
      return { kind: 'pages', id, file: target, mtime: null, pages: pagesIn(target) }
    }
    return there(file) ? pageSource(id, file) : null
  }

  // A served markdown file becomes a page once the log names it: rendered with a form or a chat on
  // it (their birth, chat-new.ts), or answered. One no one opened has nothing to report, and looking
  // for forms in every file of the repository would read all of them.
  function pages(events: WpEvent[]): PagesSource['pages'] {
    const own = pagesIn(project.pagesDir)
    if (!files()) return own
    const named = new Set(events.flatMap(e => (isRepoId(e.page) && /\.(md|markdown)$/i.test(e.page) ? [e.page] : [])))
    const documents = [...named].flatMap(id => {
      const file = inside(project.dir, id.slice(2))
      const stat = file ? fs.statSync(file, { throwIfNoEntry: false }) : undefined
      if (!file || !stat?.isFile() || !served(file, false)) return []
      return [{ id, file, mtime: stat.mtimeMs, lastEvent: null, awaiting: 0, first: null }]
    })
    return documents.length ? [...own, ...documents].sort((a, b) => b.mtime - a.mtime) : own
  }

  function urlOf(abs: string): string | null {
    const rel = (dir: string) => path.relative(dir, abs).split(path.sep).map(encodeURIComponent).join('/')
    if (within(abs, project.pagesDir)) return `${base}/${rel(project.pagesDir).replace(/\.md$/, '')}`
    if (files() && within(abs, project.dir)) {
      if (!filter().shows(path.relative(project.dir, abs).split(path.sep).join('/'))) return null
      return `${base}/-/${rel(project.dir)}`
    }
    return null
  }

  function urlFor(abs: string): string | null {
    for (const candidate of [abs, abs + '.md']) {
      if (fs.existsSync(candidate)) {
        const url = urlOf(candidate)
        if (url) return url + (fs.statSync(candidate).isDirectory() && !url.endsWith('/') ? '/' : '')
      }
    }
    return null
  }

  return { page, pagesIn, pages, urlOf, urlFor }
}
