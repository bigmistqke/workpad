/**
 * The alert block: a highlighted box written as a quote that starts with its type (`> [!WARNING]`).
 *
 * Alerts: a highlighted box, written as markdown tools already write it, a quote that starts with its
 * type (GitHub's alerts; Obsidian's title after the type):
 *
 *   > [!WARNING] Heads up
 *   > Solid 2 is a release candidate; APIs can still move.
 *
 * GitHub's five types and Obsidian's success, danger and question. Another type is a quote like any
 * other, as GitHub shows it. The core hands such quotes to this block (Block.alert).
 */
import fs from 'node:fs'
import { definePlugin, html, raw, type DirectiveContext, type Plugin } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'

/** The types, and what a box without a title of its own is called. */
const TYPES: Record<string, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
  success: 'Success',
  danger: 'Danger',
  question: 'Question',
}

export async function render(ctx: DirectiveContext) {
  const type = String(ctx.attrs.type ?? '')
  const content = raw(await ctx.toHtml(ctx.children))
  // not one of them: the quote as written, [!TYPE] and all
  if (!TYPES[type])
    return html`<blockquote><p>[!${type.toUpperCase()}]${ctx.label ? html` ${raw(ctx.label)}` : ''}</p>${content}</blockquote>`
  const title = ctx.label ? raw(ctx.label) : TYPES[type]
  return html`<aside class="wp-alert" data-type="${type}"><div class="wp-alert-title">${title}</div>${content}</aside>`
}

export default function alert(): Plugin {
  return definePlugin({
    name: 'alert',
    public: builtinPublic('alert'),
    blocks: {
      alert: {
        menu: { group: 'mark', summary: 'a box that stands out: > [!NOTE], [!TIP], [!WARNING]' },
        attrs: ['type'],
        alert: true,
        html: render,
        style: 'style.css',
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
