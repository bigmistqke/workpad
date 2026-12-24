/**
 * Renders a page on the server, inside the page's frame.
 *
 * A page on the server: a stored page → the HTML the reader sees. Markdown goes through remark with
 * directives and fences handed to the plugins' blocks (markdown.ts); repository files show as highlighted
 * code, folders as listings with their README on top; around all of it goes the page's frame.
 * What the page draws itself is built with `html` (../html.ts), which escapes every value.
 */
import { fileFilter, type FileFilter } from '../files.ts'
import { FRONTMATTER, within } from '../site.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { headingBadgeNodes, headingTitle, renderMarkdown, type BlockContextAdds, type Island, type MdNode } from './markdown.ts'
import { versionsOf } from '../set.ts'
import { destinationUrl } from '../destination.ts'
import { html, raw, type Html } from '../html.ts'
import { chip, countText, parts } from '../parts.ts'
import { SHARED_FROM, together } from '../../plugins/task/state.ts'
import { CHAT_ICON, INBOX_ICON, LATE_ICON, QUESTION_ICON, SEARCH_ICON, awaitingLabel } from '../icons.ts'
import type { BlockGroup, FirstAnchors, IndexPad, Plugin, RemoteState, RenderContext, Rendered, StoredPad, TextLink } from '../define.ts'
import type { ResolvedBlock, ResolvedBlocks } from './blocks.ts'
import { isWorkpadFile } from './theme.ts'
import { serveSandboxed } from './sandbox.ts'
import {
  ACTIVE_FOR,
  byLabel,
  byProject,
  byState,
  entriesOf,
  serversOf,
  labelHue,
  NO_LABEL,
  NO_LABEL_SAID,
  spreadHues,
  total,
  withoutPages,
  type BoardServer,
  type Card,
  type LabelColumn,
  type ProjectColumn,
  type Waiting,
} from './board.ts'
import { conversations } from './conversations.ts'

type PagesPage = Extract<StoredPad, { kind: 'pads' }>
type FolderPage = Extract<StoredPad, { kind: 'folder' }>
interface Content {
  html: string | Html
  title?: string | null
  islands: Record<string, Island>
  styles: string[]
  problems?: string[]
  /** What the page adds to its top bar, after the crumbs: the overview's ssh boards and how each stands. */
  nav?: Html
}

const BASE_CSS = new URL('../client/page/base.css', import.meta.url)

// before the stylesheets, so the page never flashes the wrong theme, nor the root's server's
// overview the wrong columns (client/page/board.ts). A plain string, not part of an
// `html` template: the bundler writes `</script` in strings as `<\/script`, which in a tagged
// template would change the raw text the tag gets, so it rewrites the template into a helper call
const THEME_SCRIPT = raw(
  `<script>try{const t=localStorage.getItem('wp-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;const b=new URLSearchParams(location.search).get('columns');if(b==='project'||b==='label')document.documentElement.dataset.wpBoard=b}catch{}</script>`,
)

/**
 * After the page's content, one folded place for what is no longer on the page (`data-wp-frame="gone"`):
 * plugins put their own sections in it, each with a heading (the chat plugin its chats whose block is
 * gone, the comments plugin its threads whose passage is). The core knows none of them: it shows the
 * place while a section in it shows, and its summary names their headings (src/client/page/gone.ts).
 */
const GONE = html`<details class="wp-frame-gone" data-wp-frame="gone" hidden>
  <summary>No longer on this pad<span class="wp-frame-gone-counts"></span></summary>
</details>`

const CODE_LANG: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  jsx: 'jsx',
  json: 'json',
  css: 'css',
  html: 'html',
  sh: 'bash',
  zsh: 'bash',
  py: 'python',
  rs: 'rust',
  go: 'go',
  toml: 'toml',
  yml: 'yaml',
  yaml: 'yaml',
}

/** Frontmatter is the core's; the page starts after it (a page's own is cut off by the site: PadSource.body). */
const body = (source: string) => source.replace(FRONTMATTER, '')

/** A page's title as text: its first heading's (headingTitle: no badges, directives their labels), else its name. */
export function titleOf(file: string, fallback: string) {
  const heading = headingIn(file)
  return (heading && headingTitle(heading).text) || fallback
}

/** A page's first heading as written (what follows its `#`); null without one, or without the file. */
export function headingIn(file: string): string | null {
  try {
    return headingOf(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** The first heading of a page's markdown as written, past its frontmatter; null when it has none. */
function headingOf(source: string): string | null {
  const h1 = /^#\s+(.+)$/m.exec(body(source))
  return h1 ? h1[1] : null
}

/** The first heading of a page's markdown as text (as titleOf says it); null when it has none. */
function headingText(source: string): string | null {
  const heading = headingOf(source)
  return (heading && headingTitle(heading).text) || null
}

function crumbs(id: string, name: string, base: string, entry?: RenderContext['server']) {
  const parts = id ? id.split('/') : []
  // under a server of the root, the overview of every project comes first, by its own name
  const above = entry ? html`<a href="/">workpad</a> / ` : ''
  return html`${above}<a href="${base}/">${name}</a
    >${parts.map((p, i) => html` / <a href="${base}/${parts.slice(0, i + 1).join('/')}">${p}</a>`)}`
}

const time = (ts: number) => html`<time data-ts="${ts}"></time>`
/** A time said short ("4h", "12/1"), as the overview's rows say how old a page is (main.ts tickTimes). */

/** A link to a page at an anchor, with the view its place needs (src/destination.ts); the page's own without one. */
const toAnchor = (url: string, anchor: string | null | undefined, view?: Record<string, string>) =>
  anchor ? destinationUrl(url, { view: view ?? {}, anchor }) : url

function pageList(pages: PagesPage['pads'], base: string) {
  return html`<ul class="wp-index">
    ${pages.map(
      p =>
        html`<li>
          <a href="${base}/${p.id}">${titleOf(p.file, path.basename(p.id))}</a>${
            p.awaiting > 0 &&
            html` <a
              class="wp-awaiting"
              href="${toAnchor(`${base}/${p.id}`, p.first, p.firstView)}"
              title="${awaitingLabel(p.awaiting)}"
              aria-label="${awaitingLabel(p.awaiting)}"
              >${raw(INBOX_ICON)}${p.awaiting}</a
            >`
          }
          <div class="wp-meta">
            <code>${p.id}</code>${parts([
              { label: 'edited', value: time(p.mtime) },
              !!p.lastEvent && { label: 'last submit', value: time(Date.parse(p.lastEvent)) },
            ])}
          </div>
        </li>`,
    )}
  </ul>`
}

/** The folder's README, when it has one. */
function readmeOf(page: FolderPage) {
  const name = ['README.md', 'readme.md', 'Readme.md'].find(n => page.entries.some(e => !e.dir && e.name === n))
  if (!name) return null
  const file = path.join(page.file, name)
  return { file, source: fs.readFileSync(file, 'utf8') }
}

/** A stylesheet reference (URL, file: URL string, or absolute path) → absolute path. */
function stylePath(ref: URL | string | undefined) {
  if (ref == null) return null
  const file = ref instanceof URL || String(ref).startsWith('file:') ? fileURLToPath(ref) : String(ref)
  if (!path.isAbsolute(file)) throw new Error(`style: use a URL, e.g. new URL('./style.css', import.meta.url)`)
  if (!fs.existsSync(file)) throw new Error(`style: file not found: ${file}`)
  return file
}

const SKIP = new Set(['node_modules', '.git', '.workpad', 'dist', 'build'])
const MARKDOWN = /\.(md|markdown)$/i

/**
 * Every markdown file in the project, which renders as a page: the top folder's first,
 * then by path. In a git repository, the files git knows (tracked, or new, not ignored and not in a
 * hidden folder), so built copies, dependencies and agents' worktrees stay out; elsewhere a walk that skips the usual build and
 * dependency folders. The project's own pages (.workpad/) are listed apart.
 */
function documentsIn(dir: string, { shows, mayHold }: Pick<FileFilter, 'shows'> & Partial<Pick<FileFilter, 'mayHold'>> = fileFilter()) {
  let files: string[]
  try {
    const git = (which: string) =>
      execFileSync('git', ['ls-files', which, '--exclude-standard', '--', ':(icase)*.md', ':(icase)*.markdown'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .split('\n')
        .filter(Boolean)
    // tracked files wherever they are; new ones not in a hidden folder, as the walk below skips
    // those: an agent's worktree under .claude/ is a copy of the project, not more of its documents
    const hidden = (f: string) => f.split('/').slice(0, -1).some(s => s.startsWith('.'))
    files = [...git('--cached'), ...git('--others').filter(f => !hidden(f))].filter(
      f => !f.startsWith('.workpad/') && fs.existsSync(path.join(dir, f)),
    )
  } catch {
    files = []
    const walk = (rel: string) => {
      let entries: fs.Dirent[] = []
      try {
        entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const child = path.posix.join(rel, e.name)
        if (e.isDirectory()) {
          // only into a folder that can hold something shown: with an include naming docs, a few
          // folders, not each of a checkout's thousands (a container without git walks)
          if (!SKIP.has(e.name) && !e.name.startsWith('.') && (!mayHold || mayHold(child))) walk(child)
        } else if (MARKDOWN.test(e.name)) files.push(child)
      }
    }
    walk('')
  }
  const depth = (f: string) => f.split('/').length
  // what the config's `files` leaves out isn't listed (src/files.ts)
  return [...new Set(files)].filter(shows).toSorted((a, b) => depth(a) - depth(b) || a.localeCompare(b))
}

/** A document as the overview lists it: its path in the project, its title, when its file last changed. */
interface Doc {
  file: string
  title: string
  mtime: number
}

function docOf(dir: string, file: string): Doc {
  const abs = path.join(dir, file)
  let mtime = 0
  try {
    mtime = fs.statSync(abs).mtimeMs
  } catch {
    /* gone meanwhile */
  }
  return { file, title: titleOf(abs, path.posix.basename(file)), mtime }
}

/**
 * Whether a project without pages has documents to read, without listing them: a markdown file in
 * its top folder (a README). Cheap, so the overview can ask it of every project on each render;
 * the files themselves are listed only when the reader opens the fold (filesFold).
 */
export function hasTopDocs(dir: string): boolean {
  try {
    return fs.readdirSync(dir).some(n => MARKDOWN.test(n))
  } catch {
    return false
  }
}

const run = promisify(execFile)

/**
 * The files fold of a project without pages, listed when the reader opens it (GET /api/wp/files on the
 * root's server): documentsIn's list, but off the event loop. A checkout holds thousands of
 * markdown files, and listing them on each render froze the root's server for many seconds.
 * `filter`: which of its files the project serves (its config's include and exclude).
 */
export async function filesFold(
  dir: string,
  base: string,
  filter: Pick<FileFilter, 'shows'> = fileFilter(),
): Promise<{ count: number; html: string }> {
  let files: string[]
  try {
    const { stdout } = await run(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '--', ':(icase)*.md', ':(icase)*.markdown'],
      { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    files = stdout.split('\n').filter(f => f && !f.startsWith('.workpad/'))
  } catch {
    files = []
    const walk = async (rel: string) => {
      let entries: fs.Dirent[] = []
      try {
        entries = await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (e.isDirectory()) {
          if (!SKIP.has(e.name) && !e.name.startsWith('.')) await walk(path.posix.join(rel, e.name))
        } else if (MARKDOWN.test(e.name)) files.push(path.posix.join(rel, e.name))
      }
    }
    await walk('')
  }
  const shows = filter.shows
  const depth = (f: string) => f.split('/').length
  files = [...new Set(files)].filter(f => shows(f)).toSorted((a, b) => depth(a) - depth(b) || a.localeCompare(b))
  // a title is in a file's first lines: read only those, a few files at a time
  const docs: Doc[] = []
  for (let i = 0; i < files.length; i += 32) {
    const batch = await Promise.all(
      files.slice(i, i + 32).map(async (file): Promise<Doc | null> => {
        const abs = path.join(dir, file)
        try {
          const handle = await fs.promises.open(abs, 'r')
          try {
            const { mtimeMs } = await handle.stat()
            const buf = Buffer.alloc(8192)
            const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
            const name = path.posix.basename(file)
            return { file, title: headingText(buf.toString('utf8', 0, bytesRead)) ?? name, mtime: mtimeMs }
          } finally {
            await handle.close()
          }
        } catch {
          return null // gone meanwhile (git also lists files deleted and not yet committed)
        }
      }),
    )
    for (const d of batch) if (d) docs.push(d)
  }
  return { count: docs.length, html: String(documentFolders(docs, dir, base, () => null)) }
}

/**
 * The overview's list of the project's documents: each by its title, linked to its rendered page,
 * with when its file last changed. The list can be sorted in the browser (sort.ts): by folder (as
 * written here), by when last updated, or by title; each row carries what it is sorted by.
 */
function documentList(ctx: RenderContext) {
  const { shows, mayHold } = ctx.project
  return documentsOf(ctx.project.dir, ctx.base ?? '', ctx.urlFor, false, shows && { shows, mayHold })
}

/**
 * A project's documents by the folder they are in, each folder a fold with how many it holds, the
 * top folder's own documents first: the root's server's overview, where a repository's many
 * documents would otherwise be one long list. A folder holding only one folder is shown as one
 * (`docs/adr/`), so the tree is no deeper than what tells folders apart.
 */
function documentTree(
  docs: Doc[],
  dir: string,
  base: string,
  urlFor: (abs: string) => string | null,
  open = false,
) {
  return html`<details class="wp-documents wp-folded-documents"${raw(open ? ' open' : '')}>
    <summary>Files <span class="wp-meta">${docs.length}</span></summary>
    ${documentFolders(docs, dir, base, urlFor)}
  </details>`
}

/** The inside of a project's files fold: its documents by folder, a fold per folder with how many. */
function documentFolders(docs: Doc[], dir: string, base: string, urlFor: (abs: string) => string | null): Html {
  interface Folder {
    files: string[]
    folders: Map<string, Folder>
    count: number
  }
  const root: Folder = { files: [], folders: new Map(), count: 0 }
  const byFile = new Map(docs.map(d => [d.file, d]))
  for (const { file: f } of docs) {
    let at = root
    at.count++
    const parts = f.split('/')
    for (const part of parts.slice(0, -1)) {
      if (!at.folders.has(part)) at.folders.set(part, { files: [], folders: new Map(), count: 0 })
      at = at.folders.get(part)!
      at.count++
    }
    at.files.push(f)
  }
  const row = (f: string) => {
    const abs = path.join(dir, f)
    const name = path.posix.basename(f)
    const { title, mtime } = byFile.get(f)!
    return html`<li data-wp-row data-wp-base="${base}">
      <a href="${urlFor(abs) ?? `${base}/-/${f}`}">${title}</a>
      <span class="wp-meta">${title !== name && html`<code>${name}</code>`}<span class="wp-meta-line">edited ${time(mtime)}</span></span>
    </li>`
  }
  const folder = (name: string, f: Folder): Html => {
    // a folder with only one folder in it is shown as one
    while (!f.files.length && f.folders.size === 1) {
      const [inner, next] = [...f.folders][0]!
      name = `${name}/${inner}`
      f = next
    }
    return html`<details class="wp-folder">
      <summary>${name}/ <span class="wp-meta">${f.count}</span></summary>
      ${contents(f)}
    </details>`
  }
  const contents = (f: Folder): Html =>
    html`${
      f.files.length > 0 &&
      html`<ul class="wp-index">
        ${f.files.map(row)}
      </ul>`
    }${[...f.folders].toSorted(([a], [b]) => a.localeCompare(b)).map(([name, sub]) => folder(name, sub))}`
  return contents(root)
}

/**
 * A project's documents, as its overview lists them: from its folder, linked where it serves them.
 * `folded`: in a fold that says how many (the root's server's overview, where each project has them).
 */
function documentsOf(
  dir: string,
  base: string,
  urlFor: (abs: string) => string | null,
  folded = false,
  filter?: Pick<FileFilter, 'shows'> & Partial<Pick<FileFilter, 'mayHold'>>,
  open = false,
) {
  const docs = documentsIn(dir, filter).map(f => docOf(dir, f))
  if (!docs.length) return ''
  if (folded) return documentTree(docs, dir, base, urlFor, open)
  const ctx = { project: { dir }, base, urlFor }
  const rows = docs.map(({ file: f, title, mtime }, i) => {
    const abs = path.join(ctx.project.dir, f)
    // a file without a heading goes by its name, and the line under it says the folder it is in
    const name = path.posix.basename(f)
    const where = title === name ? path.posix.dirname(f) : f
    return html`<li data-wp-row data-wp-base="${ctx.base ?? ''}" data-order="${i}" data-updated="${mtime}" data-title="${title.toLowerCase()}">
      <a class="wp-board-title" href="${ctx.urlFor(abs) ?? `${ctx.base ?? ''}/-/${f}`}">${title}</a>
      <span class="wp-board-meta"
        >${where !== '.' && html`<code>${where === f ? f : `${where}/`}</code>`}<span class="wp-board-when">edited ${time(mtime)}</span></span
      >
    </li>`
  })
  // a column of the board, beside the pages: its bar the title and how to sort it (sort.ts sorts
  // the list in this section)
  return html`<section class="wp-board-column wp-window wp-documents">
    <header class="wp-board-head wp-window-bar" title="The project's documents: its markdown files outside .workpad">
      <span class="wp-window-name"><h2 class="wp-window-title">Documents</h2></span>
      <label class="wp-sort wp-window-state"
        ><select data-wp-sort="documents" aria-label="Sort the documents">
          <option value="order">by folder</option>
          <option value="updated">last updated</option>
          <option value="title">by title</option>
        </select></label
      >
    </header>
    <ul class="wp-board-cards">
      ${rows}
    </ul>
  </section>`
}


/** A project of the overview's board, with its entry's hue (spreadHues, set by board()). */
type BoardProject = NonNullable<PagesPage['projects']>[number] & { entryHue?: number }

/**
 * What waits on a page, as solid pills stacked at the top right of its row: one for its open
 * questions, one for the agent's messages not read and one for the answers no agent received (they
 * wait for an agent, not the reader), each with its icon and count, each a link to the first of its kind on the page
 * (its anchor: IndexPad.first, `#form:<name>`, `#message:<id>`). In a column's bar, without links, they are the sum of
 * its rows', so quiet: no news of their own (fresh.ts).
 */
function waitingPills(w: Waiting, url: string | null, first?: FirstAnchors) {
  const plural = (k: number, one: string, many: string) => (k === 1 ? `1 ${one}` : `${k} ${many}`)
  const pill = (kind: 'question' | 'unread' | 'unreceived', n: number, icon: string, title: string) =>
    url
      ? html`<a class="wp-count-pill" href="${toAnchor(url, first?.[kind === 'unreceived' ? 'notReceived' : kind], kind === 'unread' ? first?.views?.unread : undefined)}" title="${title}" data-kind="${kind}"
          >${raw(icon)}${String(n)}</a
        >`
      : html`<span class="wp-count-pill" title="${title}" data-kind="${kind}" data-wp-quiet
          >${raw(icon)}${String(n)}</span
        >`
  const pills = [
    w.open > 0 && pill('question', w.open, QUESTION_ICON, plural(w.open, 'question waiting for you', 'questions waiting for you')),
    w.unread > 0 &&
      pill('unread', w.unread, CHAT_ICON, plural(w.unread, 'message you haven’t read', 'messages you haven’t read')),
    w.unreceived > 0 &&
      pill('unreceived', w.unreceived, LATE_ICON, plural(w.unreceived, 'message no agent received', 'messages no agent received')),
  ].filter(Boolean)
  return pills.length
    ? html`<span class="wp-board-pills"${url ? '' : html` data-wp-quiet`}>${pills}</span>`
    : ''
}

/**
 * A page's running task list on its card, two lines: a small bar (or a dot, without a count) and
 * the task list's title (its plan's first heading, else its id); under it the count and the step it
 * is on (its latest note when it has no step), as the corner card says them (plugins/task/client.ts).
 * A link to the page with the task list's window docked there (`?dock=task:<id>`, plugins/dock and
 * plugins/task), as the pills link to what waits.
 */
function taskLine(p: NonNullable<IndexPad['tasks']>[number], url: string) {
  const count =
    p.n != null && p.total != null ? countText(p.n, p.total) : ''
  const width = p.n != null && p.total ? `${Math.round((p.n / p.total) * 1000) / 10}%` : null
  return html`<a
    class="wp-board-task"
    href="${url}?dock=task:${encodeURIComponent(p.id)}"
    ${p.stale ? html` data-stale` : ''}
    title="${p.id}: running${p.stale ? ', no update for a while' : ''}"
    ><span class="wp-board-task-head"
      >${
        width != null
          ? html`<span class="wp-board-task-bar"><span style="width:${width}"></span></span>`
          : html`<span class="wp-board-task-dot"></span>`
      }<span class="wp-board-task-title">${p.title || p.id}</span></span
    >${
      (count || p.step || p.note) &&
      html`<span class="wp-board-task-line">${count && chip(count)}${(p.step || p.note) && html`<span class="wp-board-task-text">${p.step || p.note}</span>`}</span>`
    }</a
  >`
}

/**
 * A label as a chip, coloured by its name (board.ts labelHue): the same word the same colour
 * everywhere, with no list to keep. `data-wp-label` is what the overview's filter matches on.
 */
function labelChip(label: string) {
  return html`<span class="wp-label" data-wp-label="${label}" style="--wp-label-hue:${String(labelHue(label))}">${label}</span>`
}

/**
 * A page on the board, a row in its column's window: its title, its heading's badges after it as the
 * page draws them, and under it, in grey, when it last changed ("updated 4h ago"), its labels as chips, and its project
 * where projects mix; what waits on it at the top right, a pill for each kind (waitingPills). data-wp-row: the window clips what is beside it, so a mark of new goes on the row's own edge.
 */
function card(c: Card<BoardProject>, withProject: boolean) {
  // a page of a board that can't be reached now: as it last was, marked so (remoteStates says why)
  const away = c.project.unreachable
  return html`<li class="wp-board-card${total(c.waiting) > 0 ? ' wp-board-waits' : ''}" data-wp-row data-wp-base="${c.project.base}"${remoteOf(c.project)}${removable(c)}${away ? html` data-wp-unreachable title="${`can't reach it now: ${away}`}"` : ''}>
    <span class="wp-board-heading"><a class="wp-board-title" href="${c.page.url}">${c.page.title}</a></span>
    ${marks(c)}
    <span class="wp-board-meta"
      >${html`<span class="wp-board-when">updated ${time(c.page.updated)}</span>`}${c.page.labels.length > 0 && html`<span class="wp-board-labels">${c.page.labels.map(labelChip)}</span>`}${
        withProject && html`<span class="wp-board-project">${projectName(c.project)}</span>`
      }</span
    >
    ${taskLines(c)}
  </li>`
}

/**
 * A card's running task lists: one or two a line each (taskLine), the latest to move first. From
 * SHARED_FROM on they are said together, as the page's corner card says them (plugins/task/client.ts,
 * state.ts together): a fold whose summary is a bar of all their steps across the row, a segment per task list (taskSegment), how many
 * (`6 task lists`) with the steps done of all, and the one that moved last with when; unfolded, a
 * line each (taskRow). The fold is keyed by its page (data-wp-fold), so a live update keeps it open
 * or closed as the reader left it.
 */
function taskLines(c: Card<BoardProject>) {
  const tasks = [...(c.page.tasks ?? [])].sort((a, b) => b.ts.localeCompare(a.ts))
  if (tasks.length < SHARED_FROM) return tasks.map(p => taskLine(p, c.page.url))
  const { text, done, total, newest } = together(tasks)
  const stale = tasks.every(p => p.stale)
  return html`<details class="wp-board-tasks" data-wp-fold="${`tasks:${c.project.base}:${c.page.pad}`}"${stale ? html` data-stale` : ''}>
      <summary class="wp-board-tasks-summary" aria-expanded="false" title="${`${text}: running`}"
        ><span class="wp-board-tasks-bar">${tasks.map(taskSegment)}</span
        ><span class="wp-board-task-head"><span class="wp-board-task-title">${text}</span>${total ? chip(countText(done, total)) : ''}</span
        ><span class="wp-board-task-line"><span class="wp-board-task-text">newest: ${newest.title || newest.id}</span><span class="wp-board-task-when">${time(Date.parse(newest.ts))}</span></span
      ></summary>
      <span class="wp-board-tasks-rows">${tasks.map(p => taskRow(p, c.page.url))}</span>
    </details>`
}

/**
 * A task list's part of its card's summary bar (taskLines): as wide as its steps are many among all
 * of theirs (one step's room without a count), filled as far as it is, dimmed when stale.
 */
function taskSegment(p: NonNullable<IndexPad['tasks']>[number]) {
  const width = p.n != null && p.total ? `${Math.round((p.n / p.total) * 1000) / 10}%` : '0%'
  return html`<span class="wp-board-tasks-segment" style="flex-grow:${String(p.total || 1)}"${p.stale ? html` data-stale` : ''}><span style="width:${width}"></span></span>`
}

/**
 * A running task list unfolded from its card's summary (taskLines): one line, its bar, its title and
 * its count, as a row of the corner card's list; a link to it docked on its page, as taskLine is.
 */
function taskRow(p: NonNullable<IndexPad['tasks']>[number], url: string) {
  const width = p.n != null && p.total ? `${Math.round((p.n / p.total) * 1000) / 10}%` : '0%'
  return html`<a class="wp-board-task-row" href="${url}?dock=task:${encodeURIComponent(p.id)}"${p.stale ? html` data-stale` : ''} title="${p.id}: running${p.stale ? ', no update for a while' : ''}"
    ><span class="wp-board-task-bar"><span style="width:${width}"></span></span
    ><span class="wp-board-task-title">${p.title || p.id}</span
    >${p.n != null && p.total != null ? chip(countText(p.n, p.total)) : ''}</a
  >`
}

/**
 * A row of another machine's project (an ssh entry's: it has a `url` of its own) says so: the
 * overview's `in:` tells it from a local path by that, and its name's `mini:` is in its entry's hue
 * among the board's (spreadHues: two entries never alike; projectName).
 */
const remoteOf = (p: { url?: string; server: string; entryHue?: number }) =>
  p.url != null ? html` data-wp-remote style="--wp-entry-hue:${String(p.entryHue ?? labelHue(p.server))}"` : ''

/**
 * A project's name on a card: another machine's (`mini: develop`, remote-board.ts) with its `mini:`
 * in its entry's colour, from the row's --wp-entry-hue (remoteOf), and its path beside it in a
 * column of its own (base.css), so a long path folds under itself; a local one as it is.
 */
function projectName(p: { url?: string; server: string; label: string }) {
  const host = `${p.server}:`
  return p.url != null && p.label.startsWith(host)
    ? html`<span class="wp-board-host">${host}</span><span class="wp-board-path">${p.label.slice(host.length).trimStart()}</span>`
    : p.label
}

/**
 * A row's right column, as a form's bar has it: its title's badges first (what the page is), then
 * the pills for what waits on it, one under the other.
 */
function marks(c: Card<BoardProject>) {
  const pills = waitingPills(c.waiting, c.page.url, c.page.first)
  return c.page.badges || pills
    ? html`<span class="wp-board-marks"
        >${c.page.badges && html`<span class="wp-board-badges">${raw(c.page.badges)}</span>`}${pills}</span
      >`
    : ''
}

/**
 * The page a row's context menu can archive or delete (remove.ts in the page), on its row, with
 * what still waits on it, for the dialog that confirms it to say (its running task lists it reads
 * from the row). Not on another machine's page (it has a `url`): this server can't remove it, and the
 * row keeps the browser's own menu.
 */
const removable = (c: Card<BoardProject>) => {
  if (c.project.url != null) return ''
  const { open, unread, unreceived } = c.waiting
  return html` data-wp-remove="${c.page.pad}" data-wp-title="${c.page.title}" data-wp-waiting="${`${open} ${unread} ${unreceived}`}"`
}

function cards(list: Card<BoardProject>[], withProject: boolean) {
  return list.length
    ? html`<ul class="wp-board-cards">
        ${list.map(c => card(c, withProject))}
      </ul>`
    : html`<p class="wp-board-none" data-wp-quiet>Nothing here.</p>`
}

/**
 * A column's bar: the shared window's (.wp-window-bar), its title in the windows' title face, what
 * waits in it as the badge (a project's), and how many pages where a form says where it stands.
 * `note` says on hover what the column holds.
 */
function columnBar(title: Html | string, state: string | null, opts: { note?: string } = {}) {
  return html`<header class="wp-board-head wp-window-bar" ${opts.note ? html`title="${opts.note}"` : ''}>
    <span class="wp-window-name"><h2 class="wp-window-title">${title}</h2></span>
    ${state == null ? '' : html`<span class="wp-window-state" data-wp-quiet>${state}</span>`}
  </header>`
}

const pagesCount = (n: number) => (n === 1 ? '1 pad' : `${n} pads`)

/** The projects without pages, folded into one column at the end: a window, its bar the fold's summary. */
function emptyColumn(projects: BoardProject[]) {
  if (!projects.length) return ''
  return html`<details class="wp-board-column wp-board-empty wp-window">
    <summary class="wp-board-head wp-window-bar">
      <span class="wp-window-name"><h2 class="wp-window-title">Without pads</h2></span>
      <span class="wp-window-state" data-wp-quiet>${projects.length === 1 ? '1 project' : `${projects.length} projects`}</span>
    </summary>
    <ul class="wp-board-cards">
      ${projects.map(p => html`<li data-wp-row data-wp-base="${p.base}"${remoteOf(p)}><a href="${p.url ?? `${p.base}/`}" title="${p.error ?? p.dir}">${p.label}</a></li>`)}
    </ul>
  </details>`
}

/**
 * The overview as a board: the projects' pages as columns you scroll sideways, a column per state
 * (what waits for you, what changed lately, the rest), a column per project, or a column per label
 * (the reader's own kanban: a label is a word, with no meaning to the core); the reader switches
 * between them (board.ts in the page), all are here. Projects without pages are folded at the end
 * of each. The root's server's has every project; a project's own server's has that one, whose
 * cards don't repeat its name. With labels in use, Labels ▾ picks the labels whose pages it shows;
 * with a remote listed, Servers ▾ picks the servers (the root, each remote) whose projects it shows.
 */
/**
 * How each ssh remote's board stands, in the overview's top bar: its name, a link to its overview at
 * the tunnel's port, and its state as the dot's colour, said on hover (with ssh's error when it can't be reached). Its
 * projects are on the board as any project's, under `/<entry>/…` (`in:mini`).
 */
const REMOTE_SAID = { connecting: 'connecting', up: 'up', down: 'can’t reach' } as const

function remoteStates(remotes: RemoteState[]) {
  return html`<span class="wp-board-remotes">
    ${remotes.filter(r => !r.local).map(
      r =>
        html`<a class="wp-board-remote" href="${r.url}/" data-state="${r.state}" title="${r.name}: ${REMOTE_SAID[r.state]}${r.error ? ` (${r.error})` : ` at ${r.url}`}"
          ><span class="wp-board-remote-dot"></span>${r.name}</a
        >`,
    )}
  </span>`
}

/** A row of a filter's menu: what it picks, its chip's hue, its count, and what ends the row. */
interface FilterRow {
  value: string
  hue: number
  count: string
  state?: string
  end?: Html
  /** what names the row instead of a chip: the labels' row for pads without one */
  plain?: string
}

/**
 * A filter of the overview's bar, Labels ▾ or Servers ▾: the browser's popover, placed under its
 * button by CSS anchor positioning (base.css), flipped where there is no room. A header (its name,
 * All, None), then a row a value: its checkbox, its name as a label's chip of its hue, its count,
 * "only" (that value alone), and what the row ends with. board.ts in the page filters by what is
 * picked and says it on the button (`Labels: all`, `Servers: root, mini`).
 */
function filterMenu(kind: 'labels' | 'servers', name: string, aria: string, rows: FilterRow[]) {
  return html`<button type="button" class="wp-filter-button" data-wp-filter="${kind}" popovertarget="wp-filter-${kind}">${name}: <span class="wp-filter-said">all</span> ▾</button>
    <div id="wp-filter-${kind}" class="wp-filter-menu" data-wp-filter="${kind}" popover role="group" aria-label="${aria}">
      <div class="wp-filter-head">
        <span>${name}</span
        ><span class="wp-filter-all"><button type="button" data-wp-pick="all">All</button><button type="button" data-wp-pick="none">None</button></span>
      </div>
      ${rows.map(
        r =>
          html`<label class="wp-filter-row"${r.state ? html` data-state="${r.state}"` : ''}
            ><input type="checkbox" value="${r.value}" checked />${r.plain != null ? html`<span class="wp-filter-plain">${r.plain}</span>` : html`<span class="wp-label" style="--wp-label-hue:${String(r.hue)}">${r.value}</span>`}<span class="wp-filter-count">${r.count}</span
            ><button type="button" class="wp-filter-only" data-wp-only="${r.value}" aria-label="Show only ${r.plain ?? r.value}">only</button
            >${r.end ?? ''}</label
          >`,
      )}
    </div>`
}

/** Labels ▾: a row a label in use, its count of pages, then No label for the pads without one; no state at a row's end. */
function labelsMenu(columns: LabelColumn[]) {
  const rows: FilterRow[] = columns.flatMap(c =>
    c.label == null ? [] : [{ value: c.label, hue: labelHue(c.label), count: pagesCount(c.cards.length) }],
  )
  const without = columns.find(c => c.label == null)
  rows.push({ value: NO_LABEL, hue: 0, count: pagesCount(without?.cards.length ?? 0), plain: NO_LABEL_SAID.toLowerCase() })
  return filterMenu('labels', 'Labels', 'Show only the pads with the labels picked', rows)
}

/**
 * Servers ▾, once a remote is listed: a row for the root and one for each remote, its count of
 * pages, and at the row's end a remote's state as its dot in the top bar (remoteStates; a local
 * remote's is whether any of its servers runs), the root an empty slot as wide.
 */
function serversMenu(servers: BoardServer[], hues: Map<string, number>) {
  const count = (s: BoardServer) =>
    s.remote?.state === 'down' && s.pages === 0 ? (s.remote.local ? 'not running' : 'can’t reach') : s.pages === 1 ? '1 pad' : `${s.pages} pads`
  const rows = servers.map(s => ({
    value: s.name,
    hue: hues.get(s.name) ?? labelHue(s.name),
    count: count(s),
    state: s.remote?.state,
    end: s.remote
      ? html`<span class="wp-board-remote-dot" title="${s.remote.error ? `${s.name}: ${s.remote.error}` : `${s.name}: ${REMOTE_SAID[s.remote.state]}`}"></span>`
      : html`<span class="wp-filter-nodot"></span>`,
  }))
  return filterMenu('servers', 'Servers', 'Show only the pads of the servers picked', rows)
}

function board(
  given: BoardProject[],
  now: number,
  chats: Html | string = '',
  documents: Html | string = '',
  remotes: RemoteState[] = [],
) {
  // each entry a hue of its own, in the config's order (spreadHues): the menu's chips, a remote card's edge
  const hues = spreadHues(entriesOf(given, remotes).map(e => e.name))
  const servers = serversOf(given, remotes)
  const projects = given.map(p => ({ ...p, entryHue: hues.get(p.server) }))
  const states = byState(projects, now)
  // of the projects without pages, those with documents to read get a column of their own in the
  // per-project view (a worktree's README and docs), and only the truly empty fold at the end. Which
  // is which is a look at the top folder: listing a checkout's files (thousands, in a big repository)
  // waits until the reader opens its fold (filesFold), so a render reads no project's files
  const empty = withoutPages(projects)
  const withDocs = empty.filter(p => p.files && hasTopDocs(p.dir))
  const bare = empty.filter(p => !withDocs.includes(p))
  const hours = ACTIVE_FOR / 3_600_000
  const stateColumn = (key: keyof typeof states, title: string, note: string) =>
    html`<section class="wp-board-column wp-window wp-board-${key}${key === 'waiting' && states.waiting.length ? ' wp-board-waits' : ''}">
      ${columnBar(title, pagesCount(states[key].length), { note })}
      ${cards(states[key], projects.length > 1)}
    </section>`
  const projectColumn = (col: ProjectColumn<BoardProject>) => {
    const p = col.project
    // the bar only names the project (another machine's `mini:` in its entry's colour, as on a
    // card): what waits shows on its cards, and how many there are in the column itself
    const hue = p.url != null ? html` style="--wp-entry-hue:${String(p.entryHue ?? labelHue(p.server))}"` : ''
    return html`<section class="wp-board-column wp-window${total(col.waiting) > 0 ? ' wp-board-waits' : ''}"${hue}>
      ${columnBar(projectName(p), null, { note: p.dir.replace(os.homedir(), '~') })}
      ${cards(col.cards, false)} ${p.files && documentsOf(p.dir, p.base, () => null, true)}
    </section>`
  }
  // a label's column: the pages with it, a page with two labels in both; the pages without one last
  const labelColumn = (col: LabelColumn<BoardProject>) =>
    html`<section class="wp-board-column wp-window wp-board-label">
      ${columnBar(col.label ?? NO_LABEL_SAID, pagesCount(col.cards.length), {
        note: col.label == null ? 'Pads with no labels in their frontmatter' : `Pads labelled ${col.label}`,
      })}
      ${cards(col.cards, projects.length > 1)}
    </section>`
  // a project with documents and no pages: its column holds its files, listed when the fold opens
  // (board.ts in the page asks /api/wp/files for them)
  const docsColumn = (p: BoardProject) =>
    html`<section class="wp-board-column wp-window wp-board-docs" data-wp-base="${p.base}">
      ${columnBar(html`<a href="${p.url ?? `${p.base}/`}">${p.label}</a>`, 'no pads', { note: p.dir.replace(os.homedir(), '~') })}
      <details class="wp-documents wp-folded-documents" data-wp-files="${p.base}">
        <summary>Files <span class="wp-meta"></span></summary>
      </details>
    </section>`
  // with one project, its own columns are the state's: no view by project; with no labels in use,
  // no view by label and no filter; with neither, no choice of layout
  const many = projects.length > 1
  const byLabels = byLabel(projects)
  const labels = byLabels.flatMap(c => (c.label == null ? [] : [c.label]))
  // one row: the search, a path that narrows shown in it as a token (board.ts draws it); Labels ▾
  // and Entries ▾, each a menu of what it picks; the layout shown, the browser's select
  return html`<div class="wp-board-bar">
      <div class="wp-board-search-box">
        ${raw(SEARCH_ICON)}<span class="wp-board-tokens"></span><input
          type="search"
          class="wp-board-search"
          placeholder="Search pads, projects, files"
          aria-label="Search the overview"
          aria-keyshortcuts="/"
          autocomplete="off"
          spellcheck="false"
        /><kbd class="wp-board-search-key" aria-hidden="true">/</kbd>
      </div>
      ${labels.length > 0 && labelsMenu(byLabels)} ${servers.length > 1 && serversMenu(servers, hues)}
      ${(many || labels.length > 0) &&
      html`<label class="wp-filter-button wp-board-view-box"
        >Group by: <span class="wp-filter-said wp-board-view-said">State</span> ▾<select class="wp-board-view" aria-label="Group the columns by">
          <option value="state">State</option>${many && html`<option value="project">Project</option>`}${labels.length > 0 &&
          html`<option value="label">Label</option>`}
        </select></label
      >`}
    </div>
    <p class="wp-board-nomatch" hidden>Nothing here matches.</p>
    <div class="wp-board wp-columns" data-board="state" data-wp-items>
      ${stateColumn('waiting', 'Waiting for you', 'Pads with a question for you, a message you haven’t read or an answer no agent received')}
      ${stateColumn('active', 'Active', `Pads changed in the last ${hours} hours or with work running, nothing waiting on them`)}
      ${stateColumn('quiet', 'Quiet', `Pads not changed in the last ${hours} hours, nothing waiting on them`)}
      ${chats} ${documents} ${emptyColumn(empty)}
    </div>
    ${many &&
    html`<div class="wp-board wp-columns" data-board="project" data-wp-items>
      ${byProject(projects).map(projectColumn)} ${chats} ${withDocs.map(docsColumn)} ${emptyColumn(bare)}
    </div>`}
    ${labels.length > 0 &&
    html`<div class="wp-board wp-columns" data-board="label" data-wp-items>
      ${byLabels.map(labelColumn)} ${chats} ${documents} ${emptyColumn(empty)}
    </div>`}`
}

/** The plugins' text links for a project folder, asked once per folder. */
function textLinksOf(links: ((ctx: { dir: string }) => TextLink[])[]) {
  const linksFor = new Map<string, TextLink[]>()
  return (dir: string) => {
    let got = linksFor.get(dir)
    if (!got) {
      got = links.flatMap(fn => {
        try {
          return fn({ dir })
        } catch (err) {
          console.error('links:', err)
          return []
        }
      })
      linksFor.set(dir, got)
    }
    return got
  }
}

/**
 * A message (a comment, a chat message) as HTML: markdown as on a page (its raw HTML as text, as
 * there), but its directives as written. Code fences go to the code block, so `styles` are what it needs linked.
 */
/**
 * An agent's chat message as a small page (Pages.agentMessage): every block, as on the page, in the
 * chat it is in (RenderOptions.chat).
 */
/** Islands as the browser loads them: each client module at the address the server serves it from. */
const served = (islands: Record<string, Island>, ctx: RenderContext) =>
  Object.fromEntries(Object.entries(islands).map(([id, island]) => [id, { ...island, client: ctx.asset(island.client) }]))

export function createAgentMessageRender(
  blocks: () => ResolvedBlocks,
  links: ((ctx: { dir: string }) => TextLink[])[] = [],
  composers: Map<string, NonNullable<Plugin['compose']>> = new Map(),
  context: BlockContextAdds = new Map(),
) {
  const textLinks = textLinksOf(links)
  return async (
    text: string,
    ctx: RenderContext,
    where: { page: string; file: string; chat: string; first: number; prefix: string },
  ) => {
    const { blocks: set, code, alert } = blocks()
    const out = await renderMarkdown(String(text ?? ''), {
      page: where.page,
      file: where.file,
      resolve: name => set.get(name) ?? null,
      code,
      alert: alert?.name ?? null,
      linkFor: ctx.urlFor,
      workpadUrl: workpadUrlOf(ctx),
      sandboxUrl: sandboxUrlOf(ctx, where.page),
      textLinks: textLinks(ctx.project.dir),
      composers,
      context,
      chat: { name: where.chat, first: where.first, prefix: where.prefix },
    })
    return { html: String(out.html), islands: served(out.islands, ctx), styles: out.styles.map(s => ctx.asset(s)) }
  }
}

/**
 * Markdown a plugin's client asks for (Api.blocks): every block, as on the page `where.page`, files
 * resolved from it, its islands' ids starting with `where.prefix`.
 */
export function createBlocksRender(
  blocks: () => ResolvedBlocks,
  links: ((ctx: { dir: string }) => TextLink[])[] = [],
  composers: Map<string, NonNullable<Plugin['compose']>> = new Map(),
  context: BlockContextAdds = new Map(),
) {
  const textLinks = textLinksOf(links)
  return async (text: string, ctx: RenderContext, where: { page: string; file: string; prefix: string }) => {
    const { blocks: set, code, alert } = blocks()
    const out = await renderMarkdown(String(text ?? ''), {
      page: where.page,
      file: where.file,
      resolve: name => set.get(name) ?? null,
      code,
      alert: alert?.name ?? null,
      linkFor: ctx.urlFor,
      workpadUrl: workpadUrlOf(ctx),
      sandboxUrl: sandboxUrlOf(ctx, where.page),
      textLinks: textLinks(ctx.project.dir),
      composers,
      context,
      prefix: where.prefix,
    })
    return {
      html: String(out.html),
      islands: served(out.islands, ctx),
      styles: out.styles.map(s => ctx.asset(s)),
      problems: out.problems,
    }
  }
}

/**
 * A page's title badges (`# Title :badge[lost]{color=red}`) as HTML, drawn by the project's badge
 * block as on the page (its presets included), a space between each: what the overview shows after
 * the title. Empty without a badge, or without a badge block.
 */
export function createTitleBadges(blocks: () => ResolvedBlocks) {
  return async (heading: string, where: { page: string; file: string }): Promise<string> => {
    const { blocks: set } = blocks()
    const badge = set.get('badge')
    const nodes = headingBadgeNodes(heading)
    if (!badge || !nodes.length) return ''
    const out = await renderMarkdown(
      { type: 'root', children: [{ type: 'paragraph', children: nodes }] },
      { page: where.page, file: where.file, resolve: name => (name === 'badge' ? badge : null) },
    )
    return String(out.html)
      .replace(/^<p>([\s\S]*)<\/p>\s*$/, '$1')
      .trim()
  }
}

export function createMessageRender(
  blocks: () => ResolvedBlocks,
  links: ((ctx: { dir: string }) => TextLink[])[] = [],
) {
  const textLinks = textLinksOf(links)
  return async (text: string, ctx: RenderContext) => {
    const out = await renderMarkdown(String(text ?? ''), {
      page: '',
      file: '',
      // the blocks that take fences (a ```mermaid diagram), as on a page, the way a forge's comments
      // draw them; directives stay as written (see message)
      resolve: name => {
        const block = blocks().blocks.get(name) ?? null
        return block?.fences ? block : null
      },
      code: blocks().code,
      textLinks: textLinks(ctx.project.dir),
      message: true,
    })
    return { html: out.html, styles: out.styles.map(s => ctx.asset(s)) }
  }
}

/** Where a block's document for a frame is (BaseContext.sandboxUrl): the server's, kept under its base, or the build's file. */
const sandboxUrlOf = (ctx: RenderContext, page: string) => (doc: string) =>
  ctx.sandboxUrl ? ctx.sandboxUrl(doc, page) : serveSandboxed(doc, page, ctx.base ?? '')

/** Where a page loads `@workpad/<name>` from (BaseContext.workpadUrl): the server's `/_/<name>` under its base, or the build's copy. */
const workpadUrlOf =
  (ctx: RenderContext) =>
  (name: string): string | null =>
    !isWorkpadFile(name) ? null : (ctx.workpadUrl?.(name) ?? `${ctx.base ?? ''}/_/${name}`)

/** What a block left out of a build (RenderContext.skip) is: nothing, for its directives and fences alike. */
const skipped = (name: string): ResolvedBlock => ({
  name,
  code: false,
  fences: true,
  alerts: false,
  attrs: null,
  menu: null,
  props: null,
  html: () => '',
  open: null,
  client: null,
  quiet: false,
  style: null,
  source: 'build',
})

export function createRender(
  blocks: () => ResolvedBlocks,
  style?: URL | string,
  pluginStyles: { plugin: string; file: URL | string }[] = [],
  links: ((ctx: { dir: string }) => TextLink[])[] = [],
  composers: Map<string, NonNullable<Plugin['compose']>> = new Map(),
  context: BlockContextAdds = new Map(),
) {
  const textLinks = textLinksOf(links)
  const STYLE = stylePath(style)
  const PLUGIN_STYLES = pluginStyles
    .map(s => ({ plugin: s.plugin, file: stylePath(s.file) }))
    .filter((s): s is { plugin: string; file: string } => !!s.file)
  /** `content`: the markdown without its frontmatter; `versioned`: a page's, its blocks marked with their versions. */
  async function markdown(content: string, page: string, file: string, ctx: RenderContext, versioned = false) {
    const { blocks: set, code, alert } = blocks()
    const skip = ctx.skip
    return renderMarkdown(content, {
      page,
      file,
      resolve: name => {
        const block = set.get(name) ?? null
        if (skip && (skip.has(name) || (block && skip.has(block.source))))
          return { ...skipped(name), alerts: block?.alerts ?? false }
        return block
      },
      code,
      alert: alert?.name ?? null,
      linkFor: ctx.urlFor,
      workpadUrl: workpadUrlOf(ctx),
      sandboxUrl: sandboxUrlOf(ctx, page),
      textLinks: textLinks(ctx.project.dir),
      // a build leaves out a skipped plugin's composing too: the block as it is
      composers: skip
        ? new Map(
            [...composers].map(([name, compose]) =>
              skip.has(name) ? [name, ({ children }: { children: unknown }) => String(children)] : [name, compose],
            ),
          )
        : composers,
      context,
      versions: versioned ? versionsOf(content) : undefined,
    })
  }

  async function content(page: StoredPad, ctx: RenderContext): Promise<Content> {
    const { project } = ctx
    switch (page.kind) {
      case 'pad':
        // the "Not found" page (no file) has no versions: the reader has seen nothing of the page it
        // stands for, and a flag on that page's name would take the name from `workpad new`
        return markdown(page.body, page.id, page.file, ctx, page.file !== '')
      case 'pads': {
        // the overview as a board: the root's server's of every project, a project's own of its pages;
        // under a list of pages (no board), its documents and where it is
        const footer = html`<div class="wp-meta">${parts(
          [
            { value: html`<code>${project.dir}</code>`, shrinks: true },
            project.files && { value: html`<a href="${ctx.base ?? ''}/-/">files</a>` },
            { value: html`<a href="${ctx.base ?? ''}/_/docs">how to write pads</a>` },
          ],
          { line: true },
        )}</div>`
        if (page.projects) {
          // no heading: the page's top bar names it, and the board starts right under that bar
          const chats = page.projects.flatMap(p =>
            p.chats.map(c => ({
              ...c,
              base: p.base,
              remote: p.url != null ? p.server : undefined,
              project: page.projects!.length > 1 ? p.label : undefined,
            })),
          )
          // the chats are a column of the board, beside the pages, in either view
          // the project's documents are a column of the state view, after its pages (the project
          // view has them in the project's column already)
          const docs = !page.note && project.files ? documentList(ctx) : ''
          // nothing under the board: it takes the window's height (the folder and the links that
          // stood there are a follow-up, for the header)
          const remotes = page.remotes ?? []
          const view = html`${board(page.projects, Date.now(), conversations(chats), docs, remotes)}
            ${page.note ? html`<div class="wp-meta">${parts(
              [
                { label: 'workpad', value: page.note.version },
                { label: 'boxed', value: page.note.boxed.length ? page.note.boxed.join(', ') : 'no' },
                { label: 'config', value: html`<code>${page.note.config.replace(os.homedir(), '~')}</code>`, shrinks: true },
              ],
              { line: true },
            )}</div>` : ''}`
          // how each ssh board stands: in the top bar, not the board's own bar (main.ts redraws it on an update)
          return {
            html: view,
            title: project.name,
            islands: {},
            styles: [],
            nav: remotes.length > 0 ? remoteStates(remotes) : undefined,
          }
        }
        const list = page.pads.length
          ? pageList(page.pads, ctx.base ?? '')
          : html`<p class="wp-meta">No pads yet.</p>`
        const view = page.id
          ? html`<h1>${page.id}</h1>
              ${conversations(page.chats ?? [])}${list}
              <p class="wp-meta">${page.file}</p>`
          : html`<h1>${project.name}</h1>
              ${list}${project.files && documentList(ctx)}${footer}`
        return { html: view, title: page.id || project.name, islands: {}, styles: [] }
      }
      case 'folder': {
        const rel = page.id.slice(2)
        const rows = page.entries.map(
          e =>
            html`<li>
              <a href="${encodeURIComponent(e.name) + (e.dir ? '/' : '')}">${e.name + (e.dir ? '/' : '')}</a>
            </li>`,
        )
        const listing = html`<h1>${rel || project.name}</h1>
          <ul class="wp-files">
            ${rel && html`<li><a href="../">../</a></li>`}${rows}
          </ul>
          <div class="wp-meta">${parts(
            [
              { label: 'file', value: html`<code>${page.file}</code>`, shrinks: true },
              { label: 'id', value: html`<code>${page.id}</code>` },
            ],
            { line: true },
          )}</div>`
        const readme = readmeOf(page)
        if (!readme) return { html: listing, title: rel || project.name, islands: {}, styles: [] }
        // markdown's output is HTML already
        const r = await markdown(body(readme.source), page.id, readme.file, ctx)
        return {
          ...r,
          html: html`${raw(r.html)}
            <hr />
            ${listing}`,
        }
      }
      case 'file': {
        // the file as one code block, rendered by the code block (or as plain code)
        const { code } = blocks()
        const ext = path.extname(page.file).slice(1).toLowerCase()
        const tree: MdNode = {
          type: 'root',
          children: [{ type: 'code', lang: CODE_LANG[ext] ?? (ext || null), meta: null, value: page.source }],
        }
        const out = await renderMarkdown(tree, {
          page: page.id,
          file: page.file,
          resolve: () => null,
          code,
          linkFor: ctx.urlFor,
          workpadUrl: workpadUrlOf(ctx),
      sandboxUrl: sandboxUrlOf(ctx, page.id),
        })
        const view = html`<h1 class="wp-code-title wp-wide">${page.id.slice(2)}</h1>
          <div class="wp-code wp-wide">${raw(out.html)}</div>`
        return { html: view, title: path.basename(page.file), islands: out.islands, styles: out.styles }
      }
    }
  }

  return async function render(page: StoredPad, ctx: RenderContext): Promise<Rendered> {
    let out: Content
    try {
      out = await content(page, ctx)
    } catch (err) {
      // blocks that do not resolve (a bad block in a plugin)
      out = { html: html`<pre class="wp-error">${(err as Error).message}</pre>`, islands: {}, styles: [] }
    }
    const islands = Object.fromEntries(
      Object.entries(out.islands).map(([id, island]) => [id, { ...island, client: ctx.asset(island.client) }]),
    )
    const styles = out.styles.map(s => ctx.asset(s))
    // the page's own stylesheet (`style: session.css`), beside the page: linked last, after the project's
    const own = page.kind === 'pad' ? page.frontmatter.style : undefined
    let ownStyle: string | undefined
    if (own !== undefined) {
      const file = typeof own === 'string' && own.trim() ? path.resolve(path.dirname(page.file), own.trim()) : null
      if (!file) (out.problems ??= []).push(`frontmatter: \`style\` takes the path of a stylesheet beside the pad, not \`${String(own)}\``)
      else if (!within(file, ctx.project.dir) || !file.endsWith('.css'))
        (out.problems ??= []).push(`frontmatter: \`style: ${own}\` is not a .css file in the project`)
      else if (!fs.existsSync(file)) (out.problems ??= []).push(`frontmatter: \`style: ${own}\`: no such file`)
      else ownStyle = ctx.asset(file)
    }
    // a built page: the project's name and the theme; nothing of the server's (crumbs into its
    // folders, when it was updated, whether it is live)
    const nav =
      ctx.live === false
        ? html`<nav class="wp-nav" data-wp-frame="header">
            <span>${ctx.project.name}</span><span data-wp-slot="header"></span
            ><button
              type="button"
              class="wp-theme"
              title="Theme: follow the system, light or dark"
              aria-label="Theme"
            ></button>
          </nav>`
        : html`<nav class="wp-nav" data-wp-frame="header">
            <span>${crumbs(page.id, ctx.server?.label || ctx.project.name, ctx.base ?? '', ctx.server)}</span
            >${page.mtime != null && html`<span class="wp-meta">updated <time id="wp-updated" data-ts="${page.mtime}"></time></span>`}${out.nav ?? ''}<span
              data-wp-slot="header"
            ></span
            ><button
              type="button"
              class="wp-theme"
              title="Theme: follow the system, light or dark"
              aria-label="Theme"
            ></button
            ><span class="wp-live" role="img" title="Connecting…" aria-label="Connecting…"></span>
          </nav>`
    // the page's own, the plugins' (every page), the blocks' on this page, then the project's
    const links = [
      ctx.asset(BASE_CSS),
      ...PLUGIN_STYLES.filter(s => !ctx.skip?.has(s.plugin)).map(s => ctx.asset(s.file)),
      ...styles,
      ...(STYLE ? [ctx.asset(STYLE)] : []),
      ...(ownStyle ? [ownStyle] : []),
    ]
    return {
      title: out.title || page.id || ctx.project.name,
      head: html`${THEME_SCRIPT} ${links.map(href => html`<link rel="stylesheet" href="${href}" />`)}`,
      // the page's content is HTML already: markdown's output, or what was built above
      // the reading area: the content, and after it one folded place for what plugins list as no
      // longer on the page (GONE), each its own section in it
      html: html`${nav}
        <div class="wp-body"><main id="wp-main">${raw(out.html)}</main>${GONE}</div>`,
      // the client mounts `islands` and links `styles`
      data: { islands, styles: ownStyle ? [...styles, ownStyle] : styles, mtime: page.mtime },
      problems: out.problems ?? [],
    }
  }
}

/** The menu's groups, in order: what an agent writing a page is trying to do. */
const GROUPS: [BlockGroup, string][] = [
  ['ask', 'Ask: get something back from the reader'],
  ['act', 'Act: do something now, at the press of a button'],
  ['show', 'Show: put something in front of the reader'],
  ['arrange', 'Arrange: several things, or one out of the way'],
  ['mark', 'Mark: how something stands, or how much it counts'],
]

/**
 * What `workpad docs` prints first: how pages are written, then the menu: a line per block that
 * has one (Block.menu), under what it is for. How to write each is in its plugin's docs.
 */
export function createDocs(blocks: () => ResolvedBlocks) {
  return function docs(_ctx: RenderContext) {
    const all = [...blocks().blocks.values()].filter(t => t.menu)
    const width = Math.max(0, ...all.map(t => t.name.length)) + 3
    const groups = GROUPS.map(([group, title]) => {
      const lines = all.filter(t => t.menu!.group === group).map(t => `  ${t.name.padEnd(width)}${t.menu!.summary}`)
      return lines.length ? `${title}\n${lines.join('\n')}` : ''
    }).filter(Boolean)
    return `# Pads

A pad is markdown, with GFM tables. Raw HTML shows as the text it is: write a block instead (\`:::details\`, \`:::form\`, \`::image\`), and HTML meant to run as a \`:::iframe\` sketch; \`workpad check\` names what to write. Links go to http(s), mailto or this server's addresses. Blocks: \`:::name\` around content, \`::name\` on a line, \`:name\` inside a line, and code fences (\`\`\`\` \`\`\`name \`\`\`\`). What the reader answers comes back as events: through your session's channel once \`workpad agent ping\` confirmed it (once a session), else with \`workpad listen\`. A block nobody brings renders its content, so a typo never breaks a pad.

\`\`\`\`text
${groups.join('\n\n')}
\`\`\`\`

Examples: a pad per job an agent has (ask, compare, progress, review, explain, discuss, act), each written for real work, a line before each block on why that one. Read the one for your job before writing a pad: \`examples/.workpad/pads/<job>.md\` in workpad's repository, https://github.com/bigmistqke/workpad/tree/main/examples.
`
  }
}
