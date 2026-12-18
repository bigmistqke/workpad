/**
 * The terminal plugin: a drawer at the bottom of every page, a session per tab.
 *
 * The terminal drawer, as a workpad plugin: a terminal at the bottom of every page, with tabs, each
 * a session that outlives the browser tab and the page server. In a config:
 *
 *   import terminal from '@bigmistqke/workpad/terminal'
 *   export default defineConfig({ plugins: [terminal()] })
 *
 * Every tab is the user's shell; "+" in the drawer opens one. `workpad terminal -- <program>`
 * runs a program in a new tab, in the shell, which takes over when it exits, so a tab ends at a
 * prompt.
 *
 * `workpad terminal` prints the link that gives a browser the project's token; only a browser
 * with it gets the drawer. The host's socket and log are in `.workpad/terminal/`. What the
 * terminal can do is what the server can: it runs with the rights of whoever started the server.
 *
 * The parts are workpad-free: server.ts is a request handler, host.ts the process that runs the
 * sessions, client.ts the drawer in the browser. This file wires them in.
 */
import { html, raw } from '../../src/html.ts'
import { builtinPublic } from '../../src/package.ts'
import { json } from '../../src/routes.ts'
import { createTerminal, type Sessions, type StartOptions } from './server.ts'
import type { CommandContext, Plugin } from '../../src/define.ts'

const CLIENT = 'client.js'
const STYLE = 'style.css'

/**
 * The drawer's markup, written by the server so that it is there when the page first renders and
 * the browser can morph it from the previous page (a view transition across the page load). Its
 * open state, height and tab come from this browser tab's sessionStorage, set before the first
 * render, and each session's screen is in it as HTML, so a page shows it from its first render on;
 * client.js puts the live terminal in its place.
 */
const drawer = (state: Sessions, screens: Record<string, string>) =>
  html`<aside id="wp-terminal" aria-label="Terminal" data-sessions="${JSON.stringify(state)}">
      <div class="wp-term-grip" title="drag to resize"></div>
      <div class="wp-term-bar">
        <button type="button" class="wp-term-toggle" title="Toggle the terminal (Ctrl+\`)">
          <span class="wp-term-chevron"></span>terminal</button
        ><span class="wp-term-status"></span><span class="wp-term-actions"></span
        ><span class="wp-term-tabs"
          >${state.sessions.map(s => html`<button type="button" class="wp-term-tab" data-id="${s.id}">${s.label}</button>`)}</span
        >
      </div>
      <div class="wp-term-screen">
        ${state.sessions.map(s => screens[s.id] && html`<div class="wp-term-placeholder" data-id="${s.id}" aria-hidden="true">${raw(screens[s.id])}</div>`)}
      </div>
    </aside>
    <script>
      try {
        const t = document.getElementById('wp-terminal'),
          s = sessionStorage,
          o = new URLSearchParams(location.search).get('terminal') === 'open' || s.getItem('wp-terminal-open') === '1'
        t.dataset.state = o ? 'open' : 'collapsed'
        const h = +s.getItem('wp-terminal-height')
        if (h) document.documentElement.style.setProperty('--wp-term-h', h + 'px')
        const tabs = [...t.querySelectorAll('.wp-term-tab')],
          k = s.getItem('wp-terminal-tab'),
          a = tabs.find(b => b.dataset.id === k) ?? tabs[0]
        if (a) {
          t.dataset.tab = a.dataset.id
          a.classList.add('wp-current')
          t.querySelector('.wp-term-placeholder[data-id="' + a.dataset.id + '"]')?.classList.add('wp-current')
        }
      } catch {}
    </script>`

export default function terminal(): Plugin {
  return {
    name: 'terminal',
    public: builtinPublic('terminal'),
    // the drawer's look: on every page, since every page can have the drawer
    style: STYLE,
    setup(ctx) {
      const term = createTerminal({ dir: ctx.project.dir, home: ctx.dataDir })
      return {
        // the drawer comes alive: client.js mounts on it in its slot
        client: CLIENT,
        // all of them run code or show what runs, so all need the project's token, as a route does
        // unless it says otherwise
        routes: {
          'GET /sessions': json({ description: "the sessions (the drawer's tabs): id, label, whether each runs" }, () =>
            term.sessions(),
          ),
          'POST /start': json(
            {
              description:
                'start a tab: the shell, or program (with its arguments) in it; in session id, a new tab without one; with restart, start it again as it was',
              body: { id: 'string?', program: 'string[]?', restart: 'boolean?' },
            },
            ({ body }) => term.start(body as StartOptions),
          ),
          'POST /input': json(
            { description: 'keystrokes for a session, as the terminal sends them', body: { id: 'string', data: 'string' } },
            ({ body }) => term.input(body.id as string, body.data as string),
          ),
          'POST /resize': json(
            {
              description:
                'the size that fits the terminal in a page (`viewer`: that drawer); `active`: the reader uses this drawer now, so the session takes its size',
              body: { id: 'string', viewer: 'string', cols: 'number', rows: 'number', active: 'boolean?' },
            },
            ({ body }) =>
              term.resize(body.id as string, body.viewer as string, body.cols as number, body.rows as number, !!body.active),
          ),
          'GET /stream': json(
            {
              description:
                "the tabs and a session's whole screen, then its output as it comes, as server-sent events (sessions, screen, data, size, navigate, exit; none without that session)",
              query: { id: 'string?', viewer: 'string?' },
            },
            ({ query }) => term.stream(query.id as string | undefined, query.viewer as string | undefined),
          ),
          'POST /close': json({ description: 'end a session and drop its tab', body: { id: 'string' } }, ({ body }) =>
            term.close(body.id as string),
          ),
          'POST /stop': json({ description: 'end every session and their host' }, () => term.stop()),
          'POST /open': json(
            {
              description:
                'show the page at path in the browser tab whose drawer the reader used last, for session id or, without one, of all; how many were shown',
              body: { id: 'string?', path: 'string' },
            },
            ({ body }) => term.open(body.id as string | undefined, body.path as string),
          ),
        },
        // the drawer, in the bottom slot, there on the first render: the view transition between two
        // pages morphs it, and the page leaves room for it from the first paint
        async slots(req) {
          if (!ctx.authorized(req)) return null
          const state = await term.sessions()
          return { bottom: drawer(state, await term.screens(state.sessions)) }
        },
      }
    },
    commands: {
      '': {
        description:
          "print a link that opens the terminal drawer in this browser (it gives the browser the project's token); with --new, open a tab with the shell; with a program after --, run it in a new tab",
        args: '[page]',
        options: {
          new: { type: 'boolean?', description: 'open a new tab with the shell' },
        },
        rest: '<program> [arguments]',
        async run(ctx) {
          if (ctx.options.new || ctx.rest.length) {
            const body = (await call(ctx, 'POST', '/start', { program: ctx.rest })) as { session: string }
            console.error(`workpad: started in tab ${body.session}`)
          }
          console.log(await ctx.authLink(`${ctx.pagePath(ctx.positionals[0])}?terminal=open`))
        },
      },
      open: {
        description:
          "show a page in the browser tab whose drawer the reader used last (from a program in a terminal tab: that tab's drawer)",
        args: '<page|file>',
        async run(ctx) {
          if (!ctx.positionals[0]) throw new Error('usage: workpad terminal open <page|file>')
          // a program in a tab knows its tab; anything else gets the drawer the reader used last
          const id = process.env.WORKPAD_TERMINAL || undefined
          const path = ctx.pagePath(ctx.positionals[0])
          const { shown } = (await call(ctx, 'POST', '/open', { id, path })) as { shown: number }
          if (!shown)
            throw new Error(
              `no browser shows ${id ? `terminal tab ${id}` : 'the terminal drawer'} right now; the page is at ${await ctx.server()}${path}`,
            )
          console.log(`opened ${path} ${id ? `where tab ${id}'s drawer is` : 'where the drawer you used last is'}`)
        },
      },
      stop: {
        description: 'end every session and their host',
        async run(ctx) {
          const { stopped } = (await call(ctx, 'POST', '/stop')) as { stopped: boolean }
          console.log(stopped ? 'stopped' : 'no session ran')
        },
      },
    },
  }
}

/** A request to one of the terminal's routes, from a command. */
async function call(ctx: CommandContext, method: string, route: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${await ctx.server()}/api/terminal${route}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-workpad-token': ctx.token },
    body: body ? JSON.stringify(body) : undefined,
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(out.error ?? res.statusText)
  return out
}
