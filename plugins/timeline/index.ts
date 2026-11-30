// Timeline: steps in order down a line, a dot per step, each with room for full sentences: what was
// done and what it showed. Its items are its steps (`:::item[Title]`); headings in a step are its
// own. A `:when[…]` in a step's label is when it happened, and in any heading too. A timeline inside
// a step is that step's sub steps, drawn a level in (style.css). Rendered on the server; no script.
import fs from 'node:fs'
import { definePlugin, html, raw, type DirectiveContext, type Item, type Plugin } from '@bigmistqke/whiteboard'
import { builtinPublic } from '../../src/package.ts'

type Node = {
  type: string
  name?: string
  value?: string
  children?: Node[]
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
  return html`<li class="wb-tl-step">
    ${split.when && html`<time class="wb-tl-when">${split.when}</time>`}
    ${title?.trim() && html`<div class="wb-tl-title" data-wb-title>${raw(title)}</div>`}
    ${item.html.trim() && html`<div class="wb-tl-body">${raw(item.html)}</div>`}
  </li>`
}

/** `:when[…]` anywhere else, in any heading: shown above it (style.css), as in a step. */
export function renderWhen(ctx: DirectiveContext) {
  // its label as written: the node, since a `:59` in it is a directive of its own (whenText)
  const at = whenText((ctx as DirectiveContext & { node: Node }).node).trim()
  return at ? html`<time class="wb-when">${at}</time>` : html``
}

async function render(ctx: DirectiveContext) {
  const steps = await Promise.all((await ctx.items()).map(item => renderStep(ctx, item)))
  return html`<div class="wb-timeline">
    ${ctx.label && html`<div class="wb-tl-caption">${raw(ctx.label)}</div>`}
    <ol class="wb-tl-steps">
      ${steps}
    </ol>
  </div>`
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
