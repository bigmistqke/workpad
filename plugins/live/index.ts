// ```js live: a block whose script runs in the reader's browser and shows what it returns, again
// whenever what it read changed. See README.md.
//
// The script runs in a sandboxed frame (client.ts makes it, frame.ts runs in it): no same origin, so
// no cookies and no token, and a content policy that lets it reach nothing. Its one way out is its
// `ctx`, which the page carries to the routes here, and here the config decides:
//
//   POST /api/live/run { name, fresh? }   ctx.run(name): a config's command marked live, run here
//                                         (runner.ts), its latest result; each new one is pushed to
//                                         the open pages
//   POST /api/live/wb  { method, args? }  ctx.wb.<method>(...args): the API client's call, on this
//                                         project; a write only as the config's live.wb allows
import fs from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { definePlugin, html, type FenceContext, type Plugin } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'
import { refusal, type Mode } from './doors.ts'
import { createRunner, Refused, type Runner } from './runner.ts'

/** What the block's browser part gets. */
export interface LiveProps {
  code: string
  title: string | null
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

/** An error with a status, as a route answers it. */
const withStatus = (message: string, status: number) => Object.assign(new Error(message), { status })

/**
 * Only the project's own pages ask: a request another site's page sends (a form posted at
 * localhost) runs nothing. A browser says where a request comes from; a script outside one has no page.
 */
function fromOwnPage(req: IncomingMessage) {
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin') throw withStatus('a live block asks from a page of its own project', 403)
}

// one runner per project: a config loaded again sets the plugin up again, and takes over from it
const runners = new Map<string, Runner>()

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
      runners.get(ctx.project.wp)?.stop()
      const runner = createRunner({
        commands: () => ctx.config.commands,
        run: name => ctx.runCommand(name),
        push: result => ctx.push(result),
      })
      runners.set(ctx.project.wp, runner)
      const mode: Mode = ctx.config.live?.wb ?? 'read'
      return {
        routes: {
          'POST /run': {
            description: "a live block's ctx.run(name): the latest result of the config's live command, run afresh with fresh",
            body: { name: 'string', fresh: 'boolean?' },
            async run({ body, req }) {
              fromOwnPage(req)
              const name = body.name as string
              try {
                const r = await runner.ask(name, { fresh: body.fresh === true })
                if (r.error != null) throw withStatus(`ctx.run(${JSON.stringify(name)}): ${name} failed: ${r.error}`, 502)
                return r
              } catch (err) {
                if (err instanceof Refused) throw withStatus(err.message, err.status)
                throw err
              }
            },
          },
          'POST /wb': {
            description:
              "a live block's ctx.wb.<method>(...args): a call of the API client on this project, `args` a JSON list; a write as the config's live.wb allows",
            body: { method: 'string', args: 'string?' },
            async run({ body, req }) {
              fromOwnPage(req)
              const method = body.method as string
              const refused = refusal(method, mode, ctx.authorized(req))
              if (refused) throw withStatus(refused.message, refused.status)
              let args: unknown
              try {
                args = JSON.parse((body.args as string | undefined) ?? '[]')
              } catch {
                throw withStatus(`ctx.wb.${method}: its arguments are not JSON`, 400)
              }
              if (!Array.isArray(args)) throw withStatus(`ctx.wb.${method}: args is a JSON list`, 400)
              const call = (ctx.wp as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method]!
              try {
                // a route's answer is an object: a list or a plain value goes in one
                return { value: (await call(...args)) ?? null }
              } catch (err) {
                const e = err as { status?: number; message?: string }
                throw withStatus(`ctx.wb.${method}: ${e.message ?? String(err)}`, e.status ?? 500)
              }
            },
          },
        },
      }
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
