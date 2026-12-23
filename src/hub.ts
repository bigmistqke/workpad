/**
 * The server: it serves the projects of the machine config's root, each under its own path (see
 * entries.ts), or one project given it (`project`), at `/` with no folder in its address. A request
 * handler like a project's own, so tests make one for a throwaway machine folder or project and send
 * it requests; listening and its record are serve.ts.
 *
 * What differs between the two follows from what it serves. A project at `/` has `/` to itself, so
 * there is no overview then, and its health says that project's `dir` and `base: ''`. Only a server
 * of the root reads the machine config (its remotes, origins and url). Every route below is the
 * same either way.
 *
 *   /                  the overview: every project's pages as columns, by state or by project (pages/board.ts);
 *                      a project of the server's own (overview/ in the machine folder), rendered and
 *                      live like any project's overview
 *   /<folder>/…        a project, as its own server serves it at / (createServer with a base), by its folder's name
 *   /api/wp/health        { hub: true, pid, version, overview, projects }; `?rescan` looks for projects first
 *   /api/wp/index every project's pages and what is open on them, as JSON (?server=root: the root's, not the remotes'),
 *                      for a page's menu of what waits elsewhere
 *   /api/wp/shutdown      POST { version }, with the overview's token: a newer workpad takes over; an older one is refused
 *   /api/wp/projects, …/pads, …/forms, …/chats, …/subscriptions, …/agents
 *                      the API's lists (state.ts) across every project, each item with its
 *                      project's path (`project`): every open form of the machine in one ask
 *   /api/wp/stream every project's log as it grows, as server-sent events, each event with its
 *                      project; projects that appear meanwhile are followed too
 *   /api/wp/listen?server=<name>[&as=<who>]
 *                      a listen over the whole root, for as long as the connection is open: held on
 *                      every page of its projects, also those that appear meanwhile; its stream is
 *                      told the root's projects (listeners.ts). Any number run
 *   /api/wp/listen?unfollowed[&server=<name>][&agent=<who>]
 *                      a listen on the pages no one follows, across every project (or the root's):
 *                      held on each, and told them (`event: pads`) as they change (listeners.ts)
 *   /api/wp/remote/channel?[session=<who>&]pad=<remote page>…
 *                      an ssh remote's pages for a session's channel, as server-sent events (`event:
 *                      event`, the page named as here: `mini:rg/develop/workpad-dev`), relayed
 *                      (remote-relay.ts); `event: problem` ({ pad, error, transient }) for a pad that can't be
 *                      found now, transient when it may be soon
 *   /api/wp/remote/remotes                   the ssh remotes it relays, and the files that configure remotes: { remotes, configured }
 *   /api/wp/remote/pad?pad=<remote page>     where a remote's pad is: { name, pad, project, base }; 503 while it may be reached soon
 *   /api/wp/remote/log?pad=<remote page>     what a listen hands out from: { name, pad, events, handedOut }
 *   /api/wp/remote/append | handled | received   POST: an agent's reply on a remote's pad ({ pad, type, data, agent }),
 *                      its handled marks ({ pad, ids, agent }), what a listen handed it ({ pad, ids, agent, session? })
 *   /api/wp/remote/thread?pad=<remote page>   what `workpad thread` reads of it: { name, pad, events, source }
 *                      The remote routes take a token of a project this server serves, from a
 *                      command (no Origin): they write as an agent, with the remote's token
 *
 * A project's server is made when the project is found and closed when it goes, so a project
 * appears and disappears without a restart. Each keeps its own state, config and log, as it would
 * on a port of its own: the root's server only routes.
 *
 * A remote of the machine config is another server's board (remote-board.ts): an ssh one's tunnel
 * is kept open while the config names it, a local one's servers are found by its glob; its projects
 * are on the overview and in /api/wp/index, and their pages are served by that board's own server,
 * at the tunnel's port or its own, not through this one.
 */
import { filesFold } from './pages/render.ts'
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { project as projectAt, type Project } from './config.ts'
import {
  followRoot,
  type RemoteConfig,
  ROOT,
  isLocalRemote,
  remotesOf,
  machineConfigFile,
  machineDir,
  readMachineConfig,
  serverUrl,
  stateDir,
  type RootProject,
  type MachineConfig,
} from './entries.ts'
import { followLocal, followRemote, type RemoteBoard } from './remote-board.ts'
import { createRelay, RelayError, type Resolved } from './remote-relay.ts'
import { endLeftovers } from './tunnel.ts'
import { crossSite, ownHost, projectToken } from './auth.ts'
import crypto from 'node:crypto'
import { compareVersions, VERSION } from './package.ts'
import { API_LISTS, createServer, type ApiList, type WorkpadServer } from './server.ts'
import type { LiveEvent } from './state.ts'
import type { IndexProject, Listener } from './define.ts'
import { holdStream, listenerOf } from './listeners.ts'
import { projectIndex } from './project-index.ts'
import { isNewProject, ownRefusal } from './steps.ts'
import { recordNew } from './migrate.ts'
import { migrations } from './migrations.ts'

/**
 * The file of the token that asks a server of the root to make way (POST /api/wp/shutdown): its
 * overview project's, in its state folder, readable by the user alone (auth.ts). The workpad that
 * takes over runs as the same user, with the same state folder. A server of one project takes its
 * project's token.
 */
export const shutdownTokenFile = (state: string) => path.join(state, 'overview', '.workpad', 'token')

export interface HubOptions {
  /** serve this one project as the whole root, at `/` (see above); no machine config is read */
  /** the one project it serves, at `/`, instead of the machine config's root */
  project?: Project
  /** the origins besides localhost its pages may be at, besides those the machine config gives a server of the root */
  origins?: readonly string[]
  /** the machine folder (its config.json), which the server only reads; default machineDir() */
  dir?: string
  /** the server's own folder, which it writes (the overview's project); default stateDir() */
  state?: string
  /** what `~` means in the globs (tests) */
  home?: string
  /** how often to look for projects coming and going besides on a change (see followRoot), in ms */
  interval?: number
  /** a newer workpad asked this one to make way (POST /api/wp/shutdown) */
  onShutdown?: () => void
  /** the version this server says it is (tests); default the package's */
  version?: string
  /** the environment the ssh remotes' ssh runs in (tests put a stand-in on its PATH) */
  env?: NodeJS.ProcessEnv
}

/** A project the root's server serves: where, and its own server. */
interface Served extends RootProject {
  project: Project
  server: WorkpadServer
}

export interface Hub {
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>
  /** an upgrade request (the HTTP server's 'upgrade' event): a page's live channel, or a plugin route's WebSocket */
  upgrade(req: IncomingMessage, conn: Duplex, head: Buffer): void
  /** the projects it serves now */
  projects(): RootProject[]
  /** look for projects coming and going now */
  rescan(): RootProject[]
  /** the served projects' configs loaded, so a server that listens answers its first request at once */
  ready(): Promise<void>
  close(): void
}

export function createHub({
  project: lone,
  origins: givenOrigins = [],
  dir = machineDir(),
  state = stateDir(),
  home,
  interval,
  onShutdown,
  version = VERSION,
  env,
}: HubOptions = {}): Hub {
  const served = new Map<string, Served>()
  // the remotes' boards, by name, each with the config it was made for and the file that names it
  const remotes = new Map<string, { key: string; board: RemoteBoard; where: string }>()
  let closed = false
  // a tunnel a killed server of this state folder left running
  endLeftovers(state)
  // the machine config as last read (a server of the root reads it); its remotes are relayed first
  let machine: MachineConfig | null = null
  /** The files where this server's remotes are configured: the machine config, and each project's config. */
  const configuredIn = () => [
    ...(entries ? [machineConfigFile(dir)] : []),
    ...[...served.values()].map(s => s.project.configFile ?? path.join(s.project.wp, 'config.ts')),
  ]
  // a name two configs give: said once each
  const clashes = new Set<string>()
  /**
   * The remotes to follow: the machine config's, then each served project's config's; a name
   * taken already is the first's, and the other is said in the log.
   */
  async function wantedRemotes(): Promise<Map<string, { remote: RemoteConfig; where: string }>> {
    const wanted = new Map<string, { remote: RemoteConfig; where: string }>()
    if (machine) for (const [name, remote] of remotesOf(machine)) wanted.set(name, { remote, where: machineConfigFile(dir) })
    for (const s of [...served.values()]) {
      const { remotes: theirs } = await s.server.config()
      const where = s.project.configFile ?? path.join(s.project.wp, 'config.ts')
      for (const [name, remote] of Object.entries(theirs)) {
        const had = wanted.get(name)
        if (!had) wanted.set(name, { remote, where })
        else if (JSON.stringify(had.remote) !== JSON.stringify(remote) && !clashes.has(`${name}\n${where}`)) {
          clashes.add(`${name}\n${where}`)
          console.log(`workpad: remote ${name} of ${where} is left out: ${had.where} names a remote ${name} already`)
        }
      }
    }
    return wanted
  }
  /**
   * Follow the remotes the configs name now: an ssh one a tunnel, made again when it changed; a
   * local one its glob's servers, looked at again when `rescan` (the machine config read again). One at a time.
   */
  let syncing: Promise<void> = Promise.resolve()
  const syncRemotes = (rescan = false) =>
    (syncing = syncing.then(async () => {
      const wanted = await wantedRemotes().catch(() => null)
      if (!wanted || closed) return
      for (const [name, r] of remotes) {
        const e = wanted.get(name)
        if (e && JSON.stringify(e.remote) === r.key) {
          r.where = e.where
          continue
        }
        r.board.close()
        remotes.delete(name)
        touch()
      }
      for (const [name, { remote: e, where }] of wanted) {
        const had = remotes.get(name)
        if (had) {
          if (rescan) had.board.rescan?.()
          continue
        }
        const board = isLocalRemote(e)
          ? followLocal(name, e, { home, interval, onChange: () => touch() })
          : followRemote(name, e, { state, env, onChange: () => touch() })
        remotes.set(name, { key: JSON.stringify(e), board, where })
        console.log(
          `workpad: ${name} → ${isLocalRemote(e) ? `servers of ${e.path}` : `ssh ${e.host}${e.path ? `:${e.path}` : ''}, at http://localhost:${e.localPort}`}`,
        )
        touch()
      }
    }))
  // the machine config's origins and its url, as last read: the projects' servers ask for them on each request
  let origins: readonly string[] = givenOrigins
  const allowed = () => origins
  // the listens over a whole entry (`workpad listen` without a page in one of its projects): each
  // held as a listener on every project of its entry, and what tells its stream the projects
  interface EntryListen {
    entry: string
    listener: Listener
    held: Map<Served, () => void>
    tell: () => void
  }
  const entryListens = new Set<EntryListen>()

  // the listens on the pages no one follows (`workpad listen --unfollowed`): each project holds
  // one for it, and says which of its pages those are; its stream is told them all together
  interface UnfollowedListen {
    entry: string | null
    listener: Listener
    held: Map<Served, () => void>
    pages: Map<Served, string[]>
    tell: () => void
  }
  const unfollowedListens = new Set<UnfollowedListen>()
  function takeOn(s: Served, ul: UnfollowedListen) {
    if (ul.held.has(s) || (ul.entry && s.entry !== ul.entry)) return
    ul.held.set(
      s,
      s.server.unfollowed(ul.listener, pages => {
        ul.pages.set(s, pages)
        ul.tell()
      }),
    )
  }
  function letGo(s: Served, ul: UnfollowedListen) {
    ul.held.get(s)?.()
    ul.held.delete(s)
    if (ul.pages.delete(s)) ul.tell()
  }
  /** An entry listen held on one of its projects, so the project's pages say it listens. */
  function hold(s: Served, el: EntryListen) {
    if (!el.held.has(s)) el.held.set(s, s.server.addListener(el.listener))
  }
  /** Let go of a project (gone, or the listen ended). */
  function release(s: Served, el: EntryListen) {
    el.held.get(s)?.()
    el.held.delete(s)
  }

  // the streams across every project (/api/wp/stream): each follows every project's log, and the
  // projects that appear later
  interface Stream {
    query: Record<string, string>
    send: (e: LiveEvent) => void
    followed: Map<Served, () => void>
  }
  const allStreams = new Set<Stream>()
  const followAll = (st: Stream) => {
    for (const s of served.values()) if (!st.followed.has(s)) st.followed.set(s, s.server.stream(st.query, st.send))
    for (const [s, stop] of st.followed)
      if (![...served.values()].includes(s)) {
        stop()
        st.followed.delete(s)
      }
  }

  /** the projects not served for steps left, said once each */
  const refused = new Set<string>()

  function sync(projects: RootProject[]) {
    // projects come and go: the overview lists them
    setImmediate(() => touch())
    // a project whose entry's files changed is made again with it
    const wanted = new Map(projects.map(p => [`${p.base}\n${p.dir}\n${JSON.stringify(p.files ?? null)}`, p]))
    for (const [key, s] of served)
      if (!wanted.has(key)) {
        for (const el of entryListens) release(s, el)
        for (const ul of unfollowedListens) letGo(s, ul)
        s.server.close()
        served.delete(key)
        console.log(`workpad: ${s.base} is gone (${s.dir})`)
      }
    for (const [key, p] of wanted) {
      if (served.has(key)) continue
      const project = projectAt(p.dir)
      if (!project) continue
      // a project with workpad's own steps left isn't served as if its data were new; its other
      // projects are (a plugin's steps it doesn't know here: those its project's server refuses)
      const refusal = ownRefusal(project.wp, migrations)
      if (refusal) {
        if (!refused.has(key)) console.log(`workpad: ${p.base} (${p.dir}) is not served: ${refusal.replace(/`workpad migrate/g, `\`workpad -C ${p.dir} migrate`)}`)
        refused.add(key)
        continue
      }
      refused.delete(key)
      // a new project (a fresh clone) is recorded before the reader's answers give it a log
      if (isNewProject(project.wp)) void recordNew(project)
      const server = createServer(project, {
        base: p.base,
        // a project at / is no entry of a root: it renders as a server of its own does
        entry: p.base ? p.entry : undefined,
        label: [p.group, p.name].filter(Boolean).join(' › '),
        onChange: () => {
          changed(p.base)
          // its config may name other remotes now
          void syncRemotes()
        },
        origins: allowed,
        filesDefault: p.files,
      })
      const s: Served = { ...p, project, server }
      served.set(key, s)
      for (const el of entryListens) if (el.entry === p.entry) hold(s, el)
      for (const ul of unfollowedListens) takeOn(s, ul)
      console.log(`workpad: ${p.base || '/'} → ${p.dir}`)
    }
    // an entry listen follows its projects coming and going
    for (const el of entryListens) el.tell()
    for (const st of allStreams) followAll(st)
    // the projects' configs name remotes too
    void syncRemotes()
  }

  // the overview at /: a project of the root's server's own, in the machine folder, whose overview
  // lists every project's pages; rendered and live like any project's, so it looks like one
  // (none when a project is at /: it has / to itself)
  const overviewDir = path.join(state, 'overview')
  if (!lone) fs.mkdirSync(path.join(overviewDir, '.workpad', 'pads'), { recursive: true })
  const overview = lone ? null : projectAt(overviewDir)!
  // what asks it to make way: the token of the project at /, the overview's or the one it serves
  const atRoot = overview ?? lone!
  const shutdownToken = projectToken(atRoot.wp)
  /** What the overview lists: every project's pages and what waits on each. */
  const listing = async () => {
    const projects = await Promise.all(
      [...served.values()].map(async s => ({
        ...(await indexOf(s)),
        files: await s.server.files().catch(() => false),
      })),
    )
    // another machine's projects: their files are that machine's, not served here
    for (const { board } of remotes.values()) projects.push(...board.projects().map(p => ({ ...p, files: false })))
    const boxed = (process.env.WORKPAD_SANDBOX ?? '').split(':').filter(Boolean)
    return {
      projects,
      ...(remotes.size > 0 && { remotes: [...remotes.values()].map(r => r.board.state()) }),
      note: { version, boxed, config: `${dir}/config.json` },
    }
  }
  // Made once for the tabs that ask until something changes: tabs told of the same change ask at
  // the same moment, and share one (it costs seconds with many projects). Made anew after any
  // change the hub hears (touch), and after a log grew, which it may hear of a moment later.
  let listed: { logs: string; made: ReturnType<typeof listing> } | null = null
  // how long the last one took to make: what paces the changes its tabs are told (touch)
  let listedIn = 0
  const logsNow = () =>
    [...served.values()]
      .map(s => {
        try {
          const st = fs.statSync(s.project.eventsFile)
          return `${st.size}:${st.mtimeMs}`
        } catch {
          return ''
        }
      })
      .join(',')
  const overviewData = () => {
    const logs = logsNow()
    if (listed?.logs === logs) return listed.made
    const started = performance.now()
    const made = listing()
    const mine = (listed = { logs, made })
    made.then(
      () => (listedIn = performance.now() - started),
      // a failure isn't kept: the next ask tries again
      () => {
        if (listed === mine) listed = null
      },
    )
    return made
  }
  const root = !overview ? null : createServer(overview, {
    name: 'workpad',
    files: false,
    origins: allowed,
    overview: overviewData,
  })
  // what the overview lists changed: told a moment later, once for several changes
  let touching: ReturnType<typeof setTimeout> | undefined
  // the projects that changed since: each other project's open pages are told, for their menu of
  // what waits elsewhere (pushed, so no page has to ask every project now and then)
  const changes = new Set<string>()
  // told 150 ms after the first change, then at most once a second, or once in twice what the
  // overview last took to make: a burst of changes (an install writing into a shown folder, many
  // sessions writing their logs) re-renders the overview's tabs at that pace, not at each pause, and
  // leaves the server at least as long for every other request in between
  let toldAt = 0
  const touch = () => {
    listed = null
    if (touching) return
    touching = setTimeout(
      () => {
        touching = undefined
        toldAt = Date.now()
        root?.touch()
        const from = [...changes]
        changes.clear()
        for (const s of served.values()) if (from.some(b => b !== s.base)) s.server.elsewhere()
      },
      Math.max(150, toldAt + Math.max(1000, 2 * listedIn) - Date.now()),
    )
  }
  const changed = (base: string) => {
    changes.add(base)
    touch()
  }

  // its projects: the one given it, else the machine config's root, followed as it changes
  const entries = lone ? null : followRoot(
    () => {
      const config = readMachineConfig(dir)
      // where the config says the server is reached is one of them
      const url = serverUrl(config)
      origins = [...(config?.origins ?? []), ...(url ? [url] : [])]
      machine = config
      if (!closed) void syncRemotes(true)
      return config
    },
    sync,
    { interval, home, files: [machineConfigFile(dir)] },
  )
  if (lone) sync([{ entry: ROOT, group: '', name: lone.name, dir: lone.dir, base: '' }])

  /** The project a path is under: the longest base that is the path or a folder above it. */
  const owner = (p: string): Served | null => {
    let best: Served | null = null
    for (const s of served.values())
      if ((p === s.base || p.startsWith(s.base + '/')) && (!best || s.base.length > best.base.length)) best = s
    return best
  }

  /** A project's pages and what waits on each, as the index and the overview give them. */
  const indexOf = (s: Served): Promise<IndexProject> =>
    projectIndex(
      {
        server: s.entry,
        group: s.group,
        name: s.name,
        label: [s.group, s.name].filter(Boolean).join(' › '),
        dir: s.dir,
        base: s.base,
      },
      () => s.server.conversations(),
      s.project.eventsFile,
    )
  const index = async () => [
    ...(await Promise.all([...served.values()].map(indexOf))),
    ...[...remotes.values()].flatMap(r => r.board.projects()),
  ]

  const send = (res: ServerResponse, status: number, body: string, type = 'text/html; charset=utf-8') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
    res.end(body)
  }
  const sendJson = (res: ServerResponse, status: number, data: unknown) =>
    send(res, status, JSON.stringify(data), 'application/json')
  const list = () =>
    [...served.values()].map(({ entry, group, name, dir, base }) => ({ entry, group, name, dir, base }))

  function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', c => {
        body += c
        if (body.length > 1e4) req.destroy()
      })
      req.on('end', () => resolve(body))
      req.on('error', reject)
    })
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // only for the names it is known by, as a project's server (auth.ts): its own routes too
    if (!ownHost(req, origins)) return send(res, 421, `not served as ${req.headers.host}`, 'text/plain')
    try {
      const url = new URL((req.url ?? '/').replace(/^\/+/, '/'), 'http://localhost')
      const p = decodeURIComponent(url.pathname)
      if (p === '/api/wp/health') {
        if (url.searchParams.has('rescan')) entries?.rescan()
        // overview: the folder of the project at /, as a page of it knows it (see strayed in client/runtime.ts);
        // a project at /: `dir` is that project's and its `base` is '' (the address of a project, see probe in api.ts)
        return sendJson(res, 200, {
          ok: true,
          hub: true,
          pid: process.pid,
          version,
          ...(lone ? { dir: lone.dir, base: '' } : { dir, overview: overview!.dir }),
          // each project with the server (the root, or a remote) that names it
          projects: list().map(({ entry, ...p }) => ({ server: entry, ...p })),
        })
      }
      if (p === '/api/wp/index') {
        const server = url.searchParams.get('server')
        return sendJson(
          res,
          200,
          (await index()).filter(x => !server || x.server === server),
        )
      }
      if (p === '/api/wp/shutdown' && req.method === 'POST') {
        // only from the command line: a page of a project has an Origin
        if (req.headers.origin) return sendJson(res, 403, { error: 'not from a browser' })
        // and from the user: any process of the machine could ask, and a server's exit loses what it held
        const given = req.headers['x-workpad-token']
        if (
          typeof given !== 'string' ||
          given.length !== shutdownToken.length ||
          !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(shutdownToken))
        )
          return sendJson(res, 403, { error: `send the token in ${path.join(atRoot.wp, 'token')} as x-workpad-token` })
        let asker = ''
        try {
          asker = String(JSON.parse(await readBody(req)).version ?? '')
        } catch {}
        // an older workpad never replaces a newer one, nor one as new
        if (!asker || compareVersions(asker, version) <= 0)
          return sendJson(res, 409, { error: `workpad ${version} runs here; ${asker || 'that'} is not newer` })
        sendJson(res, 200, { ok: true, version })
        setImmediate(() => onShutdown?.())
        return
      }
      if (p.startsWith('/api/wp/remote/')) return remoteRoute(req, res, p.slice('/api/wp/remote/'.length), url)
      // a listener held here, as a project's (core.ts): never another site's page's
      if (p === '/api/wp/listen' && crossSite(req, origins))
        return sendJson(res, 403, { error: 'refused: sent from a page of another site' })
      if (p === '/api/wp/listen' && url.searchParams.has('unfollowed')) return listenUnfollowed(req, res, url.searchParams)
      if (p === '/api/wp/listen' && url.searchParams.has('server')) return listenEntry(req, res, url.searchParams)
      // the API across every project: each project's list, put together
      const what = /^\/api\/wp\/(\w+)$/.exec(p)?.[1]
      if (req.method === 'GET' && what && (API_LISTS as readonly string[]).includes(what)) {
        const query = Object.fromEntries(url.searchParams)
        const all = await Promise.all(
          [...served.values()].map(s => s.server.read(what as ApiList, query).catch(() => [] as unknown[])),
        )
        return sendJson(res, 200, all.flat())
      }
      if (p === '/api/wp/stream') return streamAll(req, res, Object.fromEntries(url.searchParams))
      // a project's files, for its fold on the overview: listed when the reader opens it, off the
      // event loop, so the overview's render reads no project's files (src/pages/render.ts)
      if (p === '/api/wp/files') {
        const s = [...served.values()].find(x => x.base === url.searchParams.get('base'))
        if (!s) return sendJson(res, 404, { error: 'no such project' })
        if (!(await s.server.files().catch(() => false))) return sendJson(res, 403, { error: 'its files are not served' })
        // only those the project serves: its config's include and exclude
        return sendJson(res, 200, await filesFold(s.dir, s.base, await s.server.filter()))
      }
      if (p === '/favicon.ico') {
        res.writeHead(204)
        return void res.end()
      }
      // the project's overview is at its folder: /develop/
      const s = owner(p)
      if (s && p === s.base) {
        res.writeHead(302, { location: `${s.base}/${url.search}` })
        return void res.end()
      }
      return route(req, p, url).handle(req, res)
    } catch (err) {
      console.error(err)
      send(res, 500, String((err as Error)?.stack || err), 'text/plain')
    }
  }

  /**
   * Whose request this is: a project's (`req.url` made the path within it), or else the overview's.
   */
  function route(req: IncomingMessage, p: string, url: URL): WorkpadServer {
    const s = owner(p)
    if (s) {
      // the path less the project's part, encoded again for the project's server to decode
      req.url = p.slice(s.base.length).split('/').map(encodeURIComponent).join('/') + url.search
      return s.server
    }
    // anything else outside the projects is the overview's: /, its page, its files and live channel
    return root!
  }

  /** An upgrade (a page's live channel, a plugin route's WebSocket), routed to its project as a request is. */
  function upgrade(req: IncomingMessage, conn: Duplex, head: Buffer) {
    try {
      const url = new URL((req.url ?? '/').replace(/^\/+/, '/'), 'http://localhost')
      route(req, decodeURIComponent(url.pathname), url).upgrade(req, conn, head)
    } catch (err) {
      console.error(err)
      conn.destroy()
    }
  }

  /**
   * A listen over a whole entry (`workpad listen` without a page in one of its projects): any
   * number run. Each project holds it as a listener, so its pages say who listens; its stream is
   * told the entry's projects, at once and whenever they change. The command itself reads their logs.
   */
  function listenEntry(req: IncomingMessage, res: ServerResponse, q: URLSearchParams) {
    const entry = q.get('server')!
    const mine = () => [...served.values()].filter(s => s.entry === entry)
    const el: EntryListen = { entry, listener: listenerOf(q), held: new Map(), tell: () => {} }
    for (const s of mine()) hold(s, el)
    entryListens.add(el)
    const stream = holdStream(req, res, () => {
      closers.delete(stream.end)
      entryListens.delete(el)
      for (const s of [...el.held.keys()]) release(s, el)
    })
    el.tell = () => stream.send('projects', { projects: mine().map(s => ({ dir: s.dir, base: s.base })) })
    closers.add(stream.end)
    el.tell()
  }
  const closers = new Set<() => void>()

  /**
   * A listen on the pages no one follows (`workpad listen --unfollowed`), across every project or
   * one entry's: each project holds it on those of its pages (WorkpadServer.unfollowed), and its
   * stream is told them all, once for several changes.
   */
  function listenUnfollowed(req: IncomingMessage, res: ServerResponse, q: URLSearchParams) {
    let telling = false
    const ul: UnfollowedListen = {
      entry: q.get('server'),
      listener: listenerOf(q),
      held: new Map(),
      pages: new Map(),
      tell: () => {
        if (telling) return
        telling = true
        setImmediate(() => {
          telling = false
          const projects = [...ul.pages]
            .filter(([, pages]) => pages.length)
            .map(([s, pages]) => ({ dir: s.dir, base: s.base, pads: pages }))
          stream.send('pads', { projects })
        })
      },
    }
    const stream = holdStream(req, res, () => {
      closers.delete(stream.end)
      unfollowedListens.delete(ul)
      for (const s of [...ul.held.keys()]) letGo(s, ul)
    })
    closers.add(stream.end)
    unfollowedListens.add(ul)
    for (const s of served.values()) takeOn(s, ul)
    // told at once, also with no project to take on
    ul.tell()
  }

  /** /api/wp/stream across every project: as a project's, each event with its project. */
  function streamAll(req: IncomingMessage, res: ServerResponse, query: Record<string, string>) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
    res.write(': streaming\n\n')
    const st: Stream = {
      query,
      send: e => res.write(`event: event\nid: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`),
      followed: new Map(),
    }
    allStreams.add(st)
    followAll(st)
    const ping = setInterval(() => res.write(': ping\n\n'), 25000)
    const end = () => {
      clearInterval(ping)
      allStreams.delete(st)
      for (const stop of st.followed.values()) stop()
      st.followed.clear()
      closers.delete(close)
    }
    const close = () => {
      end()
      res.end()
    }
    closers.add(close)
    req.on('close', end)
  }

  // ssh remotes' pages for this machine's agents (remote-relay.ts)
  const relay = createRelay({ source: name => remotes.get(name)?.board.relay, configuredIn })
  /** The names of the ssh remotes the relay reaches now. */
  const relayed = () => [...remotes].filter(([, r]) => r.board.relay).map(([name]) => name)

  /**
   * Is this a command's request with a token of a project served here: the remote routes write as
   * an agent there, with that remote's token, so no page (an Origin) and no other process of the
   * machine may.
   */
  function fromCommand(req: IncomingMessage): boolean {
    if (req.headers.origin) return false
    const given = req.headers['x-workpad-token']
    if (typeof given !== 'string' || !given) return false
    return [...served.values()].some(s => {
      const token = projectToken(s.project.wp)
      return token.length === given.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(given))
    })
  }

  /** A request's JSON body, up to a megabyte (a reply can be long). */
  function jsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', c => {
        body += c
        if (body.length > 1 << 20) req.destroy(new Error('the body is too long'))
      })
      req.on('end', () => {
        try {
          const parsed = body ? JSON.parse(body) : {}
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('the body must be a JSON object')
          resolve(parsed)
        } catch (err) {
          reject(err)
        }
      })
      req.on('error', reject)
    })
  }

  /** /api/wp/remote/<what>: an ssh remote's page for a session's channel, and an agent's writes there. */
  async function remoteRoute(req: IncomingMessage, res: ServerResponse, what: string, url: URL) {
    if (!fromCommand(req))
      return sendJson(res, 403, { error: "send a token of a project this server serves as x-workpad-token, from a command" })
    // what the configs name now: a config changed since is read again first
    await syncRemotes()
    // 503: it may be reached soon (a tunnel being made); 404: not as things stand
    const find = (name: unknown): Resolved | null => {
      try {
        return relay.resolve(String(name ?? ''), relayed())
      } catch (err) {
        const transient = err instanceof RelayError && err.transient
        sendJson(res, transient ? 503 : 404, { error: (err as Error).message, ...(transient && { transient }) })
        return null
      }
    }
    if (what === 'remotes' && req.method === 'GET')
      return sendJson(res, 200, { remotes: relayed(), configured: configuredIn() })
    if (what === 'channel' && req.method === 'GET') {
      // whose: what it or its session wrote isn't passed back (none: an unnamed listen's)
      const session = url.searchParams.get('session') ?? ''
      const pages = url.searchParams.getAll('pad')
      if (!pages.length) return sendJson(res, 400, { error: 'pad required' })
      let stop = () => {}
      const stream = holdStream(req, res, () => {
        closers.delete(stream.end)
        stop()
      })
      closers.add(stream.end)
      stop = relay.follow(
        session,
        pages,
        relayed,
        e => stream.send('event', e),
        (page, error, transient) => stream.send('problem', { pad: page, error, transient }),
      )
      return
    }
    if (what === 'pad' && req.method === 'GET') {
      const r = find(url.searchParams.get('pad'))
      if (!r) return
      return sendJson(res, 200, { name: r.name, pad: r.page, project: `${r.remote}: ${r.project.label}`, base: r.project.base })
    }
    if (what === 'log' && req.method === 'GET') {
      const r = find(url.searchParams.get('pad'))
      if (!r) return
      try {
        return sendJson(res, 200, { name: r.name, pad: r.page, ...(await relay.log(r)) })
      } catch (err) {
        return sendJson(res, 502, { error: (err as Error).message })
      }
    }
    if (what === 'thread' && req.method === 'GET') {
      const r = find(url.searchParams.get('pad'))
      if (!r) return
      return sendJson(res, 200, { name: r.name, pad: r.page, ...(await relay.thread(r)) })
    }
    if ((what === 'append' || what === 'handled' || what === 'received') && req.method === 'POST') {
      let body: Record<string, unknown>
      try {
        body = await jsonBody(req)
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message })
      }
      const r = find(body.pad)
      if (!r) return
      const agent = typeof body.agent === 'string' && body.agent ? body.agent : null
      if (what === 'handled' || what === 'received') {
        const ids = body.ids
        if (!Array.isArray(ids) || !ids.every(i => typeof i === 'string')) return sendJson(res, 400, { error: 'ids: a list of event ids' })
        if (what === 'received' && !agent) return sendJson(res, 400, { error: 'agent: who received them' })
        const answer =
          what === 'handled'
            ? await relay.handled(r, ids, agent)
            : await relay.received(r, ids, agent!, typeof body.session === 'string' ? body.session : null)
        return sendJson(res, answer.status, answer.body)
      }
      if (!agent) return sendJson(res, 400, { error: 'agent: who writes it' })
      if (typeof body.type !== 'string' || !body.type) return sendJson(res, 400, { error: 'event type required' })
      const data = (typeof body.data === 'object' && body.data !== null ? body.data : {}) as Record<string, unknown>
      const answer = await relay.append(r, {
        type: body.type,
        data,
        agent,
        ...(typeof body.session === 'string' && { session: body.session }),
      })
      return sendJson(res, answer.status, answer.body)
    }
    return sendJson(res, 404, { error: `no route ${req.method} /api/wp/remote/${what}` })
  }

  return {
    handle,
    upgrade,
    projects: list,
    rescan() {
      entries?.rescan()
      return list()
    },
    async ready() {
      await Promise.all([...served.values()].map(s => s.server.config()))
    },
    close() {
      if (closed) return
      closed = true
      relay.close()
      for (const { board } of remotes.values()) board.close()
      remotes.clear()
      clearTimeout(touching)
      root?.close()
      for (const c of closers) c()
      entries?.stop()
      for (const s of served.values()) s.server.close()
      served.clear()
    },
  }
}
