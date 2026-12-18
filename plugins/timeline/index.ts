/**
 * The timeline block: steps in order down a line, a dot per step, with room for full sentences.
 *
 * Timeline: steps in order down a line, a dot per step, each with room for full sentences: what was
 * done and what it showed. Its items are its steps (`:::item[Title]`), or the items of a markdown
 * list in it (a task list's `[x]` fills a step's dot; each such step's anchor is `#step:<its title's
 * slug>`, which the block commands and `workpad tick` take); headings in a step are its own. A `:when[…]`
 * in a step's label is when it happened, and in any heading too. A timeline inside a step, or a list
 * inside a list's item, is that step's sub steps, drawn a level in (style.css). Rendered on the
 * server; no script.
 */
import fs from 'node:fs'
import { definePlugin, html, raw, type DirectiveContext, type Item, type Plugin } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'

type Node = {
  type: string
  name?: string
  value?: string
  children?: Node[]
  /** a list item's box: true `[x]`, false `[ ]`, null without one */
  checked?: boolean | null
}

const text = (node: Node): string => node.value ?? (node.children ?? []).map(text).join('')

/** A when's text. Its `:59` in `19:59` parses as a directive named `59`: put it back as written. */
const whenText = (node: Node): string =>
  (node.children ?? [])
    .map(n => (n.type === 'textDirective' ? `:${n.name}${n.children?.length ? `[${text(n)}]` : ''}` : text(n)))
    .join('')

/** Takes a `:when[…]` out of a heading: its text, and the heading without it. */
export function when(title: Node[]): { when: string | null; title: Node[] } {
  const found = title.find(n => n.type === 'textDirective' && n.name === 'when')
  if (!found) return { when: null, title }
  const rest = title.filter(n => n !== found)
  // the space that separated it from the title
  const last = rest[rest.length - 1]
  if (last?.type === 'text' && last.value) last.value = last.value.trimEnd()
  const first = rest[0]
  if (first?.type === 'text' && first.value) first.value = first.value.trimStart()
  return { when: whenText(found).trim(), title: rest }
}

/**
 * A step (an item, DirectiveContext.items): when, title and body. Its label, as written, is its title,
 * a `:when` in it taken out. A form or a details that is an item is the step's body as it is, its
 * label its own title, never shown twice. A timeline in the body (its sub steps) renders as its own
 * block.
 */
async function renderStep(ctx: DirectiveContext, item: Item) {
  const label = item.block ? null : (item.label as Node[] | null)
  const split = label ? when(label) : { when: null, title: null }
  const title = split.title?.length ? await ctx.toHtml(split.title) : null
  return html`<li class="wp-tl-step">
    ${split.when && html`<time class="wp-tl-when">${split.when}</time>`}
    ${title?.trim() && html`<div class="wp-tl-title" data-wp-title>${raw(title)}</div>`}
    ${item.html.trim() && html`<div class="wp-tl-body">${raw(item.html)}</div>`}
  </li>`
}

/** `:when[…]` anywhere else, in any heading: shown above it (style.css), as in a step. */
export function renderWhen(ctx: DirectiveContext) {
  // its label as written: the node, since a `:59` in it is a directive of its own (whenText)
  const at = whenText((ctx as DirectiveContext & { node: Node }).node).trim()
  return at ? html`<time class="wp-when">${at}</time>` : html``
}

/** Nothing to show: blank text, or an HTML comment. */
const blank = (n: Node) =>
  (n.type === 'text' && !String(n.value ?? '').trim()) ||
  (n.type === 'html' && /^\s*<!--[\s\S]*-->\s*$/.test(String(n.value ?? '')))

/** The lists a timeline holds, when it holds lists and nothing else: its steps are their items. */
function listsIn(children: Node[]): Node[] | null {
  const content = children.filter(n => !blank(n))
  return content.length && content.every(n => n.type === 'list') ? content : null
}

/**
 * A list item as a step: its first line the title, the rest of the item its body. The first line
 * ends at the first line break in its first paragraph; the paragraph's rest starts the body.
 */
export function splitItem(item: Node): { title: Node[]; body: Node[] } {
  const [first, ...rest] = item.children ?? []
  if (first?.type !== 'paragraph') return { title: [], body: item.children ?? [] }
  const title: Node[] = []
  const after: Node[] = []
  let broke = false
  for (const n of first.children ?? []) {
    if (broke) after.push(n)
    else if (n.type === 'break') broke = true
    else if (n.type === 'text' && String(n.value ?? '').includes('\n')) {
      const value = String(n.value)
      const at = value.indexOf('\n')
      title.push({ type: 'text', value: value.slice(0, at) })
      if (value.slice(at + 1).trim()) after.push({ type: 'text', value: value.slice(at + 1) })
      broke = true
    } else title.push(n)
  }
  return { title, body: after.length ? [{ type: 'paragraph', children: after }, ...rest] : rest }
}

const timelineOf = (caption: string | null, steps: unknown[]) => html`<div class="wp-timeline">
  ${caption && html`<div class="wp-tl-caption">${raw(caption)}</div>`}
  <ol class="wp-tl-steps">
    ${steps}
  </ol>
</div>`

/**
 * The steps of a timeline's lists: each item a step, a list inside it its sub steps. A task item's
 * `[x]` fills its dot; the first `[ ]` is the current step, ringed (`aria-current="step"`). `live`:
 * whether these lists show a current step: at the top, under the current step, and under a step
 * without a box when its own list does.
 */
async function listSteps(
  ctx: DirectiveContext,
  lists: Node[],
  live: boolean,
  ids: Map<Node, string | null>,
): Promise<unknown[]> {
  const items = lists.flatMap(l => l.children ?? []).filter(n => n.type === 'listItem')
  const current = live ? items.findIndex(i => i.checked === false) : -1
  return Promise.all(
    items.map(async (item, i) => {
      const { title: line, body } = splitItem(item)
      const split = when(line)
      const title = split.title.length ? await ctx.toHtml(split.title) : null
      const sub = item.checked == null ? live : i === current
      // a list in it: its sub steps, a timeline of their own
      const nodes = await Promise.all(
        body.map(async n =>
          n.type === 'list' ? { type: 'html', value: String(timelineOf(null, await listSteps(ctx, [n], sub, ids))) } : n,
        ),
      )
      const content = nodes.length ? await ctx.toHtml(nodes) : ''
      const id = ids.get(item)
      return html`<li class="wp-tl-step"${id ? html` id="${id}"` : ''}${item.checked === true ? html` data-done` : ''}${
        i === current ? html` aria-current="step"` : ''
      }>
        ${split.when && html`<time class="wp-tl-when">${split.when}</time>`}
        ${title?.trim() && html`<div class="wp-tl-title" data-wp-title>${raw(title)}</div>`}
        ${content.trim() && html`<div class="wp-tl-body">${raw(content)}</div>`}
      </li>`
    }),
  )
}

async function render(ctx: DirectiveContext) {
  const lists = listsIn(ctx.children as Node[])
  // loaded where a timeline renders, which loaded the markdown stack already: a command that loads
  // the plugins for their commands and events doesn't (DESIGN.md, Load only what's needed)
  const { listSteps: stepItems, stepSlug } = await import('../../src/pages/markdown.ts')
  // each step's anchor, `#step:<its title's slug>`, given out in source order before anything renders,
  // so a repeated title is numbered as `workpad set` and the other block commands number it (src/set.ts)
  const ids = new Map<Node, string | null>(
    lists ? stepItems(lists as never).map(item => [item as Node, ctx.anchor('step', stepSlug(item), { numbered: true })]) : [],
  )
  const steps = lists
    ? await listSteps(ctx, lists, true, ids)
    : await Promise.all((await ctx.items()).map(item => renderStep(ctx, item)))
  return timelineOf(ctx.label, steps)
}

export default function timeline(): Plugin {
  return definePlugin({
    name: 'timeline',
    public: builtinPublic('timeline'),
    style: 'style.css',
    blocks: {
      timeline: { attrs: [], html: render, menu: { group: 'arrange', summary: 'in order, down a line: what happened when' } },
      when: { html: renderWhen, menu: { group: 'mark', summary: 'a date or time, on a heading' } },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
