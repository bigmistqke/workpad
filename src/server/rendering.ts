/**
 * Renders stored pages with the plugins' blocks, and makes the project's status from them.
 *
 * Rendering: a stored page rendered as markdown with the plugins' blocks (or as raw text when the
 * config fails to load), what each page asks (its questions, title, labels: kept while its file and
 * the config stay as they are), and the project's status made from them (status.ts).
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import type { AttentionItem, Listener, PadStatus, PadsSource, Rendered, StoredPad, WpEvent } from '../define.ts'
import { chatNew, CHAT_NEW, DOCUMENT, forAgent, readEvents } from '../events.ts'
import type { FormDetail } from '../pages/markdown.ts'
import { chatForms, headingTitle } from '../pages/markdown.ts'
import { headingIn } from '../pages/render.ts'
import { html } from '../html.ts'
import type { LoadedConfig } from '../loader.ts'
import type { Render } from '../document.ts'
import { failure } from '../routes.ts'
import { inside, labelsOf, pageSource, type ServedSite } from '../site.ts'
import { awaiting, firstAnchors, isAgentMessage, projectStatus, type ProjectStatus } from '../status.ts'
import type { FileFilter } from '../files.ts'
import type { ServerContext } from './context.ts'

export interface RenderingDeps {
  /** the entry of a server of the root the project is in, and how the project is known in it */
  entry?: string
  label?: string
  /** whether it serves its files, and which (watching.ts) */
  files(): boolean | null
  filter(): FileFilter
  /** the address a file the browser loads is served at (browser-files.ts) */
  asset(ref: string | URL): string
  /** the stored pages (site.ts) */
  site: ServedSite
  /** who listens on `page` (null: anywhere), each with its agent's name (listening.ts) */
  listenersFor(page: string | null): Listener[]
}

export function createRendering({ project, base, projectName, config }: ServerContext, deps: RenderingDeps) {
  const { entry, label, site } = deps


  /** A config that failed to load: the page as stored, as text, under the error. */
  function rawRender(page: StoredPad): Rendered {
    const list = (items: [string, string][]) =>
      html`<ul>
        ${items.map(([href, text]) => html`<li><a href="${href}">${text}</a></li>`)}
      </ul>`
    if (page.kind === 'pads') return { html: list(page.pads.map(p => [`${base}/${p.id}`, p.id])) }
    if (page.kind === 'folder') {
      return {
        html: list(
          page.entries.map(
            e => [encodeURIComponent(e.name) + (e.dir ? '/' : ''), e.name + (e.dir ? '/' : '')] as [string, string],
          ),
        ),
      }
    }
    return { html: html`<pre>${page.source}</pre>` }
  }

  const context = () => ({
    project: {
      name: projectName(),
      dir: project.dir,
      files: !!deps.files(),
      shows: (rel: string) => deps.filter().shows(rel),
      mayHold: (rel: string) => deps.filter().mayHold(rel),
    },
    asset: deps.asset,
    urlFor: site.urlFor,
    base,
    ...(entry && { server: { name: entry, label } }),
  })

  /** Render a stored page as markdown, with the plugins' blocks, and anything the reader should be told. */
  async function render(page: StoredPad): Promise<Render> {
    const { pages, errors } = await config()
    const notices = errors.map(e => `config: ${(e as Error).message}`)
    if (page.kind === 'pad' && page.frontmatterError) notices.push(`frontmatter: ${page.frontmatterError}`)
    let out: Rendered
    let rendered = !!pages
    try {
      out = pages ? await pages.render(page, context()) : rawRender(page)
    } catch (err) {
      console.error('render:', err)
      notices.push(`the pad failed to render: ${(err as Error).message}`)
      out = rawRender(page)
      rendered = false
    }
    // what is wrong on the page (Rendered.problems): told above it, as a config error is
    for (const p of out.problems ?? []) notices.push(p)
    // a chat its markdown draws, rendered for the first time: its birth in the log (chat-new.ts), once.
    // Only a page on disk (`mtime`), not a source rendered before it is written nor the page that
    // says a page isn't there. Its chats from what is kept of its file (questionsOf), not parsed again
    if (rendered && pages && page.kind === 'pad' && page.mtime != null) {
      try {
        chatNew(project.eventsFile, page.id, questionsOf(pages, page.id, page.file).chats ?? [], DOCUMENT)
      } catch (err) {
        console.error('chat:new:', err)
      }
    }
    // HTML built with `html`: from here on it is a string, for the shell and for /api/wp/render's JSON alike
    const strings = { ...out, html: String(out.html ?? ''), ...(out.head != null ? { head: String(out.head) } : {}) }
    return { page: rendered, out: strings, notices }
  }

  /**
   * The project's status (status.ts): the pages, below `only` when given, with their questions, the
   * log read once, and who listens. What `workpad status`, the hooks, the page lists and the log's
   * picked-up marks take.
   */
  // Each page's questions and title, kept while its file and the config stay as they are: parsing
  // every page's markdown on each ask was most of what a status cost. All of it is dropped when the
  // config loads afresh (another renderer): what was kept was made by the old one.
  let askedOf: unknown = null
  const asked = new Map<
    string,
    {
      file: string
      ino: number
      mtime: number
      size: number
      renderer: unknown
      title: string
      badges: Promise<string>
      labels: string[]
      asks: string[]
      chats?: string[]
      details: FormDetail[]
      versions: string[]
      born: number
    }
  >()
  function questionsOf(
    renderer: LoadedConfig['pages'],
    id: string,
    file: string,
  ): {
    title: string
    badges: Promise<string>
    labels: string[]
    asks: string[]
    chats?: string[]
    details: FormDetail[]
    versions?: string[]
    mtime?: number
    born?: number
  } {
    let stat: fs.Stats
    try {
      stat = fs.statSync(file)
    } catch {
      return { title: path.basename(id), badges: Promise.resolve(''), labels: [], asks: [], details: [] }
    }
    if (askedOf !== renderer) {
      asked.clear()
      askedOf = renderer
    }
    const kept = asked.get(id)
    if (
      kept &&
      kept.file === file &&
      kept.ino === stat.ino &&
      kept.mtime === stat.mtimeMs &&
      kept.size === stat.size &&
      kept.renderer === renderer
    )
      return kept
    let asks: string[] = []
    // its chats, the forms in whose agent messages are questions too; unknown (no config, or the
    // page failed to parse): none
    let chats: string[] | undefined
    // what each form asks, for the API
    let details: FormDetail[] = []
    // its blocks' versions: what the reader can have seen of it (status.ts)
    let versions: string[] = []
    // its labels, from its frontmatter (site.ts labelsOf): the overview's chips and columns
    let labels: string[] = []
    try {
      const source = pageSource(id, file)
      labels = labelsOf(source.frontmatter)
      const said = renderer?.asks(source)
      if (said) ({ questions: asks, chats, forms: details, versions } = said)
    } catch (err) {
      console.error('questions:', err)
    }
    // the title as text, and its badges as the page draws them (the overview shows them after it)
    const heading = headingIn(file)
    const badges = (heading && renderer?.titleBadges(heading, { page: id, file })) || Promise.resolve('')
    const now = {
      file,
      ino: stat.ino,
      mtime: stat.mtimeMs,
      size: stat.size,
      renderer,
      title: (heading && headingTitle(heading).text) || path.basename(id),
      badges: badges.catch(err => {
        console.error('title badges:', err)
        return ''
      }),
      labels,
      asks,
      chats,
      details,
      versions,
      // when the page was made: a file system without it says the change before
      born: stat.birthtimeMs || stat.mtimeMs,
    }
    asked.set(id, now)
    return now
  }

  async function snapshot(listed: PadsSource['pads'], events = readEvents(project.eventsFile)): Promise<ProjectStatus> {
    const { pages: renderer, handedOut, forReader, anchors, roles } = await config()
    // each page's messages, the log gone through once instead of once for every chat of every page
    const messages = new Map<string, WpEvent[]>()
    // and the chats a plugin opened on it (a task list's, a comment's thread: chat-new.ts), drawn by
    // the plugin rather than the page's markdown: theirs are the page's chats as much
    const opened = new Map<string, Set<string>>()
    for (const e of events) {
      if (e.type === CHAT_NEW && typeof e.data?.chat === 'string' && e.data.source !== DOCUMENT) {
        opened.set(e.pad, (opened.get(e.pad) ?? new Set()).add(e.data.chat))
        continue
      }
      if (!isAgentMessage(e)) continue
      const own = messages.get(e.pad)
      if (own) own.push(e)
      else messages.set(e.pad, [e])
    }
    const pages = await Promise.all(
      listed.map(async p => {
        const { badges, ...said } = questionsOf(renderer, p.id, p.file)
        const page = { id: p.id, file: p.file, ...said, badges: await badges }
        // the forms in the agent's messages in the page's chats are its questions too
        const chats = [...new Set([...(page.chats ?? []), ...(opened.get(p.id) ?? [])])]
        const askedIn = new Map(
          chats.flatMap(chat => chatForms(messages.get(p.id) ?? [], p.id, chat).map(f => [f.name, f.message.id] as const)),
        )
        const parked = page.details.filter(d => d.parked).map(d => d.name)
        return { ...page, chats: page.chats ? chats : undefined, asks: [...new Set([...page.asks, ...askedIn.keys()])], parked, askedIn }
      }),
    )
    return projectStatus({
      pages,
      events,
      listeners: deps.listenersFor,
      forAgent: forAgent(handedOut),
      forReader,
      anchors,
      roles,
    })
  }

  /**
   * What waits for the reader on page `id` (PadStatus.attention), and the last of the page's events
   * it was worked out from (`upTo`): a tab takes off what it did since itself (the runtime).
   */
  async function attention(id: string): Promise<{ items: AttentionItem[]; upTo: string | null }> {
    const events = readEvents(project.eventsFile)
    const listed = site.pages(events).filter(p => p.id === id || p.id === `${id}/index`)
    const p = listed.find(x => x.id === id) ?? listed[0]
    if (!p) return { items: [], upTo: null }
    const items = (await snapshot([p], events)).pages[0]?.attention ?? []
    return { items, upTo: events.findLast(e => e.pad === p.id)?.id ?? null }
  }

  /** Per page, below `only` when given: what `workpad status` and the hooks report (see snapshot). */
  async function status(only: string | null): Promise<PadStatus[]> {
    const events = readEvents(project.eventsFile)
    return (await snapshot(site.pages(events).filter(p => !only || p.id === only || p.id.startsWith(only + '/')), events)).pages
  }

  /** A list of pages, with when each was last answered and how much waits on it, from one status. */
  async function withStatus(pages: PadsSource['pads']): Promise<PadsSource['pads']> {
    const s = await snapshot(pages)
    pages.forEach((p, i) => {
      p.awaiting = awaiting(s.pages[i]!)
      const first = firstAnchors(s.pages[i]!)
      p.first = first.any
      p.firstView = first.views?.any
      p.lastEvent = s.lastAnswered(p.id)
    })
    return pages
  }

  /** Markdown a plugin's client puts in what it draws, rendered with every block as on page `id` (Core.blocks). */
  async function blocks(id: string, texts: string[]) {
    const { pages } = await config()
    if (!pages) return { html: texts.map(() => ''), islands: {}, styles: [], problems: texts.map(() => []) }
    // the page's file, which relative files resolve from: never one outside the project
    const file = id.startsWith('-/') ? inside(project.dir, id.slice(2)) : inside(project.pagesDir, `${id}.md`, project.dir)
    if (!file) throw failure(`no pad ${id}`, 400)
    const out = await Promise.all(
      texts.map(text => {
        // islands keyed by the text, so the same text asked again mounts the same way
        const prefix = `b${crypto.createHash('sha1').update(text).digest('hex').slice(0, 10)}-`
        return pages.blocks(text, context(), { page: id, file, prefix })
      }),
    )
    return {
      html: out.map(o => o.html),
      islands: Object.assign({}, ...out.map(o => o.islands)),
      styles: [...new Set(out.flatMap(o => o.styles))],
      problems: out.map(o => o.problems),
    }
  }

  return { context, render, questionsOf, snapshot, attention, status, withStatus, blocks }
}
