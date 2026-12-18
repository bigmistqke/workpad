/**
 * Puts together a page as the browser gets it: the render, plugins' parts and the handoff.
 *
 * A page as the browser gets it: the page's render, the plugins' parts (markup for <head> and
 * <body>, their browser modules, notices of those that failed), and the handoff the browser runtime
 * starts from. Put together here once, for a page the server serves and for one `workpad build`
 * writes; what differs is told: how a file is addressed, whether the page is live, which plugins
 * are left out, where a failing plugin is said.
 */
import crypto from 'node:crypto'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import { html, raw, type Html } from './html.ts'
import { PACKAGE_DIR } from './package.ts'
import type { MountedRoute } from './plugins.ts'
import type { Plugin, PluginContext, PluginHooks, Rendered, SlotName, StoredPage } from './define.ts'

/** The browser runtime, built by build.ts. */
export const RUNTIME = path.join(PACKAGE_DIR, 'dist', 'client', 'runtime.js')
/** The page in the browser (markdown live: morphing, blocks' islands, forms' marks), built by build.ts. */
export const PAGE_CLIENT = path.join(PACKAGE_DIR, 'dist', 'src', 'client', 'page', 'main.js')

/** A plugin once set up: what its setup returned, its mounted routes, or why it failed. */
export interface SetUp extends PluginHooks {
  name: string
  table: MountedRoute[]
  plugin: Plugin
  /** what its setup was given: what its routes get too (RouteContext) */
  context?: PluginContext
  error?: Error
}

/** A render as the document takes it. `page`: whether the page's browser part runs (not on raw text). */
export interface Render {
  page: boolean
  out: Rendered
  notices: string[]
}

/** The slots at the end of <body>, in the order they are there; `corner` is the page's corner (its toasts). */
const BODY_SLOTS = ['aside', 'bottom', 'overlay'] as const

/** A plugin's markup in a slot. */
type Slotted = { name: string; html: Html }

/** What the plugins add to a page. */
export interface PageParts {
  head: Html[]
  /** each plugin's markup in each slot, in plugin order */
  slots: { [K in Exclude<SlotName, 'header'>]: Slotted[] }
  /** their browser modules, which the runtime imports after the page's */
  clients: { name: string; client: string }[]
  /** the plugins' event types that, from the reader, go to an agent (EventSpec.handOut) */
  handedOut: string[]
}

/**
 * What the plugins add to a page: each one's markup for the slots (`slots`, asked with the browser's request, or
 * null for a page no browser asked for), and its browser module. One that failed to start or fails
 * here is left out and told to `failed`; so are those in `leaveOut` (a build's skip), silently.
 */
export async function pluginParts(
  hooks: SetUp[],
  req: IncomingMessage | null,
  {
    asset,
    handedOut = [],
    leaveOut = new Set(),
    failed,
  }: {
    asset(ref: string | URL): string
    /** none on a built page: nothing it sends goes anywhere */
    handedOut?: string[]
    leaveOut?: ReadonlySet<string>
    failed(message: string): void
  },
): Promise<PageParts> {
  const included = hooks.filter(h => !leaveOut.has(h.name))
  for (const h of included) if (h.error) failed(`plugin "${h.name}" failed to start: ${h.error.message}`)
  const working = included.filter(h => !h.error)
  const parts = await Promise.all(
    working.map(async h => {
      try {
        return (await h.slots?.(req)) ?? null
      } catch (err) {
        failed(`plugin "${h.name}" failed on this page: ${(err as Error).message}`)
        return null
      }
    }),
  )
  const slotted = (slot: Exclude<SlotName, 'header'>): Slotted[] =>
    working.flatMap((h, i) => {
      const markup = parts[i]?.[slot]
      return markup == null ? [] : [{ name: h.name, html: raw(String(markup)) }]
    })
  return {
    head: parts.map(x => raw(String(x?.head ?? ''))),
    slots: {
      aside: slotted('aside'),
      bottom: slotted('bottom'),
      overlay: slotted('overlay'),
      corner: slotted('corner'),
    },
    clients: working.filter(h => h.client).map(h => ({ name: h.name, client: asset(h.client!) })),
    handedOut,
  }
}

/** A stored page's frontmatter, for the browser (PageHandle.frontmatter): a markdown page's, else none. */
export const frontmatterOf = (page: StoredPage): Record<string, unknown> =>
  page.kind === 'page' ? page.frontmatter : {}

/** JSON made safe inside a <script>. */
const json = (s: unknown) => JSON.stringify(s).replace(/</g, '\\u003c')

// the page's corner (the corner slot): the one thing the core puts on every page, empty, for the
// page's and the plugins' floating labels and toasts; at the top right, under the page's header
// (its height measured into --wp-nav-height, page/sticky.ts), clear of the bottom right, which is
// the page's bar (page/bar.ts). Above the page and what floats on it (comment threads: 20), under
// what fills the window (a maximized frame: 40, a lightbox or the terminal drawer: 50). Always laid
// out, even with nothing in it (then it has no size): hidden while empty by a :has() rule, WebKit
// made no box for it once something came in, so a page whose corner started empty never showed its
// toasts there
const CORNER_STYLE =
  '#wp-corner{position:fixed;right:calc(16px + var(--wp-pane,0px));top:calc(var(--wp-nav-height,0px) + 10px);z-index:30;display:flex;flex-direction:column;align-items:flex-end;gap:6px}' +
  // the slots (SlotName) and each plugin's element in one: laid out as what is in them says, as if
  // that were where the slot is (a fixed drawer, a panel, a button in the header bar)
  '[data-wp-slot]:not(#wp-corner),[data-wp-slot]>[data-plugin]{display:contents}' +
  // toasts (api.toast): labels stacked at the bottom left (under the panels at the bottom right: 30), in the page's theme colours where it has them;
  // beside a docked window or ☰'s panel when they fit there, else hidden while it is open (toast.ts `fit`)
  '.wp-toasts[data-wp-under-dock]{visibility:hidden;pointer-events:none}' +
  '.wp-toasts{position:fixed;left:16px;bottom:calc(16px + var(--wp-inset-bottom,0px));transition:bottom .2s ease;z-index:25;display:flex;flex-direction:column;align-items:flex-start;gap:6px;max-width:calc(100vw - 32px)}.wp-toasts:empty{display:none}@media(prefers-reduced-motion:reduce){.wp-toasts{transition:none}}' +
  '.wp-toast{position:relative;display:inline-flex;align-items:center;gap:8px;cursor:pointer;user-select:none;-webkit-user-select:none;padding:5px 14px;border-radius:8px;font:600 .8rem/1.4 var(--sans,system-ui,sans-serif);background:var(--accent,#1d5bbf);color:var(--accent-text,#fff);border:1px solid transparent;box-shadow:0 2px 10px rgb(0 0 0/.18)}' +
  // hidden (Toast.hide), whatever its kind lays it out as (a card of two lines is a grid, below)
  // over the field the reader types in (toast.ts fade): stepped back to a quarter
  '.wp-toast{transition:opacity .15s ease}.wp-toast[data-wp-faded]{opacity:.25}' +
  '.wp-toast[hidden]{display:none!important}.wp-toast[data-kind=warn]{background:var(--warn,#6b4fc0)}.wp-toast[data-kind=alert]{background:var(--bad,#c4352b);color:#fff}' +
  // where an agent scrolled the page to, lit up a moment
  '@keyframes wp-flash{from{outline-color:var(--accent,#1d5bbf)}to{outline-color:transparent}}.wp-flash{outline:3px solid transparent;outline-offset:6px;border-radius:4px;animation:wp-flash 2s ease-out}' +
  // its ✕ (an icon, src/icons.ts): a round button on the card's top right corner, lit on hover
  '.wp-toast-dismiss{position:absolute;top:-7px;right:-7px;display:grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--surface,#fff);border:1px solid var(--border,#e3e5e9);color:var(--muted,#696e76);box-shadow:0 1px 4px rgb(0 0 0/.15);opacity:0;transform:scale(.7);transition:opacity .12s,transform .12s;z-index:1}.wp-toast:is(:hover,:focus-within) .wp-toast-dismiss{opacity:1;transform:none}.wp-toast-dismiss:hover{color:var(--text,#1b1c1e)}.wp-toast-dismiss>svg{display:block;width:10px;height:10px}@media (hover:none){.wp-toast-dismiss{opacity:1;transform:none}}' +
  // a toast's details (ToastOptions.details): a ▸ on its line, unfolding them under it
  '.wp-toast{max-width:min(24rem,calc(100vw - 32px));text-align:left}.wp-toast-more{margin:0 -4px 0 -2px;padding:0 4px;opacity:.75}.wp-toast-more:hover{opacity:1}' +
  '.wp-toast[data-open]{flex-wrap:wrap}.wp-toast-details{flex-basis:100%;padding:2px 0 3px;font-weight:400;cursor:text}.wp-toast-details[hidden]{display:none}' +
  // a quiet toast (kind quiet): a card like the others, in the page's colours, on one line (a long
  // text cut with …), its time after it, and its bar (if any) a thin line along its bottom edge
  '.wp-toast[data-kind=quiet]{position:relative;max-width:min(20rem,calc(100vw - 32px));padding:5px 14px 6px;background:var(--surface,#fff);color:var(--text,#1b1c1e);border:1px solid var(--border,#e3e5e9);box-shadow:0 2px 10px rgb(0 0 0/.12);font-weight:500}' +
  // its icon sits in the text's line, at the card's padding
  '.wp-toast-icon{display:inline-block}' +
  // an icon drawn (an SVG, src/icons.ts) on the text's middle
  '.wp-toast-icon>svg{width:1.05em;height:1.05em;vertical-align:-.2em}' +
  '.wp-toast[data-kind=quiet] .wp-toast-text{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
  '.wp-toast-meta{color:var(--muted,#696e76);font-weight:400;font-size:.94em;white-space:nowrap;font-variant-numeric:tabular-nums}' +
  // on a coloured toast, in its own colour
  '.wp-toast:not([data-kind=quiet]) .wp-toast-meta{color:inherit;opacity:.8}' +
  // parts in the time's place (an ETA's label and time, a chip): in a row, level at the top, no separator
  '.wp-toast-meta .wp-parts{display:inline-flex;flex-wrap:nowrap;align-items:flex-start;gap:6px;margin:0}.wp-toast-meta .wp-part{display:inline-flex;gap:4px}.wp-toast-meta .wp-part-label{color:inherit;opacity:.8}.wp-toast-meta .wp-chip{font-size:10px;padding:0 6px;line-height:1.5}' +
  '.wp-toast-bar{position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none}.wp-toast-bar::before{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:color-mix(in srgb,var(--muted,#696e76) 22%,transparent)}' +
  '.wp-toast-bar span{position:absolute;inset:auto auto 0 0;height:2px;width:var(--wp-toast-bar,0%);border-radius:inherit;background:var(--accent,#1d5bbf)}.wp-toast-bar[data-tone=good] span{background:var(--ok,#1a7a49)}.wp-toast-bar[data-tone=bad] span{background:var(--bad,#c4352b)}.wp-toast-bar[data-tone=warn] span{background:var(--warn-orange,#c2650a)}' +
  '@keyframes wp-toast-stripe{from{left:-30%}to{left:100%}}.wp-toast-bar[data-indeterminate] span{width:30%;animation:wp-toast-stripe 1.6s ease-in-out infinite}' +
  '@media (prefers-reduced-motion:reduce){.wp-toast-bar[data-indeterminate] span{animation:none;left:0;width:100%;opacity:.5}}' +
  // a toast with a second line (ToastOptions.sub, a task list): a small card, its text and time on
  // the first line, then its words (the step it's on) taking the room left of its lead (a count),
  // in up to two lines before …, the lead at the right on their last line; as wide as its text
  // needs, up to 16rem; the time and the count smaller
  '.wp-toast[data-sub]{display:inline-grid;align-items:baseline;grid-template-columns:minmax(0,1fr) auto;column-gap:8px;row-gap:1px;max-width:min(16rem,calc(100vw - 32px));box-sizing:border-box;padding:6px 14px 8px}' +
    '.wp-toast[data-sub] .wp-toast-meta{font-size:.82em;justify-self:end}.wp-toast[data-sub] .wp-toast-text{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600}' +
  '.wp-toast-sub{grid-column:1/-1;display:flex;gap:8px;align-items:flex-end;min-width:0;color:var(--muted,#696e76);font-weight:400}.wp-toast-words{flex:1;min-width:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden}' +
  '.wp-toast-lead{flex:none;margin-left:auto;font-size:.82em;font-variant-numeric:tabular-nums;color:color-mix(in srgb,var(--accent,#1d5bbf) 70%,var(--muted,#696e76))}' +
  '.wp-toast[data-tone=good] :is(.wp-toast-lead,.wp-toast-icon){color:color-mix(in srgb,var(--ok,#1a7a49) 70%,var(--muted,#696e76))}' +
  '.wp-toast[data-tone=bad] :is(.wp-toast-lead,.wp-toast-icon){color:color-mix(in srgb,var(--bad,#c4352b) 70%,var(--muted,#696e76))}' +
  // warn: orange, the lead, the icon and the time at the right (a task list past its ETA)
  '.wp-toast[data-tone=warn] .wp-toast-meta{color:var(--warn-orange,#c2650a)}'

/** How a page is put out: by the server (live) or by a build (a file with no server behind it). */
export interface Output {
  /** a page the server serves: events, listeners and updates; false for a built page */
  live: boolean
  /** what the page's own requests start with (ServerOptions.base); '' for a built page */
  base: string
  /** the address of a file the page loads */
  asset(ref: string | URL): string
  /** the address of the browser runtime */
  runtime: string
  /** the title when the render has none and the page no id: the project's name */
  title: string
  /** what the browser runs and how it looks, compared again when the live channel is back */
  stamps?: { code: string; style: string }
  /** the project's folder, as its server's health says it: a page back on its live channel checks it is still its project's server */
  project?: string
}

/** Each plugin's own element in a slot, with what it rendered there. */
const slotted = (list: Slotted[]) => list.map(x => html`<div data-plugin="${x.name}">${x.html}</div>`)

// an inline script that runs: no `src`, and no type other than a script's (the handoff is JSON, data)
const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
const runs = (attrs: string) =>
  !/\ssrc\s*=/i.test(attrs) && !/\stype\s*=\s*["']?(?!(?:text\/javascript|module)\b)/i.test(attrs)

/**
 * The page's Content-Security-Policy, as the server sends it: scripts only from the server itself
 * (`'self'`: the runtime, the page's and the plugins' modules), and the inline scripts workpad and
 * its plugins put in the page's frame (the theme set before the first paint, a drawer's state), by
 * the hash of each; never one in the page's content, which is markdown (raw HTML in it is text, and
 * a block's HTML is no place for a script). No plugins (`object-src`), no `<base>` to move where
 * relative addresses go, forms sent only here, and framed only by a page of this server. Styles are
 * left be: the page and its blocks set `style=` (a hue, a height). A built page has no policy: it
 * is a file, served by whatever serves the site.
 */
export function pagePolicy({ out }: Render, parts: PageParts): string {
  const frame = [String(out.head ?? ''), ...parts.head, ...Object.values(parts.slots).flat().map(x => x.html)].join('\n')
  const hashes = [...frame.matchAll(INLINE_SCRIPT)]
    .filter(m => runs(m[1]!))
    .map(m => `'sha256-${crypto.createHash('sha256').update(m[2]!).digest('base64')}'`)
  return [
    `script-src 'self'${[...new Set(hashes)].map(h => ` ${h}`).join('')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ')
}

/** A page as a document: the render, the plugins' parts, and the handoff for the browser runtime. */
export function pageDocument(
  page: StoredPage,
  { page: rendered, out, notices }: Render,
  parts: PageParts,
  o: Output,
): string {
  const handoff = {
    id: page.id,
    kind: page.kind,
    live: o.live,
    base: o.base,
    client: rendered ? o.asset(PAGE_CLIENT) : null,
    data: out.data ?? null,
    frontmatter: frontmatterOf(page),
    plugins: parts.clients,
    handedOut: parts.handedOut,
    ...(o.stamps && { stamps: o.stamps }),
    ...(o.project && { project: o.project }),
  }
  // the page's head and html are HTML already; the handoff is JSON made safe for a script tag. The
  // page's and the plugins' browser modules are named in the head to load alongside the runtime,
  // not after it has started the page (runtime.ts imports the plugins' only then)
  return String(
    html`<!doctype html>
      <html lang="en" ${rendered ? raw('data-wp-loading') : ''}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>${out.title || page.id || o.title}</title>
          <style>
            ${raw(CORNER_STYLE)}
          </style>
          ${raw(String(out.head ?? ''))}${parts.head}
          ${[...(handoff.client ? [handoff.client] : []), ...parts.clients.map(c => c.client)].map(
            href => html`<link rel="modulepreload" href="${href}" />`,
          )}
        </head>
        <body data-page="${page.id}" data-kind="${page.kind}">
          ${notices.map(n => html`<pre class="wp-error" role="alert">${n}</pre>`)}
          <div id="wp-root">${raw(String(out.html))}</div>
          <div id="wp-corner" data-wp-slot="corner">${slotted(parts.slots.corner)}</div>
          <script type="application/json" id="wp-page">
            ${raw(json(handoff))}
          </script>
          <script type="module" src="${o.runtime}"></script>
          ${BODY_SLOTS.map(name => html`<div data-wp-slot="${name}">${slotted(parts.slots[name])}</div>`)}
        </body>
      </html>`,
  )
}
