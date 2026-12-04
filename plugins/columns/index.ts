// Columns: a row of windows side by side, a column per item, as a kanban board's: the row scrolls
// sideways when wider than the page, each column scrolls itself when taller than its cap, its bar
// staying on top. The row and its columns are base.css's .wp-columns, which the overview's board is
// too, so the two look the same. Rendered on the server; no script.
import fs from 'node:fs'
import { definePlugin, html, raw, type DirectiveContext, type Plugin } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'

/** A length in px (a bare number) or a CSS length; else none. */
export const length = (value: string | undefined, units: RegExp) =>
  value && /^\d+(\.\d+)?$/.test(value.trim())
    ? `${value.trim()}px`
    : value && units.test(value.trim())
      ? value.trim()
      : undefined

const WIDTH = /^\d+(\.\d+)?(px|em|rem|ch)$/
const HEIGHT = /^\d+(\.\d+)?(px|em|rem|vh|svh|dvh|lvh)$/

/**
 * A column per item (DirectiveContext.items): an `:::item[Title]`, a window titled by its label. A
 * form directly in the block is the column itself, its bar the column's; a details is in a column
 * without a bar, its summary its title.
 */
export async function render(ctx: DirectiveContext) {
  const items = await ctx.items()
  const width = length(ctx.attrs.width, WIDTH)
  const height = length(ctx.attrs.height, HEIGHT)
  const style = [width && `--wp-column-width:${width}`, height && `--wp-column-height:${height}`].filter(Boolean).join(';')
  // an item's title and html are HTML already
  const columns = items.map(s =>
    s.block === 'form'
      ? raw(s.html)
      : html`<section class="wp-column wp-window">
          ${s.title && !s.block && html`<header class="wp-window-bar"><span class="wp-window-name"><h3 class="wp-window-title">${raw(s.title)}</h3></span></header>`}
          <div class="wp-window-body wp-column-body">${raw(s.html)}</div>
        </section>`,
  )
  return html`<div class="wp-columns wp-columns-block wp-wide" ${style ? html` style="${style}"` : ''} data-wp-items>${columns}</div>`
}

export default function columns(): Plugin {
  return definePlugin({
    name: 'columns',
    public: builtinPublic('columns'),
    blocks: {
      columns: {
        menu: { group: 'arrange', summary: 'side by side in columns that scroll: a kanban board, a column per follow-up' },
        attrs: ['width', 'height'],
        html: render,
        style: 'style.css',
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
