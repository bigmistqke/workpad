// Another page inside this one: a URL (a dev server, a deployed site) or an HTML file next to the
// pages (`demo.html` in .workpad/pages/ is served as it is), in a frame that can be made taller
// by dragging its bottom edge; when that file, or one it loads from there, changes, the frame loads
// again in place (client.ts). With `compose=window`, in a window (src/pages/window.ts): a header with its
// label, open on its own, fill the browser window.
//
// Or a sketch: `:::iframe[label]{height}` around HTML, taken as written (DirectiveContext.source),
// shown as the frame's `srcdoc`, in a window unless it says otherwise. Sandboxed without the page's
// origin, so it can't reach the page or its API. Nothing is put in it: for the page's look it links
// `@workpad/theme.css` itself (or `@workpad/base.css`), which this block points at where this page
// loads them from (BaseContext.workpadUrl: the server's `/_/theme.css` under its base, a build's
// copy). Light or dark follows the system: a frame doesn't see the page's theme toggle.
import fs from 'node:fs'
import { builtinPublic } from '../../src/package.ts'
import { definePlugin, type Plugin } from '@bigmistqke/workpad'
import { html, type DirectiveContext } from '@bigmistqke/workpad'

/** what a sketch may do: scripts, popups and forms; never the page's origin (allow-same-origin) */
export const SANDBOX = 'allow-scripts allow-popups allow-forms'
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

// a start tag, its attributes one by one: a value quoted either way, or bare. Each attribute after
// whitespace, so a run of letters has one reading (no backtracking through the ways to split it)
const START_TAG = /<[a-zA-Z][^\s/>]*(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?|\s*\/)*\s*>/g
const ATTRIBUTE = /(\s*)([^\s"'>/=]+)(?:(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g
const PREFIX = '@workpad/'

/**
 * The sketch's references to workpad's own files: each `href` or `src` of a start tag whose value
 * starts `@workpad/` points at where this page loads that file from (`url(name)`). One that names no
 * file of workpad's stays as written, and is `missing(name)`. Only attributes of tags change, never
 * text (a script's strings, a paragraph that mentions one).
 */
export function workpadRefs(
  source: string,
  url: (name: string) => string | null,
  missing: (name: string) => void = () => {},
): string {
  return source.replace(START_TAG, tag => {
    const name = /^<[^\s/>]+/.exec(tag)![0]
    const rest = tag
      .slice(name.length)
      .replace(ATTRIBUTE, (whole, space: string, attr: string, eq?: string, quoted?: string) => {
        if (!eq || !quoted || !/^(href|src)$/i.test(attr)) return whole
        const quote = quoted[0] === '"' || quoted[0] === "'" ? quoted[0] : ''
        const value = quote ? quoted.slice(1, -1) : quoted
        if (!value.startsWith(PREFIX)) return whole
        const [, file, after] = /^([^?#]*)(.*)$/s.exec(value.slice(PREFIX.length))!
        const address = url(file!)
        if (address == null) {
          missing(file!)
          return whole
        }
        const q = quote || '"'
        return `${space}${attr}${eq}${q}${address}${after}${q}`
      })
    return name + rest
  })
}

/** The sketch's HTML as a document: a fragment gets a doctype (no quirks mode) and its charset; a whole document stays as written. */
export function sketchDocument(source: string): string {
  return /^\s*(<!--[\s\S]*?-->\s*)*<(!doctype|html)\b/i.test(source)
    ? source
    : `<!doctype html><meta charset="utf-8">\n${source}`
}

/** `::iframe{src}`: the page at an address. */
function page(ctx: DirectiveContext) {
  const src = (ctx.attrs.src ?? '').trim()
  if (!src)
    return html`<pre class="wp-error">
iframe: needs a src, like ::iframe{src="http://localhost:5173"}, or HTML in :::iframe … :::</pre>`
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
  if (ctx.attrs.src) ctx.problem('`:::iframe` shows the HTML in it; `src` is for `::iframe{src}`, on one line')
  if (SKETCH_COMPOSE) ctx.attrs.compose ??= SKETCH_COMPOSE
  const title = ctx.labelText ?? ctx.attrs.title ?? 'sketch'
  const missing = (name: string) =>
    ctx.problem(
      `\`@workpad/${name}\` in \`:::iframe\`: workpad has no such file, only \`@workpad/theme.css\` and \`@workpad/base.css\``,
    )
  return html`<div class="wp-iframe-frame" data-wp-sketch style="height: ${height(ctx.attrs.height)}">
    <iframe
      srcdoc="${sketchDocument(workpadRefs(ctx.source ?? '', ctx.workpadUrl, missing))}"
      sandbox="${SANDBOX}"
      title="${title}"
    ></iframe>
  </div>`
}

export function render(ctx: DirectiveContext) {
  return ctx.kind === 'containerDirective' ? sketch(ctx) : page(ctx)
}

/** What it shows on its own, for the ↗ of a window around it: its address; a sketch has none. */
export function open(ctx: DirectiveContext) {
  const src = (ctx.attrs.src ?? '').trim()
  return ctx.kind !== 'containerDirective' && src && safeSrc(src) ? ctx.fileUrl(src) : null
}

export default function iframe(): Plugin {
  return definePlugin({
    name: 'iframe',
    public: builtinPublic('iframe'),
    blocks: {
      iframe: {
        menu: { group: 'show', summary: 'another page, live: the running app; or a sketch in HTML' },
        attrs: ['src', 'height', 'title', 'wide'],
        html: ctx => render(ctx as DirectiveContext),
        open: ctx => open(ctx as DirectiveContext),
        style: 'style.css',
      },
    },
    // a frame of a file beside the pages loads again when that file changes (client.ts)
    setup: () => ({ client: 'client.js' }),
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
