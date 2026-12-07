// The core's own plugin, `workpad`: its routes are at /api/workpad/…, written as any plugin's are,
// with what any plugin's route gets (RouteContext). It is loaded apart from the project's config
// (server.ts), so a config that fails to load still has it, and the tabs hear the fix.
//
// Its one route so far is the pages' live channel, GET /api/workpad/live: a WebSocket per tab, each
// message `{ event, data }`. The tab follows its page (`ctx.follow`), which has the core watch the
// page's file and count the tab (what `workpad scroll` and `workpad new` say they reached), and hears
// what the server hears (`ctx.onChange`), filtered by the page it shows:
//
// - `change`: its page changed;
// - `events`: the log grew by an event of its page (or of a page it lists); `status`: by another
//   page's events only, which changes what waits elsewhere (its inbox), not the page;
// - `listeners`: an agent started or stopped waiting;
// - `style`: a stylesheet changed; `reload`: browser code changed;
// - `files`: files beside the pages that are no pages changed ({ urls }, their addresses);
// - `created`: a page was made ({ page, title }), told to the tabs on other pages;
// - `elsewhere`: under a shared server, what waits in another project changed;
// - `attention`: what waits for the reader on the page, `{ items, upTo }` (PageStatus.attention),
//   after a change, events or listeners, when it is not what the tab was sent last.
//
// A WebSocket and not server-sent events: a browser keeps at most six HTTP/1.1 connections to an
// origin, and every workpad tab shares one (ws.ts).
import type { AttentionItem, Change, Plugin, RouteContext } from './define.ts'
import { route } from './routes.ts'
import { upgradeWebSocket } from './upgrade.ts'
import { isRepoId } from './site.ts'

/** The plugin's name, and the prefix of its routes: /api/workpad/… */
export const CORE_PLUGIN = 'workpad'

/** What the core's plugin asks of the server beyond a route's context. */
export interface Core {
  /** what waits for the reader on page `id`, as its tabs are sent it */
  attention(id: string): Promise<{ items: AttentionItem[]; upTo: string | null }>
}

/** Does a tab show page `id`: it is that page, or a list of pages that holds it (the overview, a folder)? */
export const shows = (tab: { page: string; dir: boolean }, id: string) =>
  tab.dir
    ? !tab.page || id.startsWith(tab.page + '/')
    : tab.page === id || tab.page + '/index' === id || tab.page === id + '/index'

// what makes the attention list: the page, its events, who listens (a wait asking for a question by
// name opens it again)
const ATTENTION_AFTER = new Set(['change', 'events', 'listeners'])
// what a burst of changes is gathered over, so twice told is once
const GATHER = 60

/** The core's plugin, with what it asks of the server. */
export function workpadPlugin(core: Core): Plugin {
  return {
    name: CORE_PLUGIN,
    setup: () => ({
      routes: {
        'GET /live': route(
          {
            description: "a page's live channel: a WebSocket that says what changed (?page=<id>, &dir for a list of pages)",
            // pages and their events are readable without the token; a WebSocket's origin is checked always
            auth: false,
          },
          (req, ctx) => live(req, ctx, core),
        ),
      },
    }),
  }
}

function live(req: Request, ctx: RouteContext, core: Core): Response {
  const url = new URL(req.url)
  const tab = { page: url.searchParams.get('page') ?? '', dir: url.searchParams.has('dir') }
  const { socket, response } = upgradeWebSocket(req)
  const send = (event: string, data: unknown = {}) => socket.send(JSON.stringify({ event, data }))
  let open = true

  // what it will be told in a moment
  const pending = new Set<string>()
  const tell = (kind: string) => {
    if (!pending.size)
      setTimeout(() => {
        const kinds = [...pending]
        pending.clear()
        if (!open) return
        for (const k of kinds) send(k)
        if (kinds.some(k => ATTENTION_AFTER.has(k))) void sendAttention()
      }, GATHER)
    pending.add(kind)
  }

  // the list it was sent last, as JSON: sent again only when it changed
  let attentionSent: string | null = null
  async function sendAttention() {
    if (tab.dir || isRepoId(tab.page) || tab.page.startsWith('_/')) return
    let now: Awaited<ReturnType<Core['attention']>>
    try {
      now = await core.attention(tab.page)
    } catch (err) {
      console.error('attention:', err)
      return
    }
    const text = JSON.stringify(now)
    if (attentionSent === text || !open) return
    attentionSent = text
    send('attention', now)
  }

  function heard(change: Change) {
    switch (change.type) {
      case 'change':
        if (change.page === undefined || shows(tab, change.page)) tell('change')
        return
      case 'events':
        tell(!change.pages || change.pages.some(id => shows(tab, id)) ? 'events' : 'status')
        return
      case 'files':
        return send('files', { urls: change.urls })
      case 'created':
        if (tab.dir || (tab.page !== change.page && tab.page + '/index' !== change.page))
          send('created', { page: change.page, title: change.title })
        return
      default:
        tell(change.type)
    }
  }

  const release = ctx.follow(tab.page, { dir: tab.dir })
  const off = ctx.onChange(heard)
  socket.addEventListener('close', () => {
    open = false
    off()
    release()
  })
  return response
}
