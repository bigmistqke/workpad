// Another page inside this one: a URL (a dev server, a deployed site) or an HTML file next to the
// pages (`demo.html` in .workpad/pages/ is served as it is), in a frame that can be made taller
// by dragging its bottom edge. With `compose=window`, in a window (src/pages/window.ts): a header with its
// label, open on its own, fill the browser window.
//
// Or a sketch: `:::iframe[label]{height}` around HTML, taken as written (DirectiveContext.source),
// shown as the frame's `srcdoc`. Sandboxed without the page's origin, so it can't reach the page or
// its API. The page's theme goes in before its own styles (themeStyle): the colours, fonts and
// sizes of src/client/page/base.css, light and dark, so a sketch looks like the page unasked.
// Light or dark follows the system inside the frame (a frame's prefers-color-scheme is the
// system's, not the page's color-scheme); client.ts pins it when the reader pinned the page's.
import fs from 'node:fs'
import { builtinPublic, packagePath } from '../../src/package.ts'
import { definePlugin, type Block, type Plugin } from '@bigmistqke/workpad'
import { html, type DirectiveContext } from '@bigmistqke/workpad'

// The choices about sketches, each one line:
/** the container's name: `:::iframe` (one block with `::iframe{src}`), or a block of its own */
export const SKETCH = 'iframe'
/** what a sketch may do: scripts, popups and forms; never the page's origin (allow-same-origin) */
export const SANDBOX = 'allow-scripts allow-popups allow-forms'
/** besides the theme's variables, the page's background, text colour and font on html and body */
export const BASE_RULES = true
/** what a sketch is composed in when it says nothing (a window), or null; its own `compose` wins, `compose=""` for none */
export const SKETCH_COMPOSE: string | null = 'window'

/** http(s), protocol-relative, or a path on this server; never `javascript:` or `data:`. */
export const safeSrc = (src: string) => /^(https?:)?\/\//i.test(src) || !/^[a-z][a-z0-9+.-]*:/i.test(src)

/** A height in px (a bare number) or a CSS length; else the default. */
export function height(value: string | undefined): string {
  if (value && /^\d+(\.\d+)?$/.test(value)) return `${value}px`
  if (value && /^\d+(\.\d+)?(px|em|rem|vh|svh|dvh)$/.test(value)) return value
  return '480px'
}

/**
 * The `:root` rule of the page's base stylesheet, its comments left out: the theme's variables. Not
 * its color-scheme, which themeStyle sets.
 */
export function rootRule(css: string): string {
  const rule = /^:root\s*\{[\s\S]*?^\}/m.exec(css.replace(/\/\*[\s\S]*?\*\//g, ''))?.[0] ?? ':root{}'
  return rule
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('color-scheme:'))
    .join('')
}

let root: string | undefined
/**
 * The style a sketch gets first, marked `data-wp-theme` (client.ts sets its color-scheme when the
 * reader pinned the page's theme): the page's variables, each a light-dark() pair, and its look on
 * html and body. The sketch's own styles come after it, so they win.
 */
export function themeStyle(scheme = 'light dark'): string {
  root ??= rootRule(fs.readFileSync(packagePath('src', 'client', 'page', 'base.css'), 'utf8'))
  const base = BASE_RULES
    ? 'html,body{margin:0;background:var(--bg);color:var(--text);font:var(--text-size)/var(--ui-line-height) var(--sans)}'
    : ''
  // color-scheme first in the rule: the one thing client.ts rewrites
  return `<style data-wp-theme>:root{color-scheme:${scheme}}${root}${base}</style>`
}

/**
 * The sketch's HTML as a document, the theme first: a fragment goes in a document of its own; a
 * whole document (one with <html> or a doctype) gets it at the start of its <head>, or right after
 * <html> without one.
 */
export function sketchDocument(source: string, scheme?: string): string {
  const style = themeStyle(scheme)
  if (!/^\s*(<!--[\s\S]*?-->\s*)*<(!doctype|html)\b/i.test(source))
    return `<!doctype html><html><head><meta charset="utf-8">${style}</head><body>${source}</body></html>`
  const head = /<head\b[^>]*>/i.exec(source)
  if (head) return source.slice(0, head.index + head[0].length) + style + source.slice(head.index + head[0].length)
  const tag = /<html\b[^>]*>/i.exec(source)
  if (tag)
    return (
      source.slice(0, tag.index + tag[0].length) + `<head>${style}</head>` + source.slice(tag.index + tag[0].length)
    )
  // a doctype, and no <html>: the parser makes the rest of it
  const doctype = /<!doctype[^>]*>/i.exec(source)!
  return source.slice(0, doctype.index + doctype[0].length) + style + source.slice(doctype.index + doctype[0].length)
}

/** `::iframe{src}`: the page at an address. */
function page(ctx: DirectiveContext) {
  const src = (ctx.attrs.src ?? '').trim()
  if (!src)
    return html`<pre class="wp-error">
iframe: needs a src, like ::iframe{src="http://localhost:5173"}, or HTML in :::${SKETCH} … :::</pre>`
  if (!safeSrc(src))
    return html`<pre class="wp-error">iframe: src must be an http(s) URL or a path, not ${src.split(':')[0]}:</pre>`
  const title = ctx.labelText ?? ctx.attrs.title ?? src
  // the frame, which the reader can drag taller
  return html`<div class="wp-iframe-frame" style="height: ${height(ctx.attrs.height)}">
    <iframe src="${ctx.fileUrl(src)}" title="${title}" loading="lazy" referrerpolicy="no-referrer"></iframe>
  </div>`
}

/** `:::iframe[label]` around HTML: a sketch, its HTML the frame's document. */
function sketch(ctx: DirectiveContext) {
  if (ctx.attrs.src) ctx.problem(`\`:::${SKETCH}\` shows the HTML in it; \`src\` is for \`::iframe{src}\`, on one line`)
  if (SKETCH_COMPOSE) ctx.attrs.compose ??= SKETCH_COMPOSE
  const title = ctx.labelText ?? ctx.attrs.title ?? 'sketch'
  return html`<div class="wp-iframe-frame" data-wp-sketch style="height: ${height(ctx.attrs.height)}">
    <iframe srcdoc="${sketchDocument(ctx.source ?? '')}" sandbox="${SANDBOX}" title="${title}"></iframe>
  </div>`
}

export function render(ctx: DirectiveContext) {
  return ctx.kind === 'containerDirective' && SKETCH === 'iframe' ? sketch(ctx) : page(ctx)
}

/** What it shows on its own, for the ↗ of a window around it: its address; a sketch has none. */
export function open(ctx: DirectiveContext) {
  const src = (ctx.attrs.src ?? '').trim()
  return ctx.kind !== 'containerDirective' && src && safeSrc(src) ? ctx.fileUrl(src) : null
}

export default function iframe(): Plugin {
  const frame: Block = {
    menu: { group: 'show', summary: 'another page, live: the running app; or a sketch in HTML' },
    attrs: ['src', 'height', 'title', 'wide'],
    html: ctx => render(ctx as DirectiveContext),
    open: ctx => open(ctx as DirectiveContext),
    style: 'style.css',
  }
  const own: Block = {
    menu: { group: 'show', summary: 'a sketch in HTML: how an interface could look' },
    attrs: ['height', 'title', 'wide'],
    html: ctx => sketch(ctx as DirectiveContext),
    open: () => null,
    style: 'style.css',
  }
  return definePlugin({
    name: 'iframe',
    public: builtinPublic('iframe'),
    blocks: SKETCH === 'iframe' ? { iframe: frame } : { iframe: frame, [SKETCH]: own },
    // pins a sketch's light or dark to the page's when the reader chose one (client.ts)
    setup: () => ({ client: 'client.js' }),
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
