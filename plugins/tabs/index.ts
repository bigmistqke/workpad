// Tabs: one pane, its items as tabs in the header, one showing at a time: an A/B, versions of a
// design, the parts of an answer. In a window (src/pages/window.ts), so it fills the browser window
// too. The pane is as tall as the item showing, so switching changes its height (client.ts keeps the
// header where it is on the screen); with `same-height` the items are laid over each other, the pane
// as tall as the tallest, for versions of one design flipped in place. Which one shows is the
// browser's (client.ts), kept across the page's updates.
// Always tabs: an untitled item's tab is its number, and a row too long for the header scrolls.
// Marked up as ARIA's tabs (a tablist of tabs, each controlling its tabpanel), as HTML has none.
import fs from 'node:fs'
import {
  definePlugin,
  html,
  raw,
  slugText,
  windowFrame,
  type DirectiveContext,
  type Plugin,
} from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'

/** A height in px (a bare number) or a CSS length; else none. */
const height = (value: string | undefined) =>
  value && /^\d+(\.\d+)?$/.test(value)
    ? `${value}px`
    : value && /^\d+(\.\d+)?(px|em|rem|vh|svh|dvh)$/.test(value)
      ? value
      : undefined

const svg = (d: string) =>
  raw(
    `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`,
  )
const PREV = svg('M10 3.5 5.5 8l4.5 4.5')
const NEXT = svg('M6 3.5 10.5 8 6 12.5')

export async function render(ctx: DirectiveContext) {
  // one per item (DirectiveContext.items): an `:::item[Title]`, or a form or a details as it is
  const items = await ctx.items()
  // each item's panel has an id: #tab:<its title as a slug> (a repeat numbered, src/anchors.ts), an
  // untitled one #tab:<its number>; its tab's is the panel's after wp- (not a place to link to)
  const ids = items.map((item, i) => ctx.anchor('tab', item.text ? slugText(item.text) : String(i + 1), { numbered: true }))
  const tabs = items.map(
    (item, i) =>
      html`<button
        type="button"
        role="tab"
        class="wp-tabs-tab"
        ${ids[i] ? html`id="wp-${ids[i]}" aria-controls="${ids[i]}"` : ''}
        aria-selected="${i === 0 ? 'true' : 'false'}"
        tabindex="${i === 0 ? '0' : '-1'}"
        data-tabs="${String(i)}"
      >
        ${item.title ? raw(item.title) : String(i + 1)}
      </button>`,
  )
  const controls = html`<span class="wp-tabs-nav">
    <button
      type="button"
      class="wp-window-button wp-tabs-prev"
      data-tabs="prev"
      title="Previous (←)"
      aria-label="Previous"
    >
      ${PREV}
    </button>
    <span class="wp-tabs-list" role="tablist" ${ctx.label ? html`aria-label="${ctx.label}"` : ''}>${tabs}</span>
    <button type="button" class="wp-window-button wp-tabs-next" data-tabs="next" title="Next (→)" aria-label="Next">
      ${NEXT}
    </button>
  </span>`
  // same-height: the items laid over each other (style.css), the pane as tall as the tallest
  const body = html`<div class="wp-tabs${'same-height' in ctx.attrs ? ' wp-tabs-same-height' : ''}" tabindex="0">
    ${items.map(
      (item, i) =>
        html`<section
          class="wp-tabs-item"
          role="tabpanel"
          data-key="${item.key}"
          ${ids[i] ? html`id="${ids[i]}" aria-labelledby="wp-${ids[i]}"` : ''}
        >
          ${raw(item.html)}
        </section>`,
    )}
  </div>`
  return windowFrame({
    label: ctx.label,
    className: 'wp-tabs-window',
    controls,
    wide: 'wide' in ctx.attrs,
    height: height(ctx.attrs.height),
    body,
  })
}

export default function tabs(): Plugin {
  return definePlugin({
    name: 'tabs',
    public: builtinPublic('tabs'),
    style: 'style.css',
    setup: () => ({ client: 'client.js' }),
    blocks: {
      tabs: { attrs: ['wide', 'height', 'same-height'], html: render, menu: { group: 'arrange', summary: 'one at a time: versions, A/B, per harness' } },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
