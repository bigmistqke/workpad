/** The quiet block: content that the new-content marking leaves alone, such as an echo of an answer. */

import fs from 'node:fs'
import { definePlugin, type Plugin } from '@bigmistqke/workpad'
// Content the new-content marking leaves alone: whatever is inside a quiet wrapper never marks its
// block as new, and a block that is quiet as a whole is never marked. For what changes without
// being news to the reader: an echo of their answer, a status line, a timestamp. The mechanism is
// the data-wp-quiet attribute, which any block can use as well.
import { html, raw, type DirectiveContext } from '@bigmistqke/workpad'

export async function render(ctx: DirectiveContext) {
  // the label and content are HTML already
  const label = ctx.label && raw(ctx.label)
  if (ctx.kind === 'textDirective') return html`<span data-wp-quiet>${label}</span>`
  if (ctx.kind === 'leafDirective') return html`<div data-wp-quiet>${label && html`<p>${label}</p>`}</div>`
  return html`<div data-wp-quiet>${raw(await ctx.toHtml(ctx.children))}</div>`
}

export default function quiet(): Plugin {
  return definePlugin({
    name: 'quiet',
    blocks: {
      quiet: {
        menu: { group: 'mark', summary: 'not news: an echo of an answer, a timestamp' },
        html: render,
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
