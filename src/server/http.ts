/**
 * Answers requests over HTTP: pages, the browser's files, the API and plugin routes.
 *
 * The server over HTTP: a request answered (a page, the browser's files, the API and the plugins'
 * routes, the token's cookie), what a page id resolves to, the page as served with what the plugins
 * add, and an upgrade to a plugin route's WebSocket (the core's live channel among them).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import fs from 'node:fs'
import path from 'node:path'
import type { PageSource, PagesSource, StoredPage } from '../define.ts'
import { dispatch, findRoute, needsToken, REPO_TOKEN_NEEDED } from '../plugins.ts'
import { failure } from '../routes.ts'
import { ownHost, sameSite, type createAuth } from '../auth.ts'
import { refuse } from '../ws.ts'
import { upgradeRoute } from '../upgrade.ts'
import { VERSION } from '../package.ts'
import { projectIndex } from '../project-index.ts'
import { isWorkpadFile, workpadFile } from '../pages/theme.ts'
import { SANDBOX_PATH, SANDBOX_POLICY, keptDocument } from '../pages/sandbox.ts'
import { RUNTIME, frontmatterOf, pageDocument, pagePolicy, pluginParts, type Render } from '../document.ts'
import { isRepoId, pageOf, type ServedSite } from '../site.ts'
import type { ServerContext } from './context.ts'
import type { createPlugins } from './plugins.ts'
import type { createBrowserFiles } from './browser-files.ts'
import type { createRendering } from './rendering.ts'
import type { createProjectApi } from './project-api.ts'

const MIME: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
}

export interface HttpDeps {
  auth: ReturnType<typeof createAuth>
  /** the origins besides localhost its pages may be at, asked each time */
  origins(): readonly string[]
  /** the entry of a shared server the project is in */
  entry?: string
  /** the overview at / lists these instead of the project's pages (the shared server's own project) */
  overview?: () => Promise<Pick<PagesSource, 'projects' | 'remotes' | 'note'>>
  plugins: Pick<ReturnType<typeof createPlugins>, 'pluginHooks' | 'routeHooks' | 'routeTable' | 'routeContext' | 'noteSelf'>
  browserFiles: Pick<
    ReturnType<typeof createBrowserFiles>,
    'asset' | 'servable' | 'isTypeScript' | 'typeScriptModule' | 'stamps'
  >
  rendering: Pick<ReturnType<typeof createRendering>, 'render' | 'withStatus'>
  api: Pick<ReturnType<typeof createProjectApi>, 'docs' | 'movedAddress' | 'conversations'>
  /** the stored pages (site.ts) */
  site: ServedSite
  /** watch the folder of page `id`, and whether the project serves its files (watching.ts) */
  watchPage(id: string): void
  files(): boolean | null
  /** keep a WebSocket's `end` until the function it gives is called: the server stopping ends it */
  hold(end: () => void): () => void
}

export function createHttp({ project, base, projectName, config }: ServerContext, deps: HttpDeps) {
  const { auth, origins, overview, plugins, browserFiles, rendering, api } = deps

  /**
   * A page as the server serves it: the render with what the plugins add, their failures among its
   * notices; and the Content-Security-Policy it is sent with (pagePolicy).
   */
  async function page(req: IncomingMessage, stored: StoredPage, rendered: Render): Promise<{ body: string; policy: string }> {
    const notices = [...rendered.notices]
    const parts = await pluginParts(await plugins.pluginHooks(), req, {
      asset: browserFiles.asset,
      handedOut: [...(await config()).handedOut],
      failed: message => {
        console.error(message)
        notices.push(message)
      },
    })
    const body = pageDocument(stored, { ...rendered, notices }, parts, {
      live: true,
      base,
      asset: browserFiles.asset,
      runtime: `${base}/_/runtime.js`,
      title: projectName(),
      stamps: browserFiles.stamps(),
      project: project.dir,
    })
    return { body, policy: pagePolicy(rendered, parts) }
  }

  /** The project as its own board shows it: its pages and what waits on each. */
  const ownIndex = async () => ({
    ...(await projectIndex(
      { entry: deps.entry ?? '', group: '', name: projectName(), label: projectName(), dir: project.dir, base },
      () => api.conversations(null),
      project.eventsFile,
    )),
    // its documents are listed under the board, as under the list it had (render.ts)
    files: false,
  })

  function send(res: ServerResponse, status: number, body: string | Buffer, type = 'text/html; charset=utf-8') {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
    res.end(body)
  }
  const sendJson = (res: ServerResponse, status: number, data: unknown) =>
    send(res, status, JSON.stringify(data), 'application/json')
  /** A page, with its policy: scripts only from this server (pagePolicy). */
  function sendPage(res: ServerResponse, status: number, { body, policy }: { body: string; policy: string }) {
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': policy,
    })
    res.end(body)
  }
  const sendFile = (res: ServerResponse, file: string) =>
    send(res, 200, fs.readFileSync(file), MIME[path.extname(file).toLowerCase()] || 'application/octet-stream')

  /** What a page id resolves to, or why it does not: the response to send instead. */
  type Resolved = { page: StoredPage } | { raw: string } | { redirect: string } | { notFound: string }

  async function resolve(id: string, requested: string): Promise<Resolved> {
    await config()
    if (!isRepoId(id) && !id.startsWith('_/')) deps.watchPage(id)
    if (isRepoId(id) && !deps.files())
      return { notFound: 'This project does not serve its files: its config sets files: false.' }
    if (id === '_/docs') {
      // how pages are written, then each plugin's own docs, with their examples rendered live
      const { pages, plugins } = await api.docs()
      const source = [
        pages ?? '',
        ...plugins.filter(p => p.docs).map(p => `## Plugin: ${p.name}\n\n${p.docs}`),
      ].join('\n\n---\n\n')
      return {
        page: {
          kind: 'page',
          id,
          file: path.join(project.pagesDir, '_docs.md'),
          mtime: null,
          source,
          body: source,
          frontmatter: {},
        },
      }
    }
    const found = deps.site.page(id)
    // a page that moved: its old address leads to it, while no page is there
    const moved = found ? null : api.movedAddress(id)
    if (moved) return { redirect: moved }
    if (!found)
      return {
        notFound: `${isRepoId(id) ? id.slice(2) : id} does not exist${isRepoId(id) ? '' : ' yet. This page loads as soon as it does'}.`,
      }
    if ('raw' in found) return found
    // a folder is served at /dir/, so relative links resolve inside it
    if ((found.kind === 'folder' || (found.kind === 'pages' && id)) && !requested.endsWith('/'))
      return { redirect: `${base}/${id}/` }
    // a list of pages says which await the reader: where their questions stand takes the config
    if (found.kind === 'pages') {
      await rendering.withStatus(found.pages)
      if (!found.id && overview) Object.assign(found, await overview())
      // a project's own overview is a board as well, of its own pages: the same columns by state
      else if (!found.id && found.pages.length) Object.assign(found, { projects: [await ownIndex()] })
      // a folder's lists its own chats above its pages
      else if (found.id) found.chats = (await api.conversations(found.id)).chats
    }
    return { page: found }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // only for the names it is known by: another site's name pointed at this machine is refused (auth.ts)
    if (!ownHost(req, origins())) return send(res, 421, `not served as ${req.headers.host}`, 'text/plain')
    plugins.noteSelf(req)
    try {
      // a path like //x would otherwise read as a host
      const url = new URL((req.url ?? '/').replace(/^\/+/, '/'), 'http://localhost')
      const p = decodeURIComponent(url.pathname)
      const q = Object.fromEntries(url.searchParams)

      if (p === '/favicon.ico') {
        res.writeHead(204)
        res.end()
        return
      }
      if (p === '/_/runtime.js') return sendFile(res, RUNTIME)
      // workpad's stylesheets a page's HTML links as @workpad/<name> (a sketch): like pages, no token,
      // since a sandboxed frame asks from no origin and sends no cookie
      if (p.startsWith('/_/') && isWorkpadFile(p.slice(3)))
        return send(res, 200, workpadFile(p.slice(3))!, 'text/css; charset=utf-8')
      // a block's document for a frame (a sketch), sandboxed by its own policy wherever it is opened;
      // no token, as for a page: the frame's request is the page's, its own requests from no origin
      const sandboxed = SANDBOX_PATH.exec(p)
      if (sandboxed) {
        const doc = keptDocument(sandboxed[1]!)
        if (doc == null) return send(res, 404, 'This sketch is no longer kept: reload its page.', 'text/plain')
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': SANDBOX_POLICY,
          'x-content-type-options': 'nosniff',
        })
        return void res.end(doc)
      }
      if (p === '/api/wp/health')
        return sendJson(res, 200, { ok: true, dir: project.dir, pid: process.pid, version: VERSION, base })
      if (auth.handle(req, res, p, q)) return
      if (p.startsWith('/api/')) {
        const hooks = await plugins.routeHooks()
        if (await dispatch(plugins.routeTable(hooks), req, res, url, auth.authorized, hit => plugins.routeContext(hooks, hit, req), origins()))
          return
        // under a plugin's name, but none of its routes
        const owner = hooks.find(h => p.startsWith(`/api/${h.name}/`) || p === `/api/${h.name}`)
        if (owner) return sendJson(res, 404, { error: `plugin ${owner.name} has no route ${req.method} ${p}` })
      }
      if (p.startsWith('/_/file/')) {
        await config()
        const file = path.resolve(p.slice('/_/file'.length))
        if (!browserFiles.servable(file) || !fs.existsSync(file) || !fs.statSync(file).isFile())
          return send(res, 404, 'not found', 'text/plain')
        // watched from now on, so a change to it reloads the pages that use it
        browserFiles.asset(file)
        if (browserFiles.isTypeScript(file)) {
          try {
            return send(res, 200, browserFiles.typeScriptModule(file), 'text/javascript; charset=utf-8')
          } catch (err) {
            // syntax only types can't express (an enum, a namespace) or a mistake: the browser says why
            return send(
              res,
              200,
              `throw new SyntaxError(${JSON.stringify(`${path.basename(file)}: ${(err as Error).message}`)})`,
              'text/javascript; charset=utf-8',
            )
          }
        }
        return sendFile(res, file)
      }
      const path_ = p.replace(/^\/+/, '').replace(/\/+$/, '')
      // a page is named without .md; a repository path is the file's own
      const id = isRepoId(path_) ? path_ : path_.replace(/\.md$/, '')
      // the project's own files (the repository, /-/): only for a browser or command with its token.
      // Its pages need none; the reader's browser has the cookie, so the links on them still lead here
      if (isRepoId(id) && !auth.authorized(req)) {
        const md = `# The project's token is needed\n\n${REPO_TOKEN_NEEDED}\n`
        const refused: PageSource = { kind: 'page', id, file: '', mtime: null, source: md, body: md, frontmatter: {} }
        return sendPage(res, 403, await page(req, refused, await rendering.render(refused)))
      }
      const r = await resolve(id, p)
      if ('redirect' in r) {
        res.writeHead(302, { location: r.redirect + url.search })
        res.end()
        return
      }
      if ('raw' in r) return sendFile(res, r.raw)
      if ('notFound' in r) {
        // rendered as a page, with the page's styles and the plugins', and live: it becomes the page
        // once the page is there. The message holds the path from the URL: escaped, so it shows as
        // written and makes no markup or block
        const said = r.notFound.replace(/[\\`*_[\]{}()<>#!:|~&-]/g, '\\$&')
        const md = `# Not found\n\n${said}\n`
        const missing: PageSource = { kind: 'page', id, file: '', mtime: null, source: md, body: md, frontmatter: {} }
        return sendPage(res, 404, await page(req, missing, await rendering.render(missing)))
      }
      return sendPage(res, 200, await page(req, r.page, await rendering.render(r.page)))
    } catch (err) {
      console.error(err)
      send(res, 500, String((err as Error)?.stack || err), 'text/plain')
    }
  }

  /**
   * An upgrade to a WebSocket: a plugin's route under /api/<plugin>/ (see upgrade.ts), the core's
   * live channel (/api/wp/live, live.ts) among them.
   */
  function upgrade(req: IncomingMessage, conn: Duplex, head: Buffer) {
    const url = new URL((req.url ?? '/').replace(/^\/+/, '/'), 'http://localhost')
    void upgradeToRoute(url, req, conn, head).catch(err => {
      console.error(err)
      conn.destroy()
    })
  }

  /**
   * A plugin route's WebSocket: a GET upgrade to a route of the path, checked as its request is (the
   * token, unless it says auth: false) and, always, for its origin.
   */
  async function upgradeToRoute(url: URL, req: IncomingMessage, conn: Duplex, head: Buffer) {
    if (!ownHost(req, origins())) return refuse(conn, 421, 'Misdirected Request')
    // no CORS for a WebSocket: any site could open one to localhost, so the origin is checked here
    if (!sameSite(req, origins())) return refuse(conn, 403, 'Forbidden')
    const hooks = await plugins.routeHooks()
    const found = findRoute(plugins.routeTable(hooks), url.pathname, 'GET')
    if (!found || 'allow' in found) return refuse(conn, 404, 'Not Found')
    const { hit } = found
    if (needsToken(hit.route) && !auth.authorized(req)) return refuse(conn, 403, 'Forbidden')
    const ctx = plugins.routeContext(hooks, hit, req)
    const socket = await upgradeRoute(
      `${hit.plugin} ${hit.key}`,
      request => hit.route(request, ctx),
      req,
      conn,
      head,
      `http://${req.headers.host ?? 'localhost'}`,
    )
    if (!socket) return
    // the server stopping closes it, as it does the live channel
    const stop = () => socket.close(1001, 'the server stops')
    const release = deps.hold(stop)
    socket.onClose(() => release())
  }

  /** Page `id` as stored; a failure (404) when there is none (Core.page). */
  async function pageById(id: string) {
    const r = await resolve(id, '/')
    if (!('page' in r)) throw failure('notFound' in r ? r.notFound : 'not a page', 404)
    return r.page
  }

  /** Page `id` rendered, or `source` rendered as the page would be (Core.render). */
  async function renderById(id: string, source?: string) {
    if (source === undefined) {
      const r = await resolve(id, '/')
      if (!('page' in r)) throw failure('notFound' in r ? r.notFound : 'not a page', 404)
      const { out, notices } = await rendering.render(r.page)
      return { ...out, notices, mtime: r.page.mtime, frontmatter: frontmatterOf(r.page) }
    }
    await config()
    const page = pageOf(id, path.join(project.pagesDir, `${id}.md`), source, null)
    const { out, notices } = await rendering.render(page)
    return { ...out, notices, mtime: null, frontmatter: frontmatterOf(page) }
  }

  return { handle, upgrade, pageById, renderById }
}
