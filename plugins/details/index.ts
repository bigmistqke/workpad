/** The details block: content folded shut under a label, for depth the first view doesn't need. */

import fs from 'node:fs'
import { definePlugin, type Plugin } from '@bigmistqke/workpad'
import { html, raw, slugText, type DirectiveContext } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'

export async function render(ctx: DirectiveContext) {
  // the label and content are HTML already
  // #details:<its label as a slug> opens it, a repeat numbered (src/anchors.ts)
  const id = ctx.anchor('details', slugText(ctx.labelText ?? 'details'), { numbered: true })
  return html`<details class="wp-details" ${id ? html` id="${id}"` : ''} ${'open' in ctx.attrs && raw(' open')}>
    <summary>${ctx.label ? raw(ctx.label) : 'Details'}</summary>
    <div class="wp-details-body">${raw(await ctx.toHtml(ctx.children))}</div>
  </details>`
}

export default function details(): Plugin {
  return definePlugin({
    name: 'details',
    public: builtinPublic('details'),
    blocks: {
      details: {
        menu: { group: 'arrange', summary: 'folded shut: depth the first view doesn\'t need' },
        attrs: ['open'],
        html: render,
        style: 'style.css',
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
