/** The grid block: a card per item, laid out in columns. */

import fs from 'node:fs'
import { definePlugin, type Plugin } from '@bigmistqke/workpad'
// Static block: no component, so no JavaScript on the page.
import { html, raw, type DirectiveContext } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'

/**
 * A card per item (DirectiveContext.items): an `:::item[Title]`, titled by its label. A form or a
 * details that is an item is the card itself, never in a card of its own (style.css).
 */
export async function render(ctx: DirectiveContext) {
  const items = await ctx.items()
  const cols = Number(ctx.attrs.cols)
  const style = cols ? html` style="--wp-grid-cols:${cols}"` : null
  // an item's title and html are HTML already
  const cards = items.map(s =>
    s.block
      ? raw(s.html)
      : html`<article class="wp-card">
          ${s.title && html`<header><h3>${raw(s.title)}</h3></header>`}
          <div class="wp-card-body">${raw(s.html)}</div>
        </article>`,
  )
  return html`<div class="wp-grid${'narrow' in ctx.attrs ? '' : ' wp-wide'}" ${style} data-wp-items>${cards}</div>`
}

export default function grid(): Plugin {
  return definePlugin({
    name: 'grid',
    public: builtinPublic('grid'),
    blocks: {
      grid: {
        menu: { group: 'arrange', summary: 'side by side: options compared, cards' },
        attrs: ['cols', 'narrow'],
        html: render,
        style: 'style.css',
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
