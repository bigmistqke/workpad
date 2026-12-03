// ```js live: a block whose script runs in the reader's browser and shows what it returns (or yields),
// again whenever what it read changed. See README.md.
//
// The script runs in a sandboxed frame (client.ts makes it, frame.ts runs in it): no same origin, so
// no cookies and no token, and a content policy that lets it reach nothing. Its `fetch` and
// `EventSource` are workpad's own: each request is a message to the page, which carries it on, to one
// of the config's routes (a relative URL, src/reach.ts) or to workpad's API (`@workpad/…`, as
// doors.ts allows), and streams the answer back. The page asks here what the config allows:
//
//   GET /api/live/rules   { workpad: 'read' | 'write' }: the config's live.workpad
import fs from 'node:fs'
import { definePlugin, html, type FenceContext, type Plugin } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'
import type { Mode } from './doors.ts'

/** What the block's browser part gets. */
export interface LiveProps {
  code: string
  title: string | null
}

/** What the page asks of the server: what the config lets a block do. */
export interface LiveRules {
  workpad: Mode
}

const JS = new Set(['js', 'javascript', 'live'])

/** The block until its browser part takes over: the title line, and room for what it will show. */
function render(ctx: FenceContext) {
  if (!JS.has(ctx.lang ?? 'live')) ctx.problem(`a live block runs JavaScript: \`\`\`js live, not \`\`\`${ctx.lang} live`)
  const title = ctx.attrs.title || 'live'
  return html`<div class="wp-widget" data-state="loading">
    <div class="wp-widget-head">
      <span class="wp-widget-title">${title}</span
      ><span class="wp-widget-meta"><span class="wp-widget-dot"></span><span class="wp-widget-when">starting</span></span>
    </div>
  </div>`
}

export default function live(): Plugin {
  return definePlugin({
    name: 'live',
    public: builtinPublic('live'),
    blocks: {
      live: {
        menu: { group: 'show', summary: "data that keeps itself up to date: a script run in the reader's browser" },
        attrs: [],
        fence: 'attr',
        props: (ctx): LiveProps => ({ code: (ctx as FenceContext).text, title: ctx.attrs.title || null }),
        html: ctx => render(ctx as FenceContext),
        client: 'client.js',
        style: 'style.css',
      },
    },
    setup(ctx) {
      const rules: LiveRules = { workpad: ctx.config.live?.workpad ?? 'read' }
      return {
        routes: {
          'GET /rules': {
            description: "what a page's live blocks may ask of workpad's API (@workpad/…): the config's live.workpad, read or write",
            run: () => rules,
          },
        },
      }
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
