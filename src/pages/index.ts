/**
 * Turns a stored markdown page into what the reader sees, with the blocks the plugins bring.
 *
 * Markdown pages: how the core turns a stored page into what the reader sees, with the blocks the
 * project's plugins bring (`:::name`, `::name`, `:name`, ```` ```name ````). The loader makes one per
 * loaded config (see loader.ts); the server renders with it.
 */
import { resolveBlocks, type BlockEntry } from './blocks.ts'
import {
  createAgentMessageRender,
  createBlocksRender,
  createDocs,
  createMessageRender,
  createRender,
  createTitleBadges,
} from './render.ts'
import { chatNames, pageAsks, type BlockContextAdds, type Island, type PageAsks } from './markdown.ts'
import { versionsOf } from '../set.ts'
import type { PageSource, RenderContext, Rendered, StoredPage } from '../define.ts'
import type { MarkdownReading, Plugin, TextLink } from '../define.ts'

export interface PagesOptions {
  /** the blocks of the project's plugins, in plugin order */
  blocks: BlockEntry[]
  /** the project's stylesheet, linked on every page after the others */
  style?: URL | string
  /** the plugins' stylesheets, linked on every page (but a build's, for a plugin it skips) */
  styles?: { plugin: string; file: URL | string }[]
  /** the plugins' text links (Plugin.links), each asked once per project folder */
  links?: ((ctx: { dir: string }) => TextLink[])[]
  /** the plugins that compose themselves around blocks (Plugin.compose), by name */
  composers?: Map<string, NonNullable<Plugin['compose']>>
  /** what the plugins add to every block's context (Plugin.context), by name */
  context?: BlockContextAdds
  /** what the plugins add at the end of a page (Plugin.end), in plugin order */
  ends?: ((page: PageSource, read: MarkdownReading) => string | null)[]
}

/** How the core renders pages for one loaded config. */
export interface Pages {
  /** a stored page as HTML, with its title, head additions and the data its browser part needs */
  render(page: StoredPage, ctx: RenderContext): Promise<Rendered>
  /** how pages are written, and which blocks the plugins bring: what `workpad docs` prints first */
  docs(ctx: RenderContext): string
  /**
   * What a page asks, with what the plugins add at its end: its questions (its named forms, whose
   * answers are events of their name), its chats (one under every form, and the chat blocks) and
   * what each of its `:::form`s asks (its question, options and buttons). One parse for all three.
   * With the versions of its top-level blocks (src/set.ts versionsOf), as the page marks them.
   */
  asks(page: PageSource): PageAsks & { versions: string[] }
  /** a message's markdown (a comment, a chat message) as HTML, and the stylesheets it needs */
  message(text: string, ctx: RenderContext): Promise<{ html: string; styles: string[] }>
  /**
   * An agent's chat message as a small page: every block, as on the page, its forms named in its
   * chat (`<chat>/<name>`, the unnamed numbered from `first`), its islands' ids starting with
   * `prefix`. With the islands to mount and the stylesheets it needs.
   */
  agentMessage(
    text: string,
    ctx: RenderContext,
    where: { page: string; file: string; chat: string; first: number; prefix: string },
  ): Promise<{ html: string; islands: Record<string, Island>; styles: string[] }>
  /**
   * Markdown a plugin's client asks for (Api.blocks), as on the page `where.page`: every block, its
   * islands' ids starting with `prefix`. With the islands to mount, the stylesheets it needs, and
   * what is wrong in it, as a page's render says (Rendered.problems).
   */
  blocks(
    text: string,
    ctx: RenderContext,
    where: { page: string; file: string; prefix: string },
  ): Promise<{ html: string; islands: Record<string, Island>; styles: string[]; problems: string[] }>
  /**
   * The badges of a page's first heading (`heading`: what follows its `#`) as HTML, as the page
   * draws them: what the overview shows after the page's title. Empty without one.
   */
  titleBadges(heading: string, where: { page: string; file: string }): Promise<string>
}

export function createPages(options: PagesOptions): Pages {
  const resolved = resolveBlocks(options.blocks)
  const blocks = () => resolved
  const render = createRender(blocks, options.style, options.styles ?? [], options.links ?? [], options.composers, options.context)
  // a page with what the plugins add at its end (Plugin.end), as if written there
  const ended = (page: PageSource): PageSource => {
    const added = (options.ends ?? []).map(end => end(page, { chatNames })).filter(Boolean)
    return added.length ? { ...page, body: `${page.body.trimEnd()}\n\n${added.join('\n\n')}\n` } : page
  }
  return {
    render: (page, ctx) => render(page.kind === 'page' ? ended(page) : page, ctx),
    message: createMessageRender(blocks, options.links ?? []),
    agentMessage: createAgentMessageRender(blocks, options.links ?? [], options.composers, options.context),
    blocks: createBlocksRender(blocks, options.links ?? [], options.composers, options.context),
    docs: createDocs(blocks),
    titleBadges: createTitleBadges(blocks),
    asks: page => {
      const body = ended(page).body
      return { ...pageAsks(body), versions: versionsOf(body).filter((v): v is string => !!v) }
    },
  }
}
