// The blocks of a project's plugins, checked and resolved into what the markdown engine uses.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Html } from '../html.ts'
import type { Block, BlockGroup } from '../define.ts'
import { inPublic } from '../public.ts'

/** A block as the plugins bring it: its name, and the plugin it comes from. */
/** A block of a plugin, with the plugin's public folder, where its files are. */
export interface BlockEntry {
  name: string
  block: Block<any>
  plugin: string
  public: string
}

const NAME = /^[\w-]+$/

/** A block as the engine uses it: checked, with its files as absolute paths. */
export interface ResolvedBlock {
  name: string
  /** the block for code in general (`fence: 'any'`) */
  code: boolean
  /** it renders the code fences of its name (`fence: true`, `'any'` or `'attr'`) */
  fences: boolean
  /** it renders a fence of any language that names it as a bare attribute (`fence: 'attr'`: ```` ```js live ````) */
  flag: boolean
  /** it renders `> [!TYPE]` alerts, and is no directive (Block.alert) */
  alerts: boolean
  /** the attributes it reads, when it says (Block.attrs) */
  attrs: string[] | null
  /** its line on the docs menu (Block.menu) */
  menu: { group: BlockGroup; summary: string } | null
  props: ((ctx: any) => unknown) | null
  html: ((ctx: any) => string | Html | null | Promise<string | Html | null>) | null
  /** what it shows on its own, for the ↗ of a window around it (Block.open) */
  open: ((ctx: any) => string | null) | null
  client: string | null
  /** its island is quiet: not the page's news (Block.quiet) */
  quiet: boolean
  style: string | null
  /** the plugin it comes from */
  source: string
}

export interface ResolvedBlocks {
  blocks: Map<string, ResolvedBlock>
  code: ResolvedBlock | null
  /** the block for `> [!TYPE]` alerts: the last with `alert: true` */
  alert: ResolvedBlock | null
}

const GROUPS: readonly BlockGroup[] = ['ask', 'act', 'show', 'arrange', 'mark']

/** A block's line on the docs menu, checked: a group of the five, and a summary. */
function menuOf(menu: unknown, where: string): { group: BlockGroup; summary: string } | null {
  if (menu == null) return null
  const m = menu as { group?: unknown; summary?: unknown }
  if (!GROUPS.includes(m.group as BlockGroup))
    throw new Error(`${where}: menu.group is ${JSON.stringify(m.group)}, one of ${GROUPS.join(', ')}`)
  if (typeof m.summary !== 'string' || !m.summary.trim()) throw new Error(`${where}: menu.summary is empty`)
  return { group: m.group as BlockGroup, summary: m.summary.trim() }
}

/** Check and resolve one block into what the engine uses: its files in its plugin's public folder. */
function normalize({ name, block: b, plugin, public: dir }: BlockEntry): ResolvedBlock {
  if (typeof b !== 'object' || !b) throw new Error(`plugin ${plugin}: block "${name}" is not an object`)
  if (!NAME.test(name))
    throw new Error(`plugin ${plugin}: block name ${JSON.stringify(name)}: use letters, digits, - and _`)
  const file = (ref: URL | string | undefined, field: string) =>
    ref == null ? null : inPublic(dir, ref, `plugin ${plugin}, block "${name}": ${field}`)
  const files = { client: file(b.client, 'client'), style: file(b.style, 'style') }
  for (const [field, file] of Object.entries(files))
    if (file && !fs.existsSync(file))
      throw new Error(`plugin ${plugin}, block "${name}": ${field} file not found: ${file}`)
  return {
    name,
    code: b.fence === 'any',
    fences: b.fence === true || b.fence === 'any' || b.fence === 'attr',
    flag: b.fence === 'attr',
    alerts: b.alert === true,
    attrs: Array.isArray(b.attrs) ? b.attrs.map(String) : null,
    menu: menuOf(b.menu, `plugin ${plugin}, block "${name}"`),
    props: typeof b.props === 'function' ? b.props.bind(b) : null,
    html: typeof b.html === 'function' ? b.html.bind(b) : null,
    open: typeof b.open === 'function' ? b.open.bind(b) : null,
    quiet: b.quiet === true,
    ...files,
    source: plugin,
  }
}

/**
 * Resolve the plugins' blocks. A block name is one plugin's: two plugins bringing the same block is
 * an error. `code` is the block for code fences no block claims by name: the last one with
 * `fence: 'any'`.
 */
export function resolveBlocks(entries: BlockEntry[]): ResolvedBlocks {
  const blocks = new Map<string, ResolvedBlock>()
  for (const entry of entries) {
    const n = normalize(entry)
    const other = blocks.get(n.name)
    if (other) throw new Error(`block "${n.name}" comes from two plugins: ${other.source} and ${n.source}`)
    blocks.set(n.name, n)
  }
  return {
    blocks,
    code: [...blocks.values()].findLast(t => t.code) ?? null,
    alert: [...blocks.values()].findLast(t => t.alerts) ?? null,
  }
}
