// A page on the server: a stored page → the HTML the reader sees. Markdown goes through remark with
// directives and fences handed to the plugins' blocks (markdown.ts); repository files show as highlighted
// code, folders as listings with their README on top; around all of it goes the page's frame.
// What the page draws itself is built with `html` (../html.ts), which escapes every value.
import { fileFilter } from '../files.ts'
import { FRONTMATTER } from '../site.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { renderMarkdown, type Island, type MdNode } from './markdown.ts'
import { html, raw, type Html } from '../html.ts'
import { INBOX_ICON, awaitingLabel } from '../icons.ts'
import type { BlockGroup, Plugin, RenderContext, Rendered, StoredPage, TextLink } from '../define.ts'
import type { ResolvedBlock, ResolvedBlocks } from './blocks.ts'
import { ACTIVE_FOR, byProject, byState, total, withoutPages, type Card, type ProjectColumn, type Waiting } from './board.ts'

type PagesPage = Extract<StoredPage, { kind: 'pages' }>
type FolderPage = Extract<StoredPage, { kind: 'folder' }>
interface Content {
  html: string | Html
  title?: string | null
  islands: Record<string, Island>
  styles: string[]
  problems?: string[]
}

const BASE_CSS = new URL('../client/page/base.css', import.meta.url)

// before the stylesheets, so the page never flashes the wrong theme, nor the shared server's
// overview the wrong columns (client/page/board.ts). A plain string, not part of an
// `html` template: the bundler writes `</script` in strings as `<\/script`, which in a tagged
// template would change the raw text the tag gets, so it rewrites the template into a helper call
const THEME_SCRIPT = raw(
  `<script>try{const t=localStorage.getItem('wb-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;const b=new URLSearchParams(location.search).get('columns')||localStorage.getItem('wb-board');if(b==='project')document.documentElement.dataset.wbBoard=b}catch{}</script>`,
)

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

/** Frontmatter is the core's; the page starts after it (a page's own is cut off by the site: PageSource.body). */
const body = (source: string) => source.replace(FRONTMATTER, '')

/** A page's title: its first heading, else its name. */
export function titleOf(file: string, fallback: string) {
  try {
    const h1 = /^#\s+(.+)$/m.exec(body(fs.readFileSync(file, 'utf8')))
    return h1 ? h1[1].replace(/[*_`]/g, '') : fallback
  } catch {
    return fallback
  }
}

function crumbs(id: string, name: string, base: string, entry?: RenderContext['entry']) {
  const parts = id ? id.split('/') : []
  // under a shared server, the overview of every project comes first, by its own name
  const above = entry ? html`<a href="/">whiteboard</a> / ` : ''
  return html`${above}<a href="${base}/">${name}</a
    >${parts.map((p, i) => html` / <a href="${base}/${parts.slice(0, i + 1).join('/')}">${p}</a>`)}`
}

const time = (ts: number) => html`<time data-ts="${ts}"></time>`

function pageList(pages: PagesPage['pages'], base: string) {
  return html`<ul class="wb-index">
    ${pages.map(
      p =>
        html`<li>
          <a href="${base}/${p.id}">${titleOf(p.file, path.basename(p.id))}</a>${
            p.awaiting > 0 &&
            html` <a
              class="wb-awaiting"
              href="${base}/${p.id}#wb-waiting"
              title="${awaitingLabel(p.awaiting)}"
              aria-label="${awaitingLabel(p.awaiting)}"
              >${raw(INBOX_ICON)}${p.awaiting}</a
            >`
          }
          <span class="wb-meta"
            ><code>${p.id}</code> · edited
            ${time(p.mtime)}${p.lastEvent && html` · last submit ${time(Date.parse(p.lastEvent))}`}</span
          >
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

const SKIP = new Set(['node_modules', '.git', '.whiteboard', 'dist', 'build'])
const MARKDOWN = /\.(md|markdown)$/i

/**
 * Every markdown file in the project, which renders as a page: the top folder's first,
 * then by path. In a git repository, the files git knows (tracked, or new and not ignored), so
 * built copies and dependencies stay out; elsewhere a walk that skips the usual build and
 * dependency folders. The project's own pages (.whiteboard/) are listed apart.
 */
function documentsIn(dir: string, shows: (rel: string) => boolean = rel => fileFilter().shows(rel)) {
  let files: string[]
  try {
    files = execFileSync(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '--', ':(icase)*.md', ':(icase)*.markdown'],
      { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .split('\n')
      .filter(f => f && !f.startsWith('.whiteboard/') && fs.existsSync(path.join(dir, f)))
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
        if (e.isDirectory()) {
          if (!SKIP.has(e.name) && !e.name.startsWith('.')) walk(path.posix.join(rel, e.name))
        } else if (MARKDOWN.test(e.name)) files.push(path.posix.join(rel, e.name))
      }
    }
    walk('')
  }
  const depth = (f: string) => f.split('/').length
  // what the config's `files` leaves out isn't listed (src/files.ts)
  return [...new Set(files)].filter(shows).toSorted((a, b) => depth(a) - depth(b) || a.localeCompare(b))
}

/**
 * The overview's list of the project's documents: each by its title, linked to its rendered page,
 * with when its file last changed. The list can be sorted in the browser (sort.ts): by folder (as
 * written here), by when last updated, or by title; each row carries what it is sorted by.
 */
function documentList(ctx: RenderContext) {
  return documentsOf(ctx.project.dir, ctx.base ?? '', ctx.urlFor, false, ctx.project.shows)
}

/**
 * A project's documents by the folder they are in, each folder a fold with how many it holds, the
 * top folder's own documents first: the shared server's overview, where a repository's many
 * documents would otherwise be one long list. A folder holding only one folder is shown as one
 * (`docs/adr/`), so the tree is no deeper than what tells folders apart.
 */
function documentTree(
  files: string[],
  dir: string,
  base: string,
  urlFor: (abs: string) => string | null,
  open = false,
) {
  interface Folder {
    files: string[]
    folders: Map<string, Folder>
    count: number
  }
  const root: Folder = { files: [], folders: new Map(), count: 0 }
  for (const f of files) {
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
    const title = titleOf(abs, name)
    let mtime = 0
    try {
      mtime = fs.statSync(abs).mtimeMs
    } catch {
      /* gone meanwhile */
    }
    return html`<li>
      <a href="${urlFor(abs) ?? `${base}/-/${f}`}">${title}</a>
      <span class="wb-meta">${title !== name && html`<code>${name}</code> · `}edited ${time(mtime)}</span>
    </li>`
  }
  const folder = (name: string, f: Folder): Html => {
    // a folder with only one folder in it is shown as one
    while (!f.files.length && f.folders.size === 1) {
      const [inner, next] = [...f.folders][0]!
      name = `${name}/${inner}`
      f = next
    }
    return html`<details class="wb-folder">
      <summary>${name}/ <span class="wb-meta">${f.count}</span></summary>
      ${contents(f)}
    </details>`
  }
  const contents = (f: Folder): Html =>
    html`${
      f.files.length > 0 &&
      html`<ul class="wb-index">
        ${f.files.map(row)}
      </ul>`
    }${[...f.folders].toSorted(([a], [b]) => a.localeCompare(b)).map(([name, sub]) => folder(name, sub))}`
  return html`<details class="wb-documents wb-folded-documents"${raw(open ? ' open' : '')}>
    <summary>Files <span class="wb-meta">${files.length}</span></summary>
    ${contents(root)}
  </details>`
}

/**
 * A project's documents, as its overview lists them: from its folder, linked where it serves them.
 * `folded`: in a fold that says how many (the shared server's overview, where each project has them).
 */
function documentsOf(
  dir: string,
  base: string,
  urlFor: (abs: string) => string | null,
  folded = false,
  shows?: (rel: string) => boolean,
  open = false,
) {
  const files = documentsIn(dir, shows)
  if (!files.length) return ''
  const ctx = { project: { dir }, base, urlFor }
  const rows = files.map((f, i) => {
    const abs = path.join(ctx.project.dir, f)
    // a file without a heading goes by its name, and the line under it says the folder it is in
    const name = path.posix.basename(f)
    const title = titleOf(abs, name)
    const where = title === name ? path.posix.dirname(f) : f
    let mtime = 0
    try {
      mtime = fs.statSync(abs).mtimeMs
    } catch {
      /* gone meanwhile */
    }
    return html`<li data-order="${i}" data-updated="${mtime}" data-title="${title.toLowerCase()}">
      <a href="${ctx.urlFor(abs) ?? `${ctx.base ?? ''}/-/${f}`}">${title}</a>
      <span class="wb-meta"
        >${where !== '.' && html`<code>${where === f ? f : `${where}/`}</code> · `}edited ${time(mtime)}</span
      >
    </li>`
  })
  if (folded) return documentTree(files, dir, base, urlFor, open)
  // in a section, so the heading isn't numbered like the page's own sections
  return html`<section class="wb-documents">
    <div class="wb-list-head">
      <h2>Documents</h2>
      <label class="wb-sort"
        >sort
        <select data-wb-sort="documents" aria-label="Sort the documents">
          <option value="order">by folder</option>
          <option value="updated">last updated</option>
          <option value="title">by title</option>
        </select></label
      >
    </div>
    <ul class="wb-index">
      ${rows}
    </ul>
  </section>`
}

type BoardProject = NonNullable<PagesPage['projects']>[number]

/** What waits on a page or a project, as small badges; nothing when nothing waits. */
function counts(w: Waiting, href: string | null) {
  const badge = (kind: string, n: number, text: string, title: string) =>
    n > 0 &&
    (href
      ? html`<a class="wb-count wb-count-${kind}" href="${href}" title="${title}">${n} ${text}</a>`
      : html`<span class="wb-count wb-count-${kind}" title="${title}">${n} ${text}</span>`)
  if (!total(w)) return ''
  return html`<span class="wb-counts"
    >${badge('open', w.open, 'open', w.open === 1 ? '1 question waiting for you' : `${w.open} questions waiting for you`)}${badge(
      'unread',
      w.unread,
      'unread',
      w.unread === 1 ? '1 message you haven’t read' : `${w.unread} messages you haven’t read`,
    )}${badge(
      'unreceived',
      w.unreceived,
      'not received',
      w.unreceived === 1 ? '1 answer no agent received' : `${w.unreceived} answers no agent received`,
    )}</span
  >`
}

/** A page on the board: its title, what waits on it, and (in a column of states) its project. */
function card(c: Card<BoardProject>, withProject: boolean) {
  return html`<li class="wb-board-card${total(c.waiting) > 0 ? ' wb-board-waits' : ''}">
    <a class="wb-board-title" href="${c.page.url}">${c.page.title}</a>
    ${counts(c.waiting, `${c.page.url}#wb-waiting`)}
    ${withProject && html`<span class="wb-board-project">${c.project.label}</span>`}
    <span class="wb-meta wb-board-when">edited ${time(c.page.mtime)}</span>
  </li>`
}

function cards(list: Card<BoardProject>[], withProject: boolean) {
  return list.length
    ? html`<ul class="wb-board-cards">
        ${list.map(c => card(c, withProject))}
      </ul>`
    : html`<p class="wb-meta wb-board-none">Nothing here.</p>`
}

const pagesCount = (n: number) => (n === 1 ? '1 page' : `${n} pages`)

/** The projects without pages, folded into one column at the end. */
function emptyColumn(projects: BoardProject[]) {
  if (!projects.length) return ''
  return html`<details class="wb-board-column wb-board-empty">
    <summary>${projects.length} without pages</summary>
    <ul>
      ${projects.map(p => html`<li><a href="${p.base}/" title="${p.error ?? p.dir}">${p.label}</a></li>`)}
    </ul>
  </details>`
}

/**
 * The shared server's overview: its projects' pages as columns you scroll sideways, a column per
 * state (what waits for you, what changed lately, the rest) or a column per project; the reader
 * switches between them (board.ts in the page), both are here. Projects without pages are folded
 * at the end of either.
 */
function board(projects: BoardProject[], now: number) {
  const states = byState(projects, now)
  // of the projects without pages, those with documents to read get a column of their own in the
  // per-project view (a worktree's README and docs), and only the truly empty fold at the end
  const docsOf = new Map(withoutPages(projects).map(p => [p, p.files ? documentsIn(p.dir).length : 0]))
  const empty = withoutPages(projects)
  const withDocs = [...docsOf].filter(([, n]) => n > 0).map(([p]) => p)
  const bare = empty.filter(p => !docsOf.get(p))
  const hours = ACTIVE_FOR / 3_600_000
  const stateColumn = (key: keyof typeof states, title: string, note: string) =>
    html`<section class="wb-board-column wb-board-${key}${key === 'waiting' && states.waiting.length ? ' wb-board-waits' : ''}">
      <header class="wb-board-head">
        <h2>${title}</h2>
        <span class="wb-meta">${pagesCount(states[key].length)}${note && ` · ${note}`}</span>
      </header>
      ${cards(states[key], true)}
    </section>`
  const projectColumn = (col: ProjectColumn<BoardProject>) => {
    const p = col.project
    return html`<section class="wb-board-column${total(col.waiting) > 0 ? ' wb-board-waits' : ''}">
      <header class="wb-board-head" title="${p.dir.replace(os.homedir(), '~')}">
        <h2>${p.label}</h2>
        <span class="wb-meta">edited ${time(p.active)} · ${pagesCount(col.cards.length)}</span>
        ${counts(col.waiting, null)}
      </header>
      ${cards(col.cards, false)} ${p.files && documentsOf(p.dir, p.base, () => null, true)}
    </section>`
  }
  // a project with documents and no pages: its column holds its files, open
  const docsColumn = (p: BoardProject) =>
    html`<section class="wb-board-column wb-board-docs">
      <header class="wb-board-head" title="${p.dir.replace(os.homedir(), '~')}">
        <h2><a href="${p.base}/">${p.label}</a></h2>
        <span class="wb-meta">no pages · ${docsOf.get(p)} file${docsOf.get(p) === 1 ? '' : 's'}</span>
      </header>
      ${documentsOf(p.dir, p.base, () => null, true, undefined, true)}
    </section>`
  return html`<div class="wb-board-bar">
      <div class="wb-board-switch" role="group" aria-label="Columns">
        <button type="button" data-wb-board="state">By state</button
        ><button type="button" data-wb-board="project">By project</button>
      </div>
      <input
        type="search"
        class="wb-board-search"
        placeholder="Search pages, projects, files  /"
        aria-label="Search the overview"
        autocomplete="off"
        spellcheck="false"
      />
    </div>
    <p class="wb-board-nomatch" hidden>Nothing here matches.</p>
    <div class="wb-board" data-board="state">
      ${stateColumn('waiting', 'Waiting for you', '')}
      ${stateColumn('active', 'Active', `changed in the last ${hours} hours`)}
      ${stateColumn('quiet', 'Quiet', '')} ${emptyColumn(empty)}
    </div>
    <div class="wb-board" data-board="project">
      ${byProject(projects).map(projectColumn)} ${withDocs.map(docsColumn)} ${emptyColumn(bare)}
    </div>`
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
 * A message (a comment, a chat message) as HTML: markdown as on a page, but its raw HTML as text and
 * its directives as written. Code fences go to the code block, so `styles` are what it needs linked.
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
      textLinks: textLinks(ctx.project.dir),
      composers,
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
      textLinks: textLinks(ctx.project.dir),
      composers,
      prefix: where.prefix,
    })
    return { html: String(out.html), islands: served(out.islands, ctx), styles: out.styles.map(s => ctx.asset(s)) }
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
  style: null,
  source: 'build',
})

export function createRender(
  blocks: () => ResolvedBlocks,
  style?: URL | string,
  pluginStyles: { plugin: string; file: URL | string }[] = [],
  links: ((ctx: { dir: string }) => TextLink[])[] = [],
  composers: Map<string, NonNullable<Plugin['compose']>> = new Map(),
) {
  const textLinks = textLinksOf(links)
  const STYLE = stylePath(style)
  const PLUGIN_STYLES = pluginStyles
    .map(s => ({ plugin: s.plugin, file: stylePath(s.file) }))
    .filter((s): s is { plugin: string; file: string } => !!s.file)
  /** `content`: the markdown without its frontmatter. */
  async function markdown(content: string, page: string, file: string, ctx: RenderContext) {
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
      textLinks: textLinks(ctx.project.dir),
      // a build leaves out a skipped plugin's composing too: the block as it is
      composers: skip
        ? new Map(
            [...composers].map(([name, compose]) =>
              skip.has(name) ? [name, ({ children }: { children: unknown }) => String(children)] : [name, compose],
            ),
          )
        : composers,
    })
  }

  async function content(page: StoredPage, ctx: RenderContext): Promise<Content> {
    const { project } = ctx
    switch (page.kind) {
      case 'page':
        return markdown(page.body, page.id, page.file, ctx)
      case 'pages': {
        // the shared server's overview: every project's pages as columns side by side
        if (page.projects) {
          const view = html`<h1>${project.name}</h1>
            ${board(page.projects, Date.now())} ${page.note && html`<p class="wb-meta">${page.note}</p>`}`
          return { html: view, title: project.name, islands: {}, styles: [] }
        }
        const list = page.pages.length
          ? pageList(page.pages, ctx.base ?? '')
          : html`<p class="wb-meta">No pages yet.</p>`
        const view = page.id
          ? html`<h1>${page.id}</h1>
              ${list}
              <p class="wb-meta">${page.file}</p>`
          : html`<h1>${project.name}</h1>
              ${list}${project.files && documentList(ctx)}
              <p class="wb-meta">
                <code>${project.dir}</code>${project.files && html` · <a href="${ctx.base ?? ''}/-/">files</a>`} ·
                <a href="${ctx.base ?? ''}/_/docs">how to write pages</a>
              </p>`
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
          <ul class="wb-files">
            ${rel && html`<li><a href="../">../</a></li>`}${rows}
          </ul>
          <p class="wb-meta">${page.file} · <code>${page.id}</code></p>`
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
        })
        const view = html`<h1 class="wb-code-title wb-wide">${page.id.slice(2)}</h1>
          <div class="wb-code wb-wide">${raw(out.html)}</div>`
        return { html: view, title: path.basename(page.file), islands: out.islands, styles: out.styles }
      }
    }
  }

  return async function render(page: StoredPage, ctx: RenderContext): Promise<Rendered> {
    let out: Content
    try {
      out = await content(page, ctx)
    } catch (err) {
      // blocks that do not resolve (a bad block in a plugin)
      out = { html: html`<pre class="wb-error">${(err as Error).message}</pre>`, islands: {}, styles: [] }
    }
    const islands = Object.fromEntries(
      Object.entries(out.islands).map(([id, island]) => [id, { ...island, client: ctx.asset(island.client) }]),
    )
    const styles = out.styles.map(s => ctx.asset(s))
    // a built page: the project's name and the theme; nothing of the server's (crumbs into its
    // folders, when it was updated, whether it is live)
    const nav =
      ctx.live === false
        ? html`<nav class="wb-nav">
            <span>${ctx.project.name}</span><span data-wb-slot="header"></span
            ><button
              type="button"
              class="wb-theme"
              title="Theme: follow the system, light or dark"
              aria-label="Theme"
            ></button>
          </nav>`
        : html`<nav class="wb-nav">
            <span>${crumbs(page.id, ctx.entry?.label || ctx.project.name, ctx.base ?? '', ctx.entry)}</span
            >${page.mtime != null && html`<span class="wb-meta">updated <time id="wb-updated" data-ts="${page.mtime}"></time></span>`}<span
              data-wb-slot="header"
            ></span
            ><button
              type="button"
              class="wb-theme"
              title="Theme: follow the system, light or dark"
              aria-label="Theme"
            ></button
            ><span class="wb-live" role="img" title="Connecting…" aria-label="Connecting…"></span>
          </nav>`
    // the page's own, the plugins' (every page), the blocks' on this page, then the project's
    const links = [
      ctx.asset(BASE_CSS),
      ...PLUGIN_STYLES.filter(s => !ctx.skip?.has(s.plugin)).map(s => ctx.asset(s.file)),
      ...styles,
      ...(STYLE ? [ctx.asset(STYLE)] : []),
    ]
    return {
      title: out.title || page.id || ctx.project.name,
      head: html`${THEME_SCRIPT} ${links.map(href => html`<link rel="stylesheet" href="${href}" />`)}`,
      // the page's content is HTML already: markdown's output, or what was built above
      // the reading area: the content, and what the browser lists after it (chats and comments no
      // longer on the page), which go in it as the content's siblings
      html: html`${nav}
        <div class="wb-body"><main id="wb-main">${raw(out.html)}</main></div>`,
      // the client mounts `islands` and links `styles`
      data: { islands, styles, mtime: page.mtime },
      problems: out.problems ?? [],
    }
  }
}

/** The menu's groups, in order: what an agent writing a page is trying to do. */
const GROUPS: [BlockGroup, string][] = [
  ['ask', 'Ask: get something back from the reader'],
  ['show', 'Show: put something in front of the reader'],
  ['arrange', 'Arrange: several things, or one out of the way'],
  ['mark', 'Mark: how something stands, or how much it counts'],
]

/**
 * What `whiteboard docs` prints first: how pages are written, then the menu: a line per block that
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
    return `# Pages

A page is markdown: GFM tables, \`<details>\`, raw HTML and a hand-written \`<form name="…">\` work as they are. Blocks: \`:::name\` around content, \`::name\` on a line, \`:name\` inside a line, and code fences (\`\`\`\` \`\`\`name \`\`\`\`). What the reader answers comes back as events: through your session's channel once \`whiteboard agent ping\` confirmed it (once a session), else with \`whiteboard listen\`. A block nobody brings renders its content, so a typo never breaks a page.

\`\`\`\`text
${groups.join('\n\n')}
\`\`\`\`
`
  }
}
