/** What the commands share: the parsed command line, and the project, page, server and status helpers built on it. */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { pageId, findProjectDir, noProject, project as projectAt, resolveProject, type Project } from '../config.ts'
import {
  appendEvent,
  read,
  readEvents,
  follow,
  pruneEvents,
  handOut,
  namesOf,
  type EventFilter,
  forAgent,
} from '../events.ts'
import { hearing, heardText, type Roles } from '../roles.ts'
import { createConfigLoader } from '../loader.ts'
import { tellRemoved as tellPlugins } from '../remove.ts'
import { anchorsOf, hashOf, nearest, type Anchor } from '../anchors.ts'
import type { Place } from '../set.ts'
import { projectToken } from '../auth.ts'
import {
  alive,
  recordedOrigin,
  recordedPid,
  serverFileChanges,
  serverRecord,
  servingServer,
  slowLookup,
  stuck,
  stuckAt,
} from '../running.ts'
import { machineDir } from '../entries.ts'
import { compareVersions, VERSION } from '../package.ts'
import { answersFor, statusLines, subscriptions, waitingOpen, whose } from '../status.ts'
import { client } from '../api.ts'
import { everyPage, listen } from '../listen.ts'
import { line as taskLine, running as runningTasks } from '../../plugins/task/state.ts'
import { readStdin } from '../stdin.ts'
import { timer } from '../timers.ts'
import type { CheckedPad, Listener, PadStatus, Plugin, WpEvent } from '../define.ts'
import {
  pageNow,
  running,
  fileOf,
  type RenderedForCheck,
  printProblems,
  hasPages,
  namesServedFiles,
  runningOrBusy,
  relFile,
  configStamp,
  subscribe,
  type From,
} from './helpers.ts'
import type { Io, Parsed } from '../cli.ts'

// What reads or rewrites a page's markdown (set.ts, thread.ts, migrate.ts, pages/markdown.ts,
// plugins/task/migrate.ts) and gone.ts, which reads frontmatter, are imported by the commands that
// use them, where they run: they load the markdown stack, about half of a command's start, which a
// hook, a listen or an append never needs (DESIGN.md, Load only what's needed).

/** The command line's parts, as run() in cli.ts parsed them. */
export interface Base {
  io: Io
  exit: (code: number) => never
  fail: (err: unknown) => never
  cmd: string | undefined
  first: string | undefined
  rest: string[]
  argv: string[]
  args: string[]
  opts: Parsed['values']
  positionals: string[]
  parsed: Parsed
  start: ReturnType<typeof resolveProject>
  project: Project | null
  pageOpt: string | undefined
  pagesGiven: string[]
  leadingC: string | undefined
  trailingC: string | undefined
}

/** The command line program (bin/workpad.ts) for this build: the server and its waits start it again. */
const CLI = fileURLToPath(new URL(`../../bin/workpad${path.extname(fileURLToPath(import.meta.url))}`, import.meta.url))

/** The helpers of the commands, closed over the command line's parts. */
export function createContext(base: Base) {
  const exit: (code: number) => never = base.exit
  const fail: (err: unknown) => never = base.fail
  const { io, first, rest, opts, start, project, pageOpt } = base

  /** The current project, or exit with how to make one. */
  function needProject(): Project {
    if (project) return project
    console.error(`workpad: ${noProject(start.folder, start.via)}.
  Run \`workpad init\` in the folder that should become one.`)
    exit(1)
  }

  const filter = (): EventFilter => ({ page: pageOpt ? pageNow(needProject(), pageOpt) : undefined, type: opts.type })

  /**
   * The server that serves this project, started in the background when it is not running and it
   * serves this project alone. A server of the root is not started here: it is started outside every
   * agent's sandbox (a login service, or `workpad serve` in a terminal), since it serves every project
   * of the root and runs their plugins; a command inside one sandbox would start it boxed in there.
   * Only `show` and a plugin's command that asks for the server get here. @returns the URL it serves
   * the project at
   */
  async function ensureServer(): Promise<string> {
    const proj = needProject()
    const { serves, file, log } = serverRecord(proj)
    const base = await running(proj)
    if (!serves.project) {
      const server = await servingServer(proj)
      if (base) {
        // an older one goes on serving: it is replaced by restarting it, from outside the sandboxes
        if (server && compareVersions(VERSION, server.version) > 0)
          console.error(
            `workpad: the server runs ${server.version}, this is ${VERSION}; restart it to upgrade (\`workpad serve\` takes it over)`,
          )
        return base
      }
      // the first ask timed out and this one was answered: the server is slow (busy), not missing the project
      const mine = server?.projects.find(p => p.dir === proj.dir)
      if (server && mine) {
        console.error(`workpad: the server at ${server.origin} was slow to answer; it serves this project`)
        return `${server.origin}${mine.base}`
      }
      const at = recordedOrigin(file)
      const slow = !server && at && slowLookup(at)
      if (slow) throw new Error(slow)
      if (!server && at && (await stuckAt(at))) throw new Error(stuck(at, log))
      throw new Error(
        server
          ? `the server at ${server.origin} does not serve ${proj.dir}; is it in an include of ${machineDir()}/config.json?`
          : `the server of the machine's root is not running. It is started outside the agents' sandboxes: as a login service, or with \`workpad serve\` in a terminal, outside any project`,
      )
    }
    if (base) return base
    // each wait below ends when the server records itself (server.json), not at the next of its
    // 200 ms rounds
    const changes = serverFileChanges(proj)
    try {
      return await startServer(proj, changes)
    } finally {
      changes.close()
    }
  }

  /** Wait for this project's server, starting it if none is starting (ensureServer). */
  async function startServer(proj: Project, changes: ReturnType<typeof serverFileChanges>): Promise<string> {
    // A server whose process is alive but doesn't answer yet is starting, or busy (just started, every
    // client reconnecting at once): it is waited for, never a second one started beside it. A second
    // would take another port and record it, and the first would leave for it: the port changes, and
    // whatever was connected follows it around
    const recorded = recordedPid(proj.wp)
    if (recorded && recorded !== process.pid && alive(recorded)) {
      // a look every 200 ms, as many as fit in its wait (timers.ts): each waits for an answer too
      const looks = Math.ceil(timer('serverAnswer') / 200)
      for (let i = 0; i < looks; i++) {
        await changes.next(200)
        const base = await running(proj)
        if (base) return base
        if (!alive(recorded)) break
      }
      if (alive(recorded)) throw new Error(`the server (pid ${recorded}) runs but doesn't answer; see ${proj.logFile}`)
    }
    // Several commands may get here at once (an agent starting three watches, say): the one that
    // creates the lock file starts the server, the others wait for it. A lock whose command is gone
    // is left over, and taken over. (Should two servers still start, the server lets one survive.)
    const lock = path.join(proj.wp, 'server.lock')
    const claim = () => {
      try {
        fs.writeFileSync(lock, String(process.pid), { flag: 'wx' })
        return true
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
        return false
      }
    }
    let mine = claim()
    if (!mine) {
      // taking a stale lock over must be exclusive too: remove it, then claim it again, so that of
      // several commands finding it at once only one starts a server
      let stale = false
      try {
        const owner = Number(fs.readFileSync(lock, 'utf8'))
        try {
          process.kill(owner, 0)
        } catch (err) {
          stale = (err as NodeJS.ErrnoException).code === 'ESRCH'
        }
      } catch {
        /* removed meanwhile */
      }
      if (stale) {
        try {
          fs.unlinkSync(lock)
        } catch {
          /* another command removed it first */
        }
        mine = claim()
      }
    }
    // a server that refuses to start (a project with migration steps left) says why in its log
    let refused: string | null = null
    if (mine) {
      const log = fs.openSync(proj.logFile, 'a')
      const from = fs.fstatSync(log).size
      const child = spawn(process.execPath, [CLI, 'serve'], {
        cwd: proj.dir,
        detached: true,
        stdio: ['ignore', log, log],
        env: process.env,
      })
      child.on('exit', code => {
        if (!code) return
        const said = fs.readFileSync(proj.logFile, 'utf8').slice(from).trim().replace(/^workpad: /, '')
        refused = said || `the server exited with ${code}`
      })
      child.unref()
    }
    for (let i = 0; i < 75; i++) {
      await changes.next(200)
      if (refused) throw new Error(`server did not start: ${refused}`)
      const base = await running(proj)
      if (base) return base
    }
    throw new Error(`server did not start; see ${proj.logFile}`)
  }

  /** This project's running server, or an error saying how to start one. */
  async function needServer(): Promise<string> {
    const proj = needProject()
    const base = await running(proj)
    if (base) return base
    const { serves, file } = serverRecord(proj)
    const at = recordedOrigin(file)
    const slow = at && slowLookup(at)
    if (slow) throw new Error(slow)
    // one of this project alone a command starts; one of the root is started outside the sandboxes
    if (serves.project) throw new Error('no server runs for this project; `workpad show <pad>` starts it')
    throw new Error(
      at
        ? `the server recorded at ${at} did not answer, or does not serve ${proj.dir}`
        : "the server of the machine's root is not running. It is started outside the agents' sandboxes: as a login service, or with `workpad serve` in a terminal, outside any project",
    )
  }

  /**
   * The project and page a target names: a page of this project, or a page's file in another project
   * (a link to another board).
   */
  function pageIn(target: string): { proj: Project; id: string } {
    const abs = path.resolve(target)
    const other = /\.md$/.test(target) && fs.existsSync(abs) ? projectAt(findProjectDir(path.dirname(abs))) : null
    const proj = other ?? needProject()
    return { proj, id: pageId(proj, target) }
  }

  /** Where `--after`, `--before` or `--into` puts a block (add, move); none given: undefined. */
  function placeOf(): Place | undefined {
    const given = (['after', 'before', 'into'] as const).filter(where => opts[where] !== undefined)
    if (given.length > 1)
      throw new Error(`give the block one place: ${given.map(where => `--${where}`).join(' or ')}, not both`)
    return given.length ? { where: given[0]!, anchor: String(opts[given[0]!]) } : undefined
  }

  /**
   * `next` written as the page in place of `source`, minding what the log holds of the forms and
   * chats it takes off the page (answersLost): their answers and messages stay in the log after
   * their block is gone, so a change that loses some is refused unless the command says what becomes
   * of them. --drop-answers removes them as `workpad chat prune` and `prune` do (events.ts prune,
   * which rewrites the log so that nothing a server appends meanwhile is lost); --keep-answers leaves
   * them, and `workpad check` lists the chat as one the page no longer shows. A form or chat with
   * nothing in the log goes without either. A ticked step (`[x]`) it takes off is refused the same
   * way, work done, unless --drop-answers. Returns what it says of them, for the command's line.
   */
  async function writePage(
    proj: Project,
    page: { id: string; file: string },
    source: string,
    next: string,
    dry = false,
  ): Promise<string> {
    const { answeredText, answersLost, droppedWith, ticksLost } = await import('../set.ts') // loaded here: see the imports
    if (opts['drop-answers'] && opts['keep-answers']) throw new Error('give --drop-answers or --keep-answers, not both')
    const events = read(proj.eventsFile).events.filter(e => e.pad === page.id)
    const lost = answersLost(source, next, events)
    // a ticked step is work done, as an answer is said: taking it off needs --drop-answers too
    const ticks = ticksLost(source, next)
    const ticked = ticks.length
      ? `the ticked step${ticks.length === 1 ? '' : 's'} ${ticks.map(t => hashOf(t.id)).join(', ')}`
      : ''
    if (ticked && !opts['drop-answers']) {
      if (dry) return `; refused as it stands: it takes ${ticked} off, so it needs --drop-answers`
      throw new Error(
        `this takes ${ticked} off ${page.id}: work done, kept on the pad. Nothing was written. --drop-answers takes ${ticks.length === 1 ? 'it' : 'them'} off all the same; \`workpad tick --untick\` unticks one instead`,
      )
    }
    // a dry run writes and prunes nothing: it says what the log holds of what would go
    if (dry) {
      if (!lost.length) return ''
      if (opts['keep-answers']) return `; the log keeps what it holds of ${answeredText(lost)}`
      if (opts['drop-answers'])
        return `; --drop-answers would remove from the log what it holds of ${answeredText(lost)}`
      return `; refused as it stands: the log holds what was said in ${answeredText(lost)}, so it needs --drop-answers or --keep-answers`
    }
    if (lost.length && !opts['drop-answers'] && !opts['keep-answers'])
      throw new Error(
        `this takes ${answeredText(lost)} off ${page.id}, and the log holds what was said there. Nothing was written. Say what becomes of it: --drop-answers removes it from the log, --keep-answers leaves it there (\`workpad check\` then lists the chat as one the pad no longer shows)`,
      )
    fs.writeFileSync(page.file, next)
    if (!lost.length) return ''
    if (opts['keep-answers']) return `; kept what the log holds of ${answeredText(lost)}`
    const dropped = pruneEvents(
      proj.eventsFile,
      page.id,
      droppedWith(
        lost.map(l => l.name),
        events,
      ),
    )
    await tellRemoved(proj, dropped)
    const removed = dropped.length
    return `; dropped ${removed} event${removed === 1 ? '' : 's'} of ${answeredText(lost)} from the log`
  }

  /**
   * What a file holds, or with `-` what comes on standard input: for markdown and JSON an agent writes,
   * which never passes through the shell's quoting that way (a heredoc with a quoted delimiter, or a file).
   */
  // standard input: the one given, else the process's
  const stdin = (): Buffer => (io.stdin === undefined ? readStdin() : Buffer.from(io.stdin))

  function readInput(from: string, option: string): string {
    if (from === '-') return stdin().toString('utf8')
    if (!fs.existsSync(from)) throw new Error(`${option} ${from}: no such file`)
    return fs.readFileSync(from, 'utf8')
  }

  /**
   * Ask the relay of the server that serves this project about a remote's pad (src/remote-relay.ts):
   * `route` under /api/wp/remote/, with this project's token; `body` POSTed. What it answered, or an
   * error with why (its `status`, and `transient` when it may pass: a tunnel being made).
   */
  async function remoteCall(proj: Project, route: string, body?: unknown): Promise<any> {
    // its server keeps the tunnel: one of this project alone is started for it
    const origin = new URL(await ensureServer()).origin
    const res = await fetch(`${origin}/api/wp/remote/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-workpad-token': projectToken(proj.wp),
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
    const out = (await res.json().catch(() => ({}))) as { error?: string; transient?: boolean }
    if (!res.ok)
      throw Object.assign(new Error(out.error ?? `the server answered ${res.status}`), { status: res.status, transient: !!out.transient })
    return out
  }

  /**
   * Is `pad` a remote's (`mini:rg/develop/workpad-dev`): its part before the colon one of the remotes
   * the project's server relays? A pad of this project by that name is this project's. A name that
   * looks like one and is neither is an error that says where remotes are configured.
   */
  async function isRemotePad(proj: Project, pad: string | null | undefined): Promise<boolean> {
    const named = pad ? /^([a-z0-9][a-z0-9._-]*):./i.exec(pad) : null
    if (!pad || !named) return false
    if (fs.existsSync(path.join(proj.pagesDir, `${pageId(proj, pad)}.md`))) return false
    const { remotes, configured } = (await remoteCall(proj, 'remotes')) as { remotes: string[]; configured: string[] }
    if (remotes.includes(named[1]!)) return true
    throw new Error(`no remote named ${named[1]}; remotes are configured in ${configured.join(' or ')}`)
  }

  function eventData(): unknown {
    if (opts.data !== undefined && opts.file !== undefined)
      throw new Error('give the data with --data or --file, not both')
    const json = opts.file !== undefined ? readInput(opts.file, '--file') : opts.data
    let data: unknown
    if (json !== undefined) {
      try {
        data = JSON.parse(json)
      } catch {
        throw new Error(
          `${opts.file !== undefined ? `--file ${opts.file}` : '--data'} must be JSON, e.g. {"text":"…"}; for markdown, --text-file <file|->`,
        )
      }
    }
    if (opts['text-file'] === undefined) return data
    if (data !== undefined && (!data || typeof data !== 'object' || Array.isArray(data)))
      throw new Error('with --text-file, the data must be a JSON object: the text goes in as its "text"')
    return { ...(data as object | undefined), text: readInput(opts['text-file'], '--text-file').replace(/\s+$/, '') }
  }

  /** Where a project is served: its running server, or an error saying how to start one. */
  async function serverOf(proj: Project): Promise<string> {
    if (proj.dir === project?.dir) return needServer()
    const base = await running(proj)
    if (!base) throw new Error(`no server serves ${proj.dir}; \`workpad show\` there starts it`)
    return base
  }

  /**
   * The anchors of a page as its server renders it (src/anchors.ts). With `proj`'s token: a file of
   * the repository (`-/…`) is rendered only for it.
   */
  async function anchorsAt(proj: Project, base: string, id: string): Promise<Anchor[]> {
    const res = await fetch(`${base}/api/wp/render?pad=${encodeURIComponent(id)}`, {
      headers: { 'x-workpad-token': projectToken(proj.wp) },
    })
    if (!res.ok) throw new Error(`no pad ${id} at ${base}`)
    return anchorsOf(((await res.json()) as { html?: string }).html ?? '')
  }

  /** Is `anchor` on the page (a chat message by its event)? Else exit 1, saying what is. */
  async function checkAnchor(proj: Project, base: string, id: string, anchor: string) {
    const message = /^message:(.+)$/.exec(anchor)?.[1]
    if (message) {
      if (readEvents(proj.eventsFile).some(e => e.id === message && e.pad === id)) return
      console.error(`workpad: no chat message ${message} on ${id}`)
      exit(1)
    }
    const anchors = await anchorsAt(proj, base, id)
    if (anchors.some(a => a.id === anchor)) return
    console.error(
      `workpad: no anchor ${hashOf(anchor)} on ${id}${anchors.length ? `; there are:\n${anchors.map(a => `  ${hashOf(a.id)}`).join('\n')}` : ''}`,
    )
    exit(1)
  }

  /**
   * What is wrong on pages of `proj`, as its server at `base` renders them (`workpad check`, and
   * `workpad new --file` before it writes): the notices above a page (Rendered.problems, its
   * frontmatter), the errors blocks show in place (a diagram that doesn't parse), broken links, and
   * what the plugins find from the log (Plugin.check). The config's errors are every page's: they
   * gather in `config`, to be said once.
   */
  async function checker(proj: Project, base: string) {
    const text = (s: string) =>
      s
        .replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&')
        .trim()
    // the anchors of each page a link goes to, rendered once (null: there is no such page)
    const anchorsOfPage = new Map<string, Promise<string[] | null>>()
    const anchorsFor = (page: string) => {
      if (!anchorsOfPage.has(page))
        anchorsOfPage.set(
          page,
          anchorsAt(proj, base, page).then(
            as => as.map(a => a.id),
            () => null,
          ),
        )
      return anchorsOfPage.get(page)!
    }
    const served = new URL(base)
    const root = served.pathname.replace(/\/$/, '')
    /**
     * The links of a rendered page to a place on another page of this project (`decisions.md#form:x`,
     * or its own page by its file) whose anchor that page doesn't have. A link to `#…` alone is the
     * render's own notice; one to another project, server or site isn't checked.
     */
    const brokenLinks = async (id: string, body: string): Promise<string[]> => {
      const out: string[] = []
      for (const m of body.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)) {
        const href = text(m[1])
        if (!href || href.startsWith('#')) continue
        let url: URL
        try {
          url = new URL(href, `${base}/${id.split('/').map(encodeURIComponent).join('/')}`)
        } catch {
          continue
        }
        if (url.origin !== served.origin || !url.pathname.startsWith(`${root}/`) || url.hash.length < 2) continue
        let page: string
        let anchor: string
        try {
          page = decodeURIComponent(url.pathname.slice(root.length + 1)).replace(/\/$/, '')
          anchor = decodeURIComponent(url.hash.slice(1))
        } catch {
          continue
        }
        // a chat message is drawn later, and a file of the repository other than markdown has none
        if (anchor.startsWith('message:')) continue
        const repo = page === '-' || page.startsWith('-/')
        if (repo ? !/\.(md|markdown)$/i.test(page) : path.extname(page) && !/\.md$/i.test(page)) continue
        if (!repo) page = page.replace(/\.md$/i, '')
        const has = await anchorsFor(page)
        if (!has) out.push(`a link to \`${page}${hashOf(anchor)}\`: there is no pad ${page}`)
        else if (!has.includes(anchor))
          out.push(`a link to \`${page}${hashOf(anchor)}\`, which ${page} doesn't have${nearest(anchor, has)}`)
      }
      return out
    }
    /**
     * What the plugins find wrong on a rendered page beyond its render's problems (Plugin.check):
     * what only the log tells, such as talk left over from a block taken off. One that fails says so.
     */
    const events = readEvents(proj.eventsFile)
    const { plugins, warnings } = await projectConfig(proj)
    const pluginProblems = async (page: CheckedPad): Promise<string[]> =>
      (
        await Promise.all(
          plugins.map(async p => {
            try {
              return (await p.check?.(page)) ?? []
            } catch (err) {
              return [`plugin ${p.name}: its check failed: ${(err as Error).message}`]
            }
          }),
        )
      ).flat()
    // what is wrong with the config, said once: its errors (from the render's notices) and its
    // warnings (LoadedConfig.warnings)
    const config = new Set<string>(warnings.map(w => `config: ${w}`))
    // the errors blocks show in place of what they couldn't draw (a diagram that doesn't parse)
    const blockErrors = (body: string) =>
      [...body.matchAll(/<(\w+) class="wp-error"[^>]*>([\s\S]*?)<\/\1>/g)].map(m => text(m[2]))
    const problemsOf = async (id: string, rendered: RenderedForCheck): Promise<string[]> => {
      const { html: body = '', notices = [], data = null } = rendered
      anchorsOfPage.set(id, Promise.resolve(anchorsOf(body).map(a => a.id)))
      for (const n of notices) if (n.startsWith('config: ')) config.add(n)
      return [
        ...new Set([
          ...notices.filter(n => !n.startsWith('config: ')),
          ...blockErrors(body),
          ...(await brokenLinks(id, body)),
          ...(await pluginProblems({ id, html: body, data, events: events.filter(e => e.pad === id) })),
        ]),
      ]
    }
    /**
     * What is wrong in a message an agent sends on page `id` (a chat message, a comment's reply),
     * rendered as it will show there: what its render says (`notices`, but raw HTML), the errors its blocks show in
     * place, and its links to a place that isn't there. A link to `#…` goes to a place on the page the
     * message is shown on, so it is looked for there, not in the message (the render's own notice
     * for it, which looks in the message, is left out). Not what the plugins find from the log:
     * that is a page's.
     */
    const messageProblems = async (id: string, body: string, notices: string[] = []): Promise<string[]> => {
      const own: string[] = []
      for (const m of body.matchAll(/<a\b[^>]*?\shref="(#[^"]*)"/g)) {
        let anchor = text(m[1]).slice(1)
        try {
          anchor = decodeURIComponent(anchor)
        } catch {
          /* as written */
        }
        if (!anchor || anchor.startsWith('message:')) continue
        const has = await anchorsFor(id)
        if (has && !has.includes(anchor))
          own.push(`a link to \`${hashOf(anchor)}\`, which ${id} doesn't have${nearest(anchor, has)}`)
      }
      return [
        ...new Set([
          // raw HTML is no problem in a message: it shows as the text it is, as written (`<id>` as
          // a placeholder), so nothing needs escaping; on a page `workpad check` still names it
          ...notices.filter(
            n =>
              !n.startsWith('config: ') &&
              !n.startsWith('a link to `#') &&
              !n.includes(' is raw HTML and shows as text'),
          ),
          ...blockErrors(body),
          ...own,
          ...(await brokenLinks(id, body)),
        ]),
      ]
    }
    return { problemsOf, messageProblems, config }
  }

  /**
   * A message an agent sends through the command line (`append`, `edit`), checked as a page is
   * before `new` writes it: a chat message (a reply in a comment's thread is one) rendered with
   * every block, as on its page (POST /api/wp/blocks). With problems, they are printed under
   * `label` and the command exits 1, having written nothing. Without a server running, one is
   * started, as `new` does.
   */
  async function refuseBrokenMessage(
    proj: Project,
    page: string,
    type: string,
    text: string,
    label: string,
    nothing: string,
  ) {
    if (type !== 'chat:message' || !text.trim()) return
    const base = await ensureServer()
    const res = await fetch(`${base}/api/wp/blocks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pad: page, texts: [text] }),
    })
    if (!res.ok) throw new Error(`the server could not render the message: ${(await res.text()) || res.statusText}`)
    const out = (await res.json()) as { html?: string[]; problems?: string[][] }
    const check = await checker(proj, base)
    const problems = await check.messageProblems(page, out.html?.[0] ?? '', out.problems?.[0] ?? [])
    if (!printProblems(label, problems)) return
    console.error(`workpad: the message has problems; ${nothing}. Fix them and send it again`)
    exit(1)
  }

  /**
   * Ask the project's server. Without one running, a server made for this one question answers it,
   * in this process, on no port: a command that only asks (status, docs, the hooks on every prompt)
   * never starts one. It has no listeners, as no server runs to hold them. A server that runs but is
   * busy is waited for (`runningOrBusy`): answered in this process, its listeners would be missed.
   */
  async function api(route: string): Promise<any> {
    const base = await runningOrBusy(needProject())
    const res = base ? await fetch(`${base}${route}`) : await askInProcess(route)
    const body = await res.json()
    if (!res.ok) throw new Error(body.error ?? res.statusText)
    return body
  }

  async function askInProcess(route: string): Promise<Response> {
    // a project without pages has nothing open: no need to load its config to say so (the hooks ask
    // on every prompt, in every project, most of which have no pages)
    const proj = needProject()
    if (route.startsWith('/api/wp/status') && !hasPages(proj.pagesDir) && !namesServedFiles(proj.eventsFile))
      return Response.json([])
    const { createServer } = await import('../server.ts')
    const server = createServer(proj)
    const listener = http.createServer((req, res) => void server.handle(req, res))
    await new Promise<void>(r => listener.listen(0, '127.0.0.1', r))
    try {
      const { port } = listener.address() as import('node:net').AddressInfo
      const res = await fetch(`http://127.0.0.1:${port}${route}`)
      // read now, while the server is there
      const text = await res.text()
      return new Response(text, { status: res.status, headers: res.headers })
    } finally {
      server.close()
      listener.closeAllConnections()
      listener.close()
    }
  }

  /**
   * The project's config, as the command line needs it: for its plugins (their commands, the
   * session, which events reach an agent), so without the pages. Loaded once per command.
   */
  const loaded = new Map<string, ReturnType<ReturnType<typeof createConfigLoader>['config']>>()

  const projectConfig = (proj: Project) => {
    if (!loaded.has(proj.dir)) loaded.set(proj.dir, createConfigLoader(proj, { pages: false }).config())
    return loaded.get(proj.dir)!
  }

  /**
   * Events gone from the log for good (prune, destroy, --drop-answers; not archive), told to each
   * plugin that keeps something for them (Plugin.removed): one that fails is said, and the rest go on.
   */
  async function tellRemoved(proj: Project, events: WpEvent[]) {
    if (!events.length) return
    let plugins: Plugin[]
    try {
      plugins = (await projectConfig(proj)).plugins
    } catch (err) {
      console.error(
        `workpad: the config didn't load, so no plugin heard of the events removed: ${(err as Error).message}`,
      )
      return
    }
    await tellPlugins(proj, plugins, events)
  }

  /**
   * Which event types reach an agent, kept up to date for as long as `signal` doesn't abort: a hand-out
   * that runs for long (the channel, a `listen` without --wait) hears of a plugin added to the config
   * after it started, rather than leaving that plugin's events for nobody. It also takes those of the
   * running server, which counts them in its status: a channel runs as long as its session, with the
   * plugins' code it loaded then, so a server restarted on newer code (a plugin that hands out a new
   * event) would count as unreceived what the channel, by its own types, never hands out.
   */
  async function liveForAgent(proj: Project, signal?: AbortSignal): Promise<(type: string) => boolean> {
    let handed = (await projectConfig(proj)).handedOut
    let stamp = configStamp(proj)
    let served: ReadonlySet<string> = new Set()
    let asking = false
    const askServer = async () => {
      if (asking) return
      asking = true
      try {
        const base = await running(proj)
        if (!base) return
        const res = await fetch(`${base}/api/wp/handed-out`, { signal: AbortSignal.timeout(5000) })
        // a server from before this route answers 404: its types are this process's own
        if (res.ok) served = new Set((await res.json()) as string[])
      } catch {
        // no server, or a busy one: the types from before
      } finally {
        asking = false
      }
    }
    await askServer()
    // the server's change only with a restart: asked less often than the config is looked at
    let ticks = 0
    const timer = setInterval(() => {
      if (++ticks % 5 === 0) void askServer()
      const now = configStamp(proj)
      if (now === stamp) return
      stamp = now
      loaded.set(proj.dir, createConfigLoader(proj, { pages: false }).config())
      void projectConfig(proj).then(c => {
        // a config that fails to load while it is being written keeps the types from before
        if (!c.errors.length) handed = c.handedOut
      })
    }, 2000)
    timer.unref()
    signal?.addEventListener('abort', () => clearInterval(timer))
    return type => forAgent(handed)(type) || served.has(type)
  }

  /** The config's roles (roles.ts): none when it names none, or fails to load. */
  const rolesOf = async (proj: Project): Promise<Roles> => (await projectConfig(proj)).roles

  /** What the agents of `proj` hear now, by its log and its config's roles. */
  const hearingIn = async (proj: Project) => hearing(readEvents(proj.eventsFile), await rolesOf(proj))

  /**
   * An agent that shows or checks a page follows it, as one that made it does (`workpad new`): a page
   * an agent writes is never left unfollowed. Without an agent (nobody says who runs this), for the
   * board's overview, or for a page that has no file yet: nothing. Following hands it what waits
   * there already: a channel follows the session's pages and hands out their backlog, a listen on it
   * does too. Says on standard error that it follows, and what brings its answers: an agent whose
   * channel is on another project's server (a session started in another folder) is told to listen.
   * Without a server running (`base` null) nothing listens yet: it is told the listen to run.
   */
  async function followPage(proj: Project, base: string | null, page: string) {
    if (!page) return
    const agent = await whoAmI(proj)
    if (!agent || !fs.existsSync(fileOf(proj, page))) return
    // heard already: by its role, or a subscription (by name, from a page above it, every page);
    // heard through '*' alone (only from then on: Hearing.fresh) isn't the agent's yet: showing or
    // checking it makes it so, and its channel brings what waited there before too
    const before = await hearingIn(proj)
    const hears = before.hears(agent, page)
    // a page another agent follows: this one follows it from then on, as a role that hears '*' does;
    // what the other received is not replayed to it. A page no one follows hands it all.
    const ownFresh = subscriptions(readEvents(proj.eventsFile)).some(e => e.pad === page && e.by === agent && e.data?.fresh)
    const joining = !hears && before.of(page).some(a => a !== agent)
    const already = hears && (before.fresh(agent, page) === null || ownFresh)
    if (!already) subscribe(proj, page, agent, joining ? { own: true, fresh: true } : { own: true })
    const heard = await hearingIn(proj)
    if (!heard.hears(agent, page)) {
      // a role that doesn't hear its own pages: the page is its own, and nothing of it reaches it
      const r = heard.role(agent)!
      console.error(
        `you don't hear ${page}: your role ${r.role} hears ${heardText(heard.entries(agent) ?? [])}, not the pads you made, showed or checked`,
      )
      return
    }
    const get = async (route: string) => {
      if (!base) return null
      try {
        const res = await fetch(`${base}${route}`, { signal: AbortSignal.timeout(5000) })
        return res.ok ? await res.json() : null
      } catch {
        return null
      }
    }
    const [status, channels, listening] = (await Promise.all([
      get(`/api/wp/status?pad=${encodeURIComponent(page)}`),
      get('/api/wp/channels'),
      get(`/api/wp/listeners?pad=${encodeURIComponent(page)}`),
    ])) as [PadStatus[] | null, { session: string; confirmed: boolean }[] | null, Listener[] | null]
    const p = status?.find(s => s.pad === page)
    const waiting = p ? answersFor(p).length : 0
    const answers = `${waiting} answer${waiting === 1 ? '' : 's'} waiting there`
    const how = channels?.some(c => c.session === agent && c.confirmed)
      ? `your channel brings what the reader sends there${waiting ? `, the ${answers} first` : ''}`
      : listening?.some(l => l.agent === agent && !l.unfollowed)
        ? `your listen there brings what the reader sends${waiting ? `, the ${answers} first` : ''}`
        : `nothing of yours listens on it here: \`workpad listen --wait --pad ${relFile(fileOf(proj, page))}\` brings ${waiting ? `the ${answers}, then ` : ''}what the reader sends`
    console.error(`you follow ${page}${already ? '' : ' now'}; ${how}`)
  }

  async function whoAmI(proj: Project): Promise<string | null> {
    return (opts.agent as string | undefined) || process.env.WORKPAD_AGENT || (await currentSession(proj))
  }

  /**
   * Who runs this command, and the other id it goes by: the agent session a plugin names, when
   * `--agent` or `WORKPAD_AGENT` named it otherwise. What it writes records both (appendEvent), and a
   * listen leaves out what either wrote: a channel that knows the agent by its session, and the
   * agent's commands that name it, are the same agent.
   */
  async function whoAmIWithSession(proj: Project): Promise<{ me: string | null; session: string | null }> {
    const session = await currentSession(proj)
    const me = (opts.agent as string | undefined) || process.env.WORKPAD_AGENT || session
    return { me, session: session !== me ? session : null }
  }

  /**
   * The agent session this command runs in, as the project's plugins know it (Claude Code's
   * plugin reads it from the environment): the first one that names one. Null without any.
   */
  async function currentSession(proj: Project): Promise<string | null> {
    try {
      for (const e of (await projectConfig(proj)).plugins) {
        const session = typeof e.session === 'function' ? await e.session() : null
        if (session) return String(session)
      }
    } catch (err) {
      console.error(`workpad: which session runs this: ${(err as Error).message}`)
    }
    return null
  }

  /** The status of one page, as the server says it; an error when there is no such page. */
  async function pageStatus(proj: Project, target: string): Promise<PadStatus> {
    const id = pageNow(proj, target)
    const p = ((await api(`/api/wp/status?pad=${encodeURIComponent(id)}`)) as PadStatus[]).find(s => s.pad === id)
    if (!p) throw new Error(`no pad ${id}`)
    return p
  }

  async function status() {
    const proj = needProject()
    const [pages, me]: [PadStatus[], string | null] = await Promise.all([
      api(`/api/wp/status${pageOpt ? `?pad=${encodeURIComponent(pageNow(proj, pageOpt))}` : ''}`),
      whoAmI(proj),
    ])
    const events = readEvents(proj.eventsFile)
    const names = namesOf(events)
    const busy = pages.filter(p => answersFor(p, 'not-received').length || waitingOpen(p).length)
    // the task lists running on the pages asked about (plugins/task), the latest moved first
    const now = Date.now()
    const runs = runningTasks(events).filter(r => pages.some(p => p.pad === r.page))
    if (!busy.length) console.log('nothing open: every question is answered, and every answer received')
    for (const p of busy) {
      console.log(`${p.pad} (${whose(p, me, names)})`)
      for (const l of statusLines(p, relFile(p.file))) console.log(`  ${l}`)
    }
    if (runs.length) {
      console.log('running:')
      for (const r of runs)
        console.log(
          `  ${r.page}: ${taskLine(r, now)}${r.by ? ` (${r.by === me ? 'you' : (names.get(r.by) ?? r.by)})` : ''}`,
        )
    }
    // the remotes' pads it follows (a listen or its channel took them on), and whether anything
    // listens on them now: a listen there ends with the session, and nothing brings their answers then
    const remote = me
      ? subscriptions(events).filter(
          e => e.by === me && /^[a-z0-9][a-z0-9._-]*:./i.test(e.pad) && !fs.existsSync(path.join(proj.pagesDir, `${e.pad}.md`)),
        )
      : []
    if (!remote.length) return
    const channels = (await api('/api/wp/channels').catch(() => [])) as { session: string; confirmed: boolean }[]
    const channel = channels.some(c => c.session === me && c.confirmed)
    for (const s of remote) {
      const listeners = (await api(`/api/wp/listeners?pad=${encodeURIComponent(s.pad)}`).catch(() => [])) as { agent?: string | null }[]
      if (listeners.some(l => l.agent === me) || (s.data?.channel && channel)) continue
      console.log(
        `you follow ${s.pad}, a remote's pad, and nothing listens on it: run \`workpad listen --wait --pad ${s.pad}\` in the background, or \`workpad listen --channel --pad ${s.pad}\` with a confirmed channel`,
      )
    }
  }

  /**
   * Take the pages no one follows (`workpad listen --unfollowed`): a listen held at the server, which
   * holds it on each such page and says which they are as that changes; from each, the reader's
   * answers no other agent received (not the page's own agents' messages, nor what a session took
   * and works on between turns) go to `onEvent`, received by `agent` unless `mark` is false: the
   * pages of every project its server serves, each answer with where it is (`from`). `onFirst`: the pages there were at first handed out what waited on them. Resolves once
   * the server holds it, or after a first try that found none running (it holds it once one runs).
   */
  async function holdUnfollowed(
    proj: Project,
    options: {
      /** where the server serves this project (started, when a command may start it); null: none runs */
      at: () => Promise<string | null>
      agent: string | null
      type?: string | null
      mark?: boolean
      signal?: AbortSignal
      onEvent: (e: WpEvent, again: boolean, from: From | null) => void
      onFirst?: () => void
    },
  ): Promise<void> {
    const { agent, type, mark, signal, onEvent, onFirst } = options
    let origin = ''
    const address = (id: string) => id.split('/').map(encodeURIComponent).join('/')
    // what the pages of one list read before they follow: the backlog is handed out with the handOut
    let reading: Promise<void>[] = []
    const update = everyPage((p, stop) => {
      const there = p.dir === proj.dir ? proj : projectAt(p.dir)
      if (!there) return
      reading.push(
        liveForAgent(there, signal ? AbortSignal.any([stop, signal]) : stop).then(isForAgent => {
          if (stop.aborted) return
          void handOut(
            there.eventsFile,
            { page: p.page, exact: true, type },
            // where it is, for a project served under a path (one of several): at `/` it is the project's own
            (e, again) =>
              onEvent(e, again, p.base ? { project: p.dir, url: `${origin}${p.base}/${address(e.pad)}` } : null),
            {
              forAgent: isForAgent,
              agent,
              mark,
              readerOnly: true,
              notReceivedByOthers: true,
              signal: signal ? AbortSignal.any([stop, signal]) : stop,
            },
          )
        }),
      )
    })
    let first = true
    await listen(
      {
        // held at its server, across every project it serves
        at: async () => {
          const at = await options.at()
          origin = at ? new URL(at).origin : ''
          return origin || null
        },
        query: { unfollowed: '1', ...(type && { type }), ...(agent && { agent }) },
        onPages: pages => {
          reading = []
          update(pages)
          if (!first) return
          first = false
          void Promise.all(reading).then(() => onFirst?.())
        },
        signal,
      },
      { orNone: true },
    )
  }

  return {
    needProject,
    filter,
    ensureServer,
    startServer,
    needServer,
    pageIn,
    placeOf,
    writePage,
    stdin,
    readInput,
    remoteCall,
    isRemotePad,
    eventData,
    serverOf,
    anchorsAt,
    checkAnchor,
    checker,
    refuseBrokenMessage,
    api,
    askInProcess,
    loaded,
    projectConfig,
    tellRemoved,
    liveForAgent,
    rolesOf,
    hearingIn,
    followPage,
    whoAmI,
    whoAmIWithSession,
    currentSession,
    pageStatus,
    status,
    holdUnfollowed,
  }
}

/** What a command gets: the command line's parts and the helpers. */
export type Ctx = Base & ReturnType<typeof createContext>
