/**
 * The command line, callable from code and tests.
 *
 * The command line, callable: `run(args, io)` runs one command as `workpad <args>` would, and
 * returns its exit code. bin/workpad.ts is the process around it; a test calls it in-process for a
 * command that finishes (no wait), its standard input given as `stdin`: no process to start, nor
 * its modules to load again.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { parseArgs } from 'node:util'
import { Console } from 'node:console'
import { fileURLToPath } from 'node:url'
import {
  pageId,
  findProjectDir,
  linkedWorktree,
  noProject,
  project as projectAt,
  configFileIn,
  resolveProject,
  type Project,
} from './config.ts'
import {
  appendEvent,
  read,
  readEvents,
  follow,
  matches,
  handledIds,
  handle,
  pruneEvents,
  editEvent,
  handOut,
  SUBSCRIBE,
  NAME,
  namesOf,
  rewrite,
  type EventFilter,
  forAgent,
  fromReader,
  receivedBy,
  agentsMessage,
  subscriptions,
  takesUnfollowed,
  UNSUBSCRIBE,
  currentId,
} from './events.ts'
import { movePage, movedLine, type Followed } from './move.ts'
import { checkRole, hearing, heardText, parseValues, ROLE, sameRole, type Roles } from './roles.ts'
import { BUILTIN_COMMANDS, createConfigLoader, pluginDir } from './loader.ts'
import { withAssetsDir } from './assets.ts'
import { pluginCommands, parseCommandArgs, usage, pluginCommandHelp, asksHelp } from './plugins.ts'
import { commandHelp, commandList } from './help.ts'
import { bodyOf, fetchTarget, parseFetchArgs, printResponse } from './fetch.ts'
import { archivePage } from './archive.ts'
import { migrateLog } from './migrate-log.ts'
import { OLD, machineSteps, oldProjectDir, projectSteps } from './rename.ts'
import { unifiedDiff } from './diff.ts'
import { anchorsOf, closest, dockQuery, hashOf, nearest, type Anchor } from './anchors.ts'
// What reads or rewrites a page's markdown (set.ts, thread.ts, migrate.ts, pages/markdown.ts,
// plugins/task/migrate.ts) and gone.ts, which reads frontmatter, are imported by the commands that
// use them, where they run: they load the markdown stack, about half of a command's start, which a
// hook, a listen or an append never needs (DESIGN.md, Load only what's needed).
import type { Change, Place } from './set.ts'
import { projectToken } from './auth.ts'
import { PACKAGE_DIR, packagePath } from './package.ts'
import {
  alive,
  isShared,
  projectServer,
  recordedOrigin,
  recordedPid,
  serverFileChanges,
  sharedServer,
  slowLookup,
  stuck,
  stuckAt,
} from './running.ts'
import { machineDir, machineServerFile, matchesEntries, readMachineConfig, serverPaths, stateDir } from './entries.ts'
import { compareVersions, VERSION } from './package.ts'
import { answersFor, chatsToReply, formOfChat, refusal, replyTo, statusLines, toHandle, waitingOpen, whose } from './status.ts'
import { holdForms, releaseForms, settleForms } from './formstate.ts'
import { client, probe } from './api.ts'
import { everyPage, everyProject, holdChannel, listen } from './listen.ts'
import { lastTurnEnd, turnStart } from './turns.ts'
import { backlogText, talkedForms, talkedMark } from './agents.ts'
import { channelOf, requestMove } from './channel-moves.ts'
import { line as taskLine, running as runningTasks } from '../plugins/task/state.ts'
import { keepLocalImages, withImagePaths } from '../plugins/chat/uploads.ts'
import { giveStdin, readStdin } from './stdin.ts'
import { timer } from './timers.ts'
import { filesThroughStdin, remoteAddress, runRemote, type Remote } from './remote.ts'
import type { CheckedPage, CommandContext, Listener, PageStatus, Plugin, WpEvent } from './define.ts'

/** The command line program (bin/workpad.ts) for this build: the server and its waits start it again. */
const CLI = fileURLToPath(new URL(`../bin/workpad${path.extname(fileURLToPath(import.meta.url))}`, import.meta.url))

/**
 * What an old `workpad progress <page> <id> …` is as a task list's command: `task done` or `task
 * failed` for an end, else `task log`, with the same words.
 */
export function progressAsTask(args: string[]): string {
  const quote = (a: string) => (/^[\w./:@%+=,-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`)
  const [page, id, first, ...rest] = args
  if (!page || !id) return 'workpad task log <page> <id> [<n>/<total>] "<note>"'
  const words = first === 'done' || first === 'failed' ? [first, page, id, ...rest] : ['log', page, id, ...(first ? [first] : []), ...rest]
  return ['workpad', 'task', ...words.map(quote)].join(' ')
}

/** Where a command runs, and where what it prints goes. */
export interface Io {
  /** the folder it starts in */
  cwd: string
  env: NodeJS.ProcessEnv
  stdout: NodeJS.WritableStream
  stderr: NodeJS.WritableStream
  /** what it reads as standard input (`--file -`, `fetch -d @-`); none given: the process's own */
  stdin?: string | Uint8Array
  /**
   * How it exits: the process's exit for the program, which a command that keeps running (a wait)
   * calls from a callback too. Without it, an exit ends the command with its code.
   */
  exit?: (code: number) => never
}

/** An exit of a command run in-process: what run() returns its code by. */
class Exit {
  code: number
  constructor(code: number) {
    this.code = code
  }
}

/**
 * Run `workpad <args>`: its exit code, once it finished. In-process (no `io.exit`) the process's
 * console, environment, folder and standard input (readStdin(), when `io.stdin` is given) are the
 * command's while it runs, for the plugins it loads print and read them too, and they are put back
 * after: one command at a time, and only one that finishes without a callback exiting for it later
 * (a wait); those run as a process.
 */
export async function run(args: string[], io: Io): Promise<number> {
  // typed as never-returning by its declaration, so that what follows a call is unreachable to tsc
  const exit: (code: number) => never = code => {
    if (io.exit) return io.exit(code)
    throw new Exit(code)
  }
  let exitCode = 0
  const own = !io.exit
  const before = own
    ? { console: globalThis.console, env: process.env, cwd: process.cwd(), stdin: giveStdin(io.stdin) }
    : null
  if (own) {
    globalThis.console = new Console(io.stdout, io.stderr)
    process.env = { ...io.env }
    process.chdir(io.cwd)
  }
  try {
    await command()
  } catch (err) {
    if (err instanceof Exit) return err.code
    console.error(`workpad: ${(err as Error)?.message ?? err}`)
    if (own) return 1
    return exit(1)
  } finally {
    if (before) {
      globalThis.console = before.console
      process.env = before.env
      process.chdir(before.cwd)
      giveStdin(before.stdin)
    }
  }
  return exitCode

  async function command() {
    // a failing command prints its message, not a stack trace
    const fail = (err: unknown): never => {
      console.error(`workpad: ${(err as Error)?.message ?? err}`)
      return exit(1)
    }

    const HELP = `workpad — markdown pages in the browser, what the reader does on them as events in an ndjson log

${commandList()}

\`workpad <command> --help\` says what a command takes and does, and does nothing else.
\`workpad --version\` prints the version of workpad that runs.

Every command works on the project of the current folder: the nearest folder upward with a
.workpad/ folder (in a git worktree, its main checkout's, unless it has pages of its own).
\`workpad -C <folder> <command>\` runs as if started in that folder, as \`git -C\` does: another
project's board, without cd. \`WORKPAD_PROJECT=<folder>\` does the same for scripts and spawned
agents; -C wins over it. \`-C <host>:<path>\` (as scp names a folder: \`-C mini:~/rg/develop\`) runs the
command on that machine's board, by its own workpad over ssh; a file named with --file or
--text-file goes to it as standard input, and \`show\` and \`url\` print its URLs.
A project needs no config: .workpad/config.ts only says what differs from
the defaults (markdown with the built-in plugins). Each project runs its own server; its port is in .workpad/server.json.
A project the machine config's entries include (${machineDir()}/config.json) is served by the one shared
server instead, under its path (/<entry>/<folder>), with an index of every entry at /. An entry
{ "ssh": "mini", "port": 4779 } is another machine's board instead: the shared server keeps an ssh
tunnel to it open at localhost:4779, and its overview lists that board's projects. It is started
outside the agents' sandboxes (\`workpad serve\` outside any project, or a login service), and
\`serve\` takes an older one over; commands never start it. A wait without a server waits for one.
A page appends events {id, ts, page, type, action, data} to .workpad/events.ndjson;
which types it sends is up to its plugins (\`workpad docs\` says). The project's plugins
can add commands and routes of their own (\`workpad fetch <plugin>/<path>\`): \`workpad help\`
in a project lists the commands, \`workpad docs <plugin>\` its routes.`

    // `workpad -C <folder> <command> …` (or `-C<folder>`): the command runs as if started there
    let argv = args
    let leadingC: string | undefined
    if (argv[0] === '-C') {
      if (argv.length < 2) fail(new Error('-C needs a folder'))
      leadingC = argv[1]
      argv = argv.slice(2)
    } else if (argv[0]?.startsWith('-C')) {
      leadingC = argv[0].slice(2)
      argv = argv.slice(1)
    }
    /**
     * Run the command on another machine's board (`-C mini:~/rg/develop`, src/remote.ts), by its
     * own workpad with the rest of the arguments, and exit as it did: nothing is looked up here.
     */
    const runThere = async (remote: Remote, rest: string[]): Promise<never> => {
      const sent = filesThroughStdin(rest, process.cwd())
      return exit(await runRemote(remote, sent.args, { stdout: io.stdout, stderr: io.stderr, stdin: sent.input ?? io.stdin }))
    }
    // a -C before the command hands off before anything else, --version and --help too: the
    // remote's answer them
    const leadingRemote = leadingC === undefined ? null : remoteAddress(leadingC, process.cwd())
    if (leadingRemote) await runThere(leadingRemote, argv)
    const [first, ...rest] = argv
    // `workpad --version` (or -v): which workpad runs, and nothing else (a linked checkout and an
    // installed one look alike otherwise)
    if (first === '--version' || first === '-v') {
      console.log(VERSION)
      exit(0)
    }
    // `workpad --help` and `-h`, where a command goes, ask for the help as `workpad help` does
    const cmd = first === '--help' || first === '-h' ? 'help' : first
    // a plugin's command parses its own arguments, and fetch takes curl's
    const parsed =
      cmd && (!BUILTIN_COMMANDS.has(cmd) || cmd === 'fetch')
        ? { values: {}, positionals: [], tokens: [] }
        : parseArgs({
            // where each option is (a -C after the command, below)
            tokens: true,
            // `append --settles` without names takes none: the form whose chat the message is in
            args:
              cmd === 'append'
                ? rest.map((a, i) =>
                    a === '--settles' && (i === rest.length - 1 || rest[i + 1]!.startsWith('-')) ? '--settles=' : a,
                  )
                : rest,
            allowPositionals: true,
            options: {
              // more than once for listen only: several pages at a time
              page: { type: 'string', multiple: true },
              type: { type: 'string' },
              data: { type: 'string' },
              timeout: { type: 'string' },
              since: { type: 'string' },
              last: { type: 'string' },
              follow: { type: 'boolean' },
              id: { type: 'string' },
              out: { type: 'string' },
              skip: { type: 'string' },
              help: { type: 'boolean', short: 'h' },
              write: { type: 'boolean' },
              read: { type: 'boolean' },
              full: { type: 'boolean' },
              // show and url: the window the URL docks (`task:<id>`, `chat:<name>`)
              dock: { type: 'string' },
              agent: { type: 'string' },
              role: { type: 'string' },
              set: { type: 'string', multiple: true },
              clear: { type: 'boolean' },
              wait: { type: 'boolean' },
              channel: { type: 'boolean' },
              unfollowed: { type: 'boolean' },
              all: { type: 'boolean' },
              file: { type: 'string' },
              'text-file': { type: 'string' },
              'replace-with': { type: 'string' },
              settles: { type: 'string' },
              // append: a chat message that is status, not prose (status.ts isQuiet)
              quiet: { type: 'boolean' },
              // where add and move put a block, and what set --replace replaces
              after: { type: 'string' },
              before: { type: 'string' },
              into: { type: 'string' },
              replace: { type: 'string' },
              'drop-answers': { type: 'boolean' },
              'keep-answers': { type: 'boolean' },
              'dry-run': { type: 'boolean' },
              json: { type: 'boolean' },
              // tick: the box turned back
              untick: { type: 'boolean' },
              // -C after the command, as before it
              C: { type: 'string', short: 'C' },
            },
          })
    const { values: opts, positionals } = parsed

    // -C after the command, or WORKPAD_PROJECT without a -C, naming another machine's folder: the
    // command runs there, without that -C (the remote is given its folder as a leading one)
    const trailingC = (opts as { C?: string }).C
    const given = leadingC === undefined ? (trailingC ?? (process.env.WORKPAD_PROJECT || undefined)) : undefined
    const remote = given === undefined ? null : remoteAddress(given, process.cwd())
    if (remote) {
      const c = parsed.tokens.findLast(t => t.kind === 'option' && t.name === 'C')
      const skip = c?.kind === 'option' ? (c.inlineValue ? 1 : 2) : 0
      await runThere(remote, c ? [first!, ...rest.slice(0, c.index), ...rest.slice(c.index + skip)] : argv)
    }

    // `workpad <command> --help` (or -h): that command's help, and nothing else: never run a
    // command that was only asked about (a wait would pick an answer up). A plugin's commands are
    // helped where they run (below).
    if (cmd && cmd !== 'help' && BUILTIN_COMMANDS.has(cmd) && (opts.help || (cmd === 'fetch' && asksHelp(rest)))) {
      console.log(await commandHelp(cmd))
      exit(0)
    }

    // The folder the command works from: -C, else WORKPAD_PROJECT, else the current one. The command
    // runs there, as `git -C` does: every lookup of the project (its pages, its server, the files
    // named on the command line) starts from it, and what it starts runs there too. The variable is
    // read once: what this command starts finds the folder as its own current one.
    if (leadingC !== undefined && trailingC !== undefined) fail(new Error('-C is given twice'))
    const start = resolveProject({ flag: leadingC ?? trailingC })
    process.chdir(start.folder)
    delete process.env.WORKPAD_PROJECT
    const project = projectAt(start.dir)

    /** Every --page given; only listen takes more than one. */
    const pagesGiven: string[] = (opts.page as string[] | undefined) ?? []
    if (pagesGiven.length > 1 && cmd !== 'listen') {
      console.error(`workpad: ${cmd} takes --page once; only listen takes several`)
      exit(1)
    }
    /** The one --page of a command that takes one. */
    const pageOpt: string | undefined = pagesGiven[0]

    /** The current project, or exit with how to make one. */
    function needProject(): Project {
      if (project) return project
      console.error(`workpad: ${noProject(start.folder, start.via)}.
Run \`workpad init\` in the folder that should become one.`)
      exit(1)
    }

    const filter = (): EventFilter => ({ page: pageOpt ? pageNow(needProject(), pageOpt) : undefined, type: opts.type })

    /**
     * The page a page or file named on the command line is now: as pageId, and for an id a page was
     * moved away from (`workpad mv`) with no page there now, where the page went (src/moves.ts).
     */
    function pageNow(proj: Project, target: string): string {
      const id = pageId(proj, target)
      // a page's path from the pages folder (`design/docking.md`) reads as a file of the repository from
      // the project's folder: the page it is when the repository has no such file and the pages do
      if (id.startsWith('-/') && !path.isAbsolute(target) && !fs.existsSync(path.join(proj.dir, id.slice(2)))) {
        const page = id.slice(2).replace(/\.md$/, '')
        if (fs.existsSync(path.join(proj.pagesDir, `${page}.md`))) return page
      }
      if (!id || id === '-' || id.startsWith('-/')) return id
      return currentId(readEvents(proj.eventsFile), id, x => fs.existsSync(path.join(proj.pagesDir, `${x}.md`)))
    }

    /** Every page of the project, by id. */
    function pageIds(proj: Project): string[] {
      const all = (dir: string, rel = ''): string[] =>
        fs.existsSync(dir)
          ? fs
              .readdirSync(dir, { withFileTypes: true })
              .flatMap(e =>
                e.isDirectory()
                  ? all(path.join(dir, e.name), `${rel}${e.name}/`)
                  : e.name.endsWith('.md')
                    ? [`${rel}${e.name.slice(0, -3)}`]
                    : [],
              )
          : []
      return all(proj.pagesDir).sort()
    }

    /**
     * The page a page or file named on the command line is (pageNow), and its file; refused when there
     * is no such file, naming the pages nearest by name: what writes to a page, or reads its markdown,
     * never goes to a page nobody shows.
     */
    function existingPage(proj: Project, target: string): { id: string; file: string } {
      const id = pageNow(proj, target)
      if (!id) throw new Error(`no page ${target}`)
      const file =
        id === '-' || id.startsWith('-/') ? path.join(proj.dir, id.slice(2)) : path.join(proj.pagesDir, `${id}.md`)
      if (fs.existsSync(file) && fs.statSync(file).isFile()) return { id, file }
      const near = closest(id, pageIds(proj)).filter(p => p !== id)
      throw new Error(
        `no page ${target} (${relFile(file)})${near.length ? `; nearest: ${near.join(', ')}` : ''}. Pages are named from ${relFile(proj.pagesDir)}, without .md; \`workpad new\` makes one`,
      )
    }

    /** The longest `workpad agent ping --wait` waits, turn or no turn: a background process never lingers. */
    const MAX_WAIT = 30 * 60_000

    /** How long a channel asked to move to a board has to come there, in seconds (the server pings it then). */
    const MOVE_WITHIN = 60

    /** What `workpad agent ping` says it did: pinged the session's channel, which moves here from `from`. */
    const pingedText = (from: string | null) =>
      from
        ? `pinged this session’s channel, which moves to this board from the one of ${from}: that board's answers no longer come to you`
        : 'pinged this session’s channel'

    /** The running server of this project: the URL it is served at, or null (see projectServer). */
    const running = (proj: Project): Promise<string | null> => projectServer(proj)

    /**
     * The pictures a message's text names on disk (`![](shot.png)`, from the working folder, or an
     * absolute path) kept for the chat (plugins/chat/uploads.ts), so they show on the page: at an
     * address under the base the server serves the project at.
     */
    async function keepImages(proj: Project, data: Record<string, unknown>) {
      if (typeof data.text !== 'string' || !data.text.includes('![')) return
      const at = await running(proj).catch(() => null)
      const base = at ? new URL(at).pathname.replace(/\/$/, '') : ''
      data.text = keepLocalImages(data.text, { cwd: process.cwd(), wp: proj.wp, base })
    }

    /**
     * This project's server, started in the background when it is not running. Under the shared server
     * nothing is started: it is started outside every agent's sandbox (a login service, or `workpad
     * serve` in a terminal), since it serves every project of the entries and runs their plugins; a
     * command inside one sandbox would start it boxed in there. Only `show` and a plugin's command that
     * asks for the server get here. @returns the URL it serves the project at
     */
    async function ensureServer(): Promise<string> {
      const proj = needProject()
      const shared = isShared(proj)
      const base = await running(proj)
      if (shared) {
        const server = await sharedServer(machineServerFile())
        if (base) {
          // an older one goes on serving: it is replaced by restarting it, from outside the sandboxes
          if (server && compareVersions(VERSION, server.version) > 0)
            console.error(
              `workpad: the shared server runs ${server.version}, this is ${VERSION}; restart it to upgrade (\`workpad serve\` takes it over)`,
            )
          return base
        }
        // the first ask timed out and this one was answered: the server is slow (busy), not missing the project
        const mine = server?.projects.find(p => p.dir === proj.dir)
        if (server && mine) {
          console.error(`workpad: the shared server at ${server.origin} was slow to answer; it serves this project`)
          return `${server.origin}${mine.base}`
        }
        const at = recordedOrigin(machineServerFile())
        const slow = !server && at && slowLookup(at, 'the shared server')
        if (slow) throw new Error(slow)
        if (!server && at && (await stuckAt(at))) throw new Error(stuck(at, 'its login service log'))
        throw new Error(
          server
            ? `the shared server at ${server.origin} does not serve ${proj.dir}; is it in an include of ${machineDir()}/config.json?`
            : `the shared server is not running. It is started outside the agents' sandboxes: as a login service, or with \`workpad serve\` in a terminal, outside any project`,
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
      const recorded = recordedPid(proj)
      if (recorded && recorded !== process.pid && alive(recorded)) {
        // a look every 200 ms, as many as fit in its wait (timers.ts): each waits for an answer too
        const looks = Math.ceil(timer('serverAnswer') / 200)
        for (let i = 0; i < looks; i++) {
          await changes.next(200)
          const base = await running(proj)
          if (base) return base
          if (!alive(recorded)) break
        }
        if (alive(recorded))
          throw new Error(`the server (pid ${recorded}) runs but doesn't answer; see ${proj.logFile}`)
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
      if (mine) {
        const log = fs.openSync(proj.logFile, 'a')
        const child = spawn(process.execPath, [CLI, 'serve'], {
          cwd: proj.dir,
          detached: true,
          stdio: ['ignore', log, log],
          env: process.env,
        })
        child.unref()
      }
      for (let i = 0; i < 75; i++) {
        await changes.next(200)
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
      if (isShared(proj)) {
        const at = recordedOrigin(machineServerFile())
        throw new Error(
          (at && slowLookup(at, 'the shared server')) ||
          (at
            ? `the shared server recorded at ${at} did not answer, or does not serve ${proj.dir}`
            : "the shared server is not running. It is started outside the agents' sandboxes: as a login service, or with `workpad serve` in a terminal, outside any project"),
        )
      }
      throw new Error('no server runs for this project; `workpad show <page>` starts it')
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

    /** The file a page or repository file of the project is: `README.md`, `plan`, `.workpad/pages/plan.md`. */
    function fileOf(proj: Project, target: string): string {
      const id = pageId(proj, target)
      if (!id) throw new Error(`no page ${target}`)
      return id === '-' || id.startsWith('-/') ? path.join(proj.dir, id.slice(2)) : path.join(proj.pagesDir, `${id}.md`)
    }

    /** What `--dry-run` shows: a unified diff for each changed block, headed by its anchor. */
    function printDiffs(changes: Change[]) {
      for (const c of changes) {
        const diff = unifiedDiff(hashOf(c.block.id), c.before, c.after)
        if (diff) console.log(diff)
      }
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
      const { answeredText, answersLost, droppedWith, ticksLost } = await import('./set.ts') // loaded here: see the imports
      if (opts['drop-answers'] && opts['keep-answers']) throw new Error('give --drop-answers or --keep-answers, not both')
      const events = read(proj.eventsFile).events.filter(e => e.page === page.id)
      const lost = answersLost(source, next, events)
      // a ticked step is work done, as an answer is said: taking it off needs --drop-answers too
      const ticks = ticksLost(source, next)
      const ticked = ticks.length
        ? `the ticked step${ticks.length === 1 ? '' : 's'} ${ticks.map(t => hashOf(t.id)).join(', ')}`
        : ''
      if (ticked && !opts['drop-answers']) {
        if (dry) return `; refused as it stands: it takes ${ticked} off, so it needs --drop-answers`
        throw new Error(
          `this takes ${ticked} off ${page.id}: work done, kept on the page. Nothing was written. --drop-answers takes ${ticks.length === 1 ? 'it' : 'them'} off all the same; \`workpad tick --untick\` unticks one instead`,
        )
      }
      // a dry run writes and prunes nothing: it says what the log holds of what would go
      if (dry) {
        if (!lost.length) return ''
        if (opts['keep-answers']) return `; the log keeps what it holds of ${answeredText(lost)}`
        if (opts['drop-answers']) return `; --drop-answers would remove from the log what it holds of ${answeredText(lost)}`
        return `; refused as it stands: the log holds what was said in ${answeredText(lost)}, so it needs --drop-answers or --keep-answers`
      }
      if (lost.length && !opts['drop-answers'] && !opts['keep-answers'])
        throw new Error(
          `this takes ${answeredText(lost)} off ${page.id}, and the log holds what was said there. Nothing was written. Say what becomes of it: --drop-answers removes it from the log, --keep-answers leaves it there (\`workpad check\` then lists the chat as one the page no longer shows)`,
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
     * An event's data as the command line gives it: JSON from --data or --file (a file, or - for standard
     * input), with --text-file's contents (a file, or -) as its `text`. Nothing given: undefined.
     */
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

    /** The anchors of a page as its server renders it (src/anchors.ts). */
    async function anchorsAt(base: string, id: string): Promise<Anchor[]> {
      const res = await fetch(`${base}/api/wp/render?page=${encodeURIComponent(id)}`)
      if (!res.ok) throw new Error(`no page ${id} at ${base}`)
      return anchorsOf(((await res.json()) as { html?: string }).html ?? '')
    }

    /** Is `anchor` on the page (a chat message by its event)? Else exit 1, saying what is. */
    async function checkAnchor(proj: Project, base: string, id: string, anchor: string) {
      const message = /^message:(.+)$/.exec(anchor)?.[1]
      if (message) {
        if (readEvents(proj.eventsFile).some(e => e.id === message && e.page === id)) return
        console.error(`workpad: no chat message ${message} on ${id}`)
        exit(1)
      }
      const anchors = await anchorsAt(base, id)
      if (anchors.some(a => a.id === anchor)) return
      console.error(
        `workpad: no anchor ${hashOf(anchor)} on ${id}${anchors.length ? `; there are:\n${anchors.map(a => `  ${hashOf(a.id)}`).join('\n')}` : ''}`,
      )
      exit(1)
    }

    /**
     * A page as its server renders it, for a check: GET /api/wp/render, or POST with a source not
     * written yet.
     */
    type RenderedForCheck = { html?: string; notices?: string[]; data?: unknown }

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
            anchorsAt(base, page).then(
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
          if (!has) out.push(`a link to \`${page}${hashOf(anchor)}\`: there is no page ${page}`)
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
      const pluginProblems = async (page: CheckedPage): Promise<string[]> =>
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
            ...(await pluginProblems({ id, html: body, data, events: events.filter(e => e.page === id) })),
          ]),
        ]
      }
      /**
       * What is wrong in a message an agent sends on page `id` (a chat message, a comment's reply),
       * rendered as it will show there: what its render says (`notices`), the errors its blocks show in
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
            ...notices.filter(n => !n.startsWith('config: ') && !n.startsWith('a link to `#')),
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
    async function refuseBrokenMessage(proj: Project, page: string, type: string, text: string, label: string, nothing: string) {
      if (type !== 'chat:message' || !text.trim()) return
      const base = await ensureServer()
      const res = await fetch(`${base}/api/wp/blocks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page, texts: [text] }),
      })
      if (!res.ok) throw new Error(`the server could not render the message: ${(await res.text()) || res.statusText}`)
      const out = (await res.json()) as { html?: string[]; problems?: string[][] }
      const check = await checker(proj, base)
      const problems = await check.messageProblems(page, out.html?.[0] ?? '', out.problems?.[0] ?? [])
      if (!printProblems(label, problems)) return
      console.error(`workpad: the message has problems; ${nothing}. Fix them and send it again`)
      exit(1)
    }

    /** A page's problems as `workpad check` prints them, under its id: how many. */
    function printProblems(id: string, problems: string[]): number {
      if (problems.length) console.log(`${id}\n${problems.map(p => `  ${p.replace(/\n/g, '\n    ')}`).join('\n')}`)
      return problems.length
    }

    /** Is there a page (a markdown file) in this folder or below it? */
    function hasPages(dir: string): boolean {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return false
      }
      return entries.some(e =>
        e.isDirectory() ? !e.name.startsWith('.') && hasPages(path.join(dir, e.name)) : e.name.endsWith('.md'),
      )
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

    /** How long a command waits for a server too busy to answer (a status over many pages can take seconds). */
    const BUSY_WAIT = 30_000

    /**
     * The running server of `proj`, or null when none runs. One that accepts connections and gives its
     * health check no answer in time is busy, its event loop blocked by a slow request: it is waited
     * for, up to BUSY_WAIT, then said to be stuck. Taken for none, a question would be answered without
     * it, by a server in this process that knows nobody who listens.
     */
    async function runningOrBusy(proj: Project): Promise<string | null> {
      const base = await running(proj)
      if (base) return base
      const shared = isShared(proj)
      const at = recordedOrigin(shared ? machineServerFile() : proj.serverFile)
      if (!at) return null
      // its name still being looked up: not answered in this process either, as for a busy one
      const slow = slowLookup(at, shared ? 'the shared server' : 'the server')
      if (slow) throw new Error(slow)
      const deadline = Date.now() + BUSY_WAIT
      while (await stuckAt(at))
        if (Date.now() > deadline) throw new Error(stuck(at, shared ? 'its login service log' : proj.logFile))
      // it answers now (or nothing is there): whether it is this project's
      return running(proj)
    }

    async function askInProcess(route: string): Promise<Response> {
      // a project without pages has nothing open: no need to load its config to say so (the hooks ask
      // on every prompt, in every project, most of which have no pages)
      if (route.startsWith('/api/wp/status') && !hasPages(needProject().pagesDir)) return Response.json([])
      const { createServer } = await import('../src/server.ts')
      const server = createServer(needProject())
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

    function init(name: string | undefined) {
      const dir = process.cwd()
      const wp = path.join(dir, '.workpad')
      if (fs.existsSync(wp)) {
        // a git worktree whose .workpad/ came with the checkout uses its main checkout's board
        // (findProjectDir): its own pages folder makes it a board of its own
        const worktree = linkedWorktree(dir)
        if (worktree?.root === dir && !fs.existsSync(path.join(wp, 'pages'))) {
          fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
          console.log(
            `project: ${wp}\n  a board of its own now, not ${worktree.main}'s: its pages go in ${path.join(wp, 'pages')}`,
          )
          return
        }
        console.log(`already a project: ${wp}`)
        return
      }
      // the home folder is no repository: serving and watching all of it would be slow and expose everything
      const home = dir === os.homedir()
      // a name other than the folder's
      const named = name && name !== path.basename(dir)
      fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
      // a config only for what differs from the defaults
      if (named || home)
        fs.writeFileSync(
          path.join(wp, 'config.ts'),
          `import { defineConfig } from '@bigmistqke/workpad'

export default defineConfig({
${named ? `  name: '${name}',\n` : ''}${home ? '  // only .workpad/ is served: this folder is not a repository\n  files: false,\n' : ''}})
`,
        )
      fs.writeFileSync(
        path.join(wp, '.gitignore'),
        `# pages are working documents; remove this line to keep them in git
pages/
# pages that did their job, kept with their answers by \`workpad archive\`
archive/
# events from the pages (and which ones an agent received), and the running server's port and output
events.ndjson
server.json
server.log
server.lock
# the secret for anything that runs code (a plugin like the terminal)
token
`,
      )
      console.log(`project: ${wp}
  pages:     ${path.join(wp, 'pages')} (gitignored); \`workpad show <page>\` starts the server
  config:    ${configFileIn(wp) ?? `none: the defaults (markdown with the built-in plugins); add ${path.join(wp, 'config.ts')} to change them`}`)
    }

    // ---- status ------------------------------------------------------------------------------------

    const relFile = (file: string) => path.relative(process.cwd(), file) || file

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
        console.error(`workpad: the config didn't load, so no plugin heard of the events removed: ${(err as Error).message}`)
        return
      }
      for (const p of plugins) {
        if (!p.removed) continue
        const ctx = withAssetsDir({ project: { name: proj.name, dir: proj.dir, wp: proj.wp } }, proj.wp, p.name)
        try {
          await p.removed(events, ctx)
        } catch (err) {
          console.error(`workpad: plugin ${p.name}, on the events removed: ${(err as Error).message}`)
        }
      }
    }

    /**
     * What the config is made of, as modification times: the config file and the local plugins in
     * `.workpad/plugins/`. A different stamp means a command that runs for long (the channel) has an
     * old config.
     */
    function configStamp(proj: Project): string {
      const dir = path.join(proj.wp, 'plugins')
      let local: string[] = []
      try {
        local = (fs.readdirSync(dir, { recursive: true }) as string[])
          .filter(f => /\.(ts|js|mjs|mts)$/.test(f))
          .map(f => path.join(dir, f))
      } catch {
        /* no local plugins */
      }
      return [proj.configFile, ...local]
        .filter((f): f is string => !!f)
        .map(f => {
          try {
            return `${f}@${fs.statSync(f).mtimeMs}`
          } catch {
            return ''
          }
        })
        .join('|')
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

    /**
     * Who runs this command: `--agent`, else `WORKPAD_AGENT`, else the agent session a plugin names; null
     * when none says (a bare process). Any harness, a shell or a script can name itself with the first
     * two: a plugin only fills it in for the agent programs it knows.
     */
    /**
     * Subscribe `agent` to `page`, unless it is already (or nobody says who it is). `{ own: true }`: a
     * page it made, showed or checked, which a role hears only with `own` (roles.ts); a subscription by
     * name (a listen) covers that one, not the other way round.
     */
    function subscribe(proj: Project, page: string, agent: string | null, data?: Record<string, unknown>) {
      if (!agent) return
      const already = subscriptions(readEvents(proj.eventsFile)).some(
        e => e.page === page && e.by === agent && (!!data?.own || !e.data?.own),
      )
      if (!already) appendEvent(proj.eventsFile, { page, type: SUBSCRIBE, ...(data ? { data } : {}) }, 'cli', agent)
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
     */
    async function followPage(proj: Project, base: string, page: string) {
      if (!page) return
      const agent = await whoAmI(proj)
      if (!agent || !fs.existsSync(fileOf(proj, page))) return
      // heard already: by its role, or a subscription (by name, from a page above it, every page);
      // heard through '*' alone (only from then on: Hearing.fresh) isn't the agent's yet: showing or
      // checking it makes it so, and its channel brings what waited there before too
      const before = await hearingIn(proj)
      const already = before.hears(agent, page) && before.fresh(agent, page) === null
      if (!already) subscribe(proj, page, agent, { own: true })
      const heard = await hearingIn(proj)
      if (!heard.hears(agent, page)) {
        // a role that doesn't hear its own pages: the page is its own, and nothing of it reaches it
        const r = heard.role(agent)!
        console.error(
          `you don't hear ${page}: your role ${r.role} hears ${heardText(heard.entries(agent) ?? [])}, not the pages you made, showed or checked`,
        )
        return
      }
      const get = async (route: string) => {
        try {
          const res = await fetch(`${base}${route}`, { signal: AbortSignal.timeout(5000) })
          return res.ok ? await res.json() : null
        } catch {
          return null
        }
      }
      const [status, channels, listening] = (await Promise.all([
        get(`/api/wp/status?page=${encodeURIComponent(page)}`),
        get('/api/wp/channels'),
        get(`/api/wp/listeners?page=${encodeURIComponent(page)}`),
      ])) as [PageStatus[] | null, { session: string; confirmed: boolean }[] | null, Listener[] | null]
      const p = status?.find(s => s.page === page)
      const waiting = p ? answersFor(p).length : 0
      const answers = `${waiting} answer${waiting === 1 ? '' : 's'} waiting there`
      const how = channels?.some(c => c.session === agent && c.confirmed)
        ? `your channel brings what the reader sends there${waiting ? `, the ${answers} first` : ''}`
        : listening?.some(l => l.agent === agent && !l.unfollowed)
          ? `your listen there brings what the reader sends${waiting ? `, the ${answers} first` : ''}`
          : `nothing of yours listens on it here: \`workpad listen --wait --page ${relFile(fileOf(proj, page))}\` brings ${waiting ? `the ${answers}, then ` : ''}what the reader sends`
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
    async function pageStatus(proj: Project, target: string): Promise<PageStatus> {
      const id = pageNow(proj, target)
      const p = ((await api(`/api/wp/status?page=${encodeURIComponent(id)}`)) as PageStatus[]).find(s => s.page === id)
      if (!p) throw new Error(`no page ${id}`)
      return p
    }

    async function status() {
      const proj = needProject()
      const [pages, me]: [PageStatus[], string | null] = await Promise.all([
        api(`/api/wp/status${pageOpt ? `?page=${encodeURIComponent(pageNow(proj, pageOpt))}` : ''}`),
        whoAmI(proj),
      ])
      const events = readEvents(proj.eventsFile)
      const names = namesOf(events)
      const busy = pages.filter(p => answersFor(p, 'unreceived').length || waitingOpen(p).length)
      // the task lists running on the pages asked about (plugins/task), the latest moved first
      const now = Date.now()
      const runs = runningTasks(events).filter(r => pages.some(p => p.page === r.page))
      if (!busy.length) console.log('nothing open: every question is answered, and every answer received')
      for (const p of busy) {
        console.log(`${p.page} (${whose(p, me, names)})`)
        for (const l of statusLines(p, relFile(p.file))) console.log(`  ${l}`)
      }
      if (runs.length) {
        console.log('running:')
        for (const r of runs)
          console.log(
            `  ${r.page}: ${taskLine(r, now)}${r.by ? ` (${r.by === me ? 'you' : (names.get(r.by) ?? r.by)})` : ''}`,
          )
      }
    }

    switch (cmd) {
      case 'serve': {
        // outside any project, with a machine config: the shared server (to start at login, say)
        if (!project && readMachineConfig()) {
          const { startShared } = await import('../src/serve.ts')
          await startShared()
          break
        }
        const proj = needProject()
        if (isShared(proj)) {
          // the shared server, for every entry's projects; it takes over from an older one itself
          const { startShared } = await import('../src/serve.ts')
          await startShared()
          break
        }
        const base = await running(proj)
        if (base) {
          console.error(`workpad: ${proj.name} is already served at ${base}`)
          exit(1)
        }
        // the server only for the commands that run one: every other command (the hooks' among them,
        // on every prompt) starts without it, a good part of its start-up time
        const { start } = await import('../src/serve.ts')
        await start(proj)
        break
      }
      case 'build': {
        // pages rendered once, as a static site: the config's `build`, with what is given here over it
        const proj = needProject()
        const { createServer } = await import('../src/server.ts') // as for serve: only when needed
        const server = createServer(proj)
        try {
          const result = await server.build({
            pages: positionals.length ? positionals : undefined,
            out: opts.out,
            skip:
              opts.skip != null
                ? opts.skip
                    .split(',')
                    .map(s => s.trim())
                    .filter(Boolean)
                : undefined,
          })
          for (const w of result.warnings) console.error(`workpad build: ${w}`)
          console.log(
            `built ${result.pages.length} page${result.pages.length === 1 ? '' : 's'} into ${path.relative(process.cwd(), result.out) || '.'}`,
          )
        } finally {
          server.close()
        }
        exit(0)
      }
      case 'init': {
        init(positionals[0])
        break
      }
      case 'root': {
        const dir = needProject().pagesDir
        fs.mkdirSync(dir, { recursive: true })
        console.log(dir)
        break
      }
      case 'new': {
        const { keepArchived } = await import('./gone.ts') // loaded here: see the imports
        // a page of its own: the exclusive create fails when the file exists, so two agents asking at once
        // never get the same page; the second gets name-2
        const name = (positionals[0] ?? '')
          .replace(/\\/g, '/')
          .replace(/\.md$/, '')
          .replace(/^\/+|\/+$/g, '')
        if (
          !name ||
          name.split('/').some(part => !part || part === '.' || part === '..' || part === '-' || part === '_')
        )
          throw new Error('usage: workpad new <name> [--file <file|->]   (a page name like plan or task/plan)')
        const proj = needProject()
        // with --file, its content: checked as the page would render before anything is written, so a
        // page with problems is never on the board, and its name is not taken (as visudo)
        const content = opts.file !== undefined ? readInput(opts.file, '--file') : null
        const base = content === null ? await running(proj) : await ensureServer()
        const check = content === null ? null : await checker(proj, base!)
        // a name with submits in the log stays taken after its page is deleted, so a new page never
        // receives the answers of an old one
        const answered = new Set(readEvents(proj.eventsFile).map(e => e.page))
        let made: { id: string; file: string } | null = null
        for (let n = 1; !made; n++) {
          const id = n === 1 ? name : `${name}-${n}`
          if (answered.has(id)) continue
          const file = path.join(proj.pagesDir, `${id}.md`)
          if (fs.existsSync(file)) continue
          if (check) {
            const res = await fetch(`${base}/api/wp/render`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ page: id, source: content }),
            })
            if (!res.ok) throw new Error(`the server could not render ${id}: ${(await res.text()) || res.statusText}`)
            let found = printProblems(id, await check.problemsOf(id, (await res.json()) as RenderedForCheck))
            for (const c of check.config) console.log(c)
            found += check.config.size
            if (found) {
              console.error(`workpad: ${id} has problems; nothing was written`)
              exit(1)
            }
          }
          // a page that went by hand and was archived under this name stays archived: the new page
          // gets none of its answers (src/gone.ts). Before the file is there, so a server seeing it
          // appear finds nothing to bring back
          keepArchived(proj.wp, id)
          fs.mkdirSync(path.dirname(file), { recursive: true })
          try {
            fs.writeFileSync(file, content ?? '', { flag: 'wx' })
            made = { id, file }
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
          }
        }
        // who made the page is subscribed to it: what is left on it is theirs to see to
        subscribe(proj, made.id, await whoAmI(proj), { own: true })
        // the reader's open tabs say a page was made (with no server running, none is open)
        if (base)
          await fetch(`${base}/api/wp/created`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ page: made.id }),
          }).catch(() => {})
        if (content === null) console.log(made.file)
        else {
          // as show: its URL, and the agent follows it
          console.log(`${base}/${made.id}`)
          await followPage(proj, base!, made.id)
        }
        break
      }
      case 'agent': {
        // Who you are on the boards (your id: --agent, WORKPAD_AGENT, or the session a plugin names),
        // and what goes with it: the name you give yourself, who else is around, and whether a plugin's
        // channel reaches you.
        const proj = needProject()
        const [sub, arg] = positionals
        const me = await whoAmI(proj)
        const nobody = () =>
          new Error(
            'nobody here: say who with --agent or WORKPAD_AGENT (or a plugin of the config names the session: claude(), opencode())',
          )
        if (!sub) {
          // who you are
          if (!me) throw nobody()
          const name = namesOf(readEvents(proj.eventsFile)).get(me)
          console.log(name ? `${name} (${me})` : `${me} (no name: workpad agent name <name>)`)
          break
        }
        if (sub === 'name') {
          // One name per agent, on no page: the one before goes, so they don't pile up; --clear drops it
          if (!me) throw nobody()
          if (!arg && !opts.clear) throw new Error('usage: workpad agent name <name> | --clear')
          rewrite(proj.eventsFile, e => (e.type === NAME && e.by === me ? null : e))
          if (opts.clear) console.log(`${me} has no name now`)
          else {
            appendEvent(proj.eventsFile, { page: '', type: NAME, data: { name: arg } }, 'cli', me)
            console.log(`${me} is ${arg} now`)
          }
          break
        }
        if (sub === 'list') {
          // everyone the board knows: who named itself, is subscribed to a page, wrote something, or
          // listens now
          const events = readEvents(proj.eventsFile)
          const names = namesOf(events)
          const heard = hearing(events, await rolesOf(proj))
          const subscribed = new Map<string, string[]>()
          const seen = new Set<string>()
          for (const e of events) if (e.by) seen.add(e.by)
          for (const e of subscriptions(events))
            subscribed.set(e.by!, [
              ...(subscribed.get(e.by!) ?? []),
              e.data?.unfollowed ? 'the pages no one follows (through its channel)' : e.page || 'every page',
            ])
          const listening = new Map<string, string[]>()
          const base = await running(proj)
          if (base)
            for (const l of (await (await fetch(`${base}/api/wp/listeners`)).json()) as Listener[])
              if (l.agent) {
                seen.add(l.agent)
                listening.set(l.agent, [...(listening.get(l.agent) ?? []), l.page || 'every page'])
              }
          if (!seen.size) {
            console.log('no agents on this board yet')
            break
          }
          for (const id of seen) {
            const who = `${names.get(id) ?? id}${names.has(id) ? ` (${id})` : ''}${id === me ? ' · you' : ''}`
            console.log(who)
            const r = heard.role(id)
            if (r)
              console.log(
                r.role === null
                  ? '  no role: hears every page, also those made later'
                  : `  role ${r.role}${
                      Object.keys(r.values).length
                        ? ` (${Object.entries(r.values)
                            .map(([k, v]) => `${k}=${v}`)
                            .join(', ')})`
                        : ''
                    }: hears ${heardText(heard.entries(id) ?? [])}`,
              )
            if (subscribed.has(id)) console.log(`  subscribed: ${[...new Set(subscribed.get(id))].join(', ')}`)
            if (listening.has(id)) console.log(`  listening: ${[...new Set(listening.get(id))].join(', ')}`)
            // subscribed and not listening: gone, or between turns; one that is gone is taken off with unsubscribe
            else if (subscribed.has(id) && base)
              console.log(`  not listening now (gone? \`workpad agent unsubscribe ${id}\` takes it off its pages)`)
          }
          break
        }
        if (sub === 'unsubscribe') {
          // An agent's subscriptions, taken off: one gone for good (a relay that stopped) stays a
          // subscriber of its pages otherwise. By its id or its name; the pages named, else all
          if (!arg) throw new Error('usage: workpad agent unsubscribe <agent> [--page <page>…]')
          const events = readEvents(proj.eventsFile)
          const byName = [...namesOf(events)].find(([, name]) => name === arg)?.[0]
          const agent = subscriptions(events).some(e => e.by === arg) ? arg : (byName ?? arg)
          const mine = subscriptions(events).filter(e => e.by === agent)
          const role = hearing(events).role(agent)
          if (!mine.length && (pagesGiven.length || !role)) throw new Error(`${arg} is subscribed to no page here`)
          const pages = [...new Set(pagesGiven.map(p => pageNow(proj, p)))]
          for (const page of pages)
            if (!mine.some(e => e.page === page))
              throw new Error(
                `${arg} isn't subscribed to ${page}: its pages are ${mine.map(e => e.page || 'every page').join(', ')}`,
              )
          if (pages.length)
            for (const page of pages)
              appendEvent(proj.eventsFile, { page: '', type: UNSUBSCRIBE, data: { agent, page } }, 'cli', me)
          else appendEvent(proj.eventsFile, { page: '', type: UNSUBSCRIBE, data: { agent } }, 'cli', me)
          const off = pages.length ? pages : [...new Set(mine.map(e => e.page || 'every page'))]
          if (off.length)
            console.log(`${arg} is off ${off.length === 1 ? off[0] : `${off.length} pages: ${off.join(', ')}`}`)
          // its role goes with all of them: it hears nothing more here until its next ping
          if (!pages.length && role) console.log(`${arg} has no role now${role.role ? ` (was ${role.role})` : ''}`)
          break
        }
        if (sub === 'ping') {
          // Does what a plugin pushes reach you? Without a code: ping your channels, which push a pong
          // with a code into the session; with the code from the pong: confirm it came
          // With --role (or WORKPAD_ROLE), and its values (--set name=value, WORKPAD_SET): what you hear
          // from now on (roles.ts). Without, a confirmed channel hears every page
          const code = arg
          if (!code && !me) throw nobody()
          const role = (opts.role as string | undefined) || process.env.WORKPAD_ROLE || null
          const values = parseValues((opts.set as string[] | undefined) ?? [], process.env.WORKPAD_SET)
          if (role) {
            // a config that fails to load names no roles: say why, not that there are none
            const { roles, errors } = await projectConfig(proj)
            if (errors.length)
              throw new Error(`the config failed to load: ${(errors[0] as Error)?.message ?? errors[0]}`)
            checkRole(roles, role, values)
          } else checkRole(new Map(), null, values)
          const base = await ensureServer()
          const pinged = Date.now()
          const ask = (extra: object = {}) =>
            fetch(`${base}/api/wp/ping`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ...(code ? { code } : { session: me }), ...(role && { role, values }), ...extra }),
            })
          let res = await ask()
          let body = (await res.json()) as { sent?: number; awaited?: boolean; confirmed?: boolean; error?: string; agent?: string }
          // No channel of this session's here, and one serving another board (`workpad -C <folder>
          // agent ping`, or back home): it is asked to move here (src/channel-moves.ts), and pinged once
          // its line comes, as the session start's ping is
          const away = !code && res.ok && !body.sent && !body.confirmed ? channelOf(me!) : null
          const moving = away && away.dir !== proj.dir ? away.dir : null
          if (away) {
            // one on its way here already (a ping before this one moved it) is waited for too
            if (moving) requestMove(me!, proj.dir)
            res = await ask({ within: MOVE_WITHIN })
            body = await res.json()
          }
          // a code no ping waits for any more, on a session whose channel is confirmed: the Stop hook
          // confirmed it already, by the pong in the conversation (plugins/claude)
          if (!res.ok && code && me) {
            const channels = (await api('/api/wp/channels')) as { session: string; confirmed: boolean }[]
            if (channels.some(c => c.session === me && c.confirmed)) {
              console.log('confirmed already: answers on your pages come to you, as the pong did.')
              break
            }
          }
          if (!res.ok)
            throw new Error(
              code
                ? `${body.error ?? res.statusText}: \`workpad agent ping\` sends a new one`
                : (body.error ?? res.statusText),
            )
          const who = body.agent ?? me
          // which pages that covers: what the agent hears (its role, or every page), the pages heard
          // now, and those with something waiting it doesn't hear, so "your pages" isn't taken for every page
          const covers = async () => {
            if (!who) return ''
            const pages = (await api('/api/wp/status')) as PageStatus[]
            const heard = await hearingIn(proj)
            const r = heard.role(who)
            const mine = pages.filter(p => p.subscribers.includes(who)).map(p => p.page)
            const others = pages
              .filter(p => !p.subscribers.includes(who) && (waitingOpen(p).length || answersFor(p, 'unreceived').length))
              .map(p => p.page)
            const what = !r
              ? 'the pages you made, showed, checked or listened on'
              : r.role === null
                ? 'every page, also those made later'
                : `what your role ${r.role}${
                    Object.keys(r.values).length
                      ? ` (${Object.entries(r.values)
                          .map(([k, v]) => `${k}=${v}`)
                          .join(', ')})`
                      : ''
                  } hears: ${heardText(heard.entries(who) ?? [])}`
            // what earlier sessions left waiting on the pages it hears only from now on: said, not pushed
            const backlog = backlogText(pages, readEvents(proj.eventsFile), heard, who)
            return [
              ` You hear ${what}: ${mine.length} page${mine.length === 1 ? '' : 's'} now${mine.length ? `: ${mine.join(', ')}` : ''}.`,
              others.length
                ? ` Not yours, with questions waiting: ${others.join(', ')}. \`workpad listen --channel --page <page>\` takes one on.`
                : '',
              backlog ? `\n${backlog}` : '',
            ].join('')
          }
          if (code) console.log(`confirmed: answers on your pages come to you now, as the pong did.${await covers()}`)
          else if (body.confirmed)
            console.log(`answers on your pages come to you already, through this session’s channel.${await covers()}`)
          else if ((body.sent || body.awaited) && opts.wait) {
            // run in the background: it ends, and so wakes the agent, when the pong it pushed is confirmed,
            // or when none came in time: then nothing brings answers here, and the agent listens instead.
            // The pong can't come before the session's turn ends, and the agent works on meanwhile: so
            // the timeout counts from the first turn end after the ping, as its plugin's hook records it
            // (turns.ts). A session whose turn ends aren't recorded counts from the ping. Either way it
            // gives up after MAX_WAIT, so it never lingers.
            console.log(
              `${pingedText(moving)}: a pong comes to you as a message; confirm it with the command it names`,
            )
            const timeout = opts.timeout ? Number(opts.timeout) * 1000 : 120_000
            const giveUp = pinged + MAX_WAIT
            const secs = `${Math.round(timeout / 1000)} s`
            /** the first turn end after the ping, once seen: the one a pong would have come at */
            let ended: number | null = null
            const poll = timer('pingPoll')
            for (;;) {
              await new Promise(r => setTimeout(r, poll))
              const channels = (await api('/api/wp/channels')) as { session: string | null; confirmed: boolean }[]
              if (channels.some(c => c.session === me && c.confirmed)) {
                console.log(`confirmed: answers on your pages come to you now.${await covers()}`)
                exit(0)
              }
              const turns = lastTurnEnd(proj.wp, me!)
              if (ended === null && turns?.ended != null && turns.ended >= pinged) ended = turns.ended
              const why =
                Date.now() >= giveUp
                  ? `no pong came within ${MAX_WAIT / 60_000} minutes`
                  : ended !== null && Date.now() >= ended + timeout
                    ? `no pong came within ${secs} after your turn ended`
                    : !turns && Date.now() >= pinged + timeout
                      ? `no pong came within ${secs}`
                      : null
              if (why) {
                console.log(
                  `${why}: nothing brings answers here. Listen for them (\`workpad listen --wait --page <file>\` in the background), and in Claude Code tell the user what \`workpad claude doctor\` says is wrong`,
                )
                exit(1)
              }
            }
          } else if (body.sent || body.awaited)
            console.log(
              `${pingedText(moving)}: a pong comes to you as a message, the way answers will, with the command that confirms it. It may only come once your turn has ended, so start no listen yet. Run \`workpad agent ping --wait\` in the background instead, and it ends when you confirmed the pong or when none came: then listen`,
            )
          else {
            console.log(
              'nothing brings answers to this session: listen for them (`workpad listen --wait --page <file>` in the background)',
            )
            exit(1)
          }
          break
        }
        throw new Error(
          'usage: workpad agent [name <name> | name --clear | list | unsubscribe <agent> [--page <p>…] | ping [<code> | --wait [--timeout <s>]]]',
        )
      }
      case 'show': {
        if (!positionals[0]) throw new Error('usage: workpad show <page|file> [<anchor>] [--dock <window>]')
        const base = await ensureServer()
        const id = pageId(project, positionals[0])
        const anchor = positionals.slice(1).join(' ').trim()
        if (anchor) await checkAnchor(project!, base, id, anchor)
        console.log(`${base}/${id}${dockQuery(opts.dock)}${anchor ? hashOf(anchor) : ''}`)
        // an agent shows its page: it follows it
        await followPage(project!, base, id)
        break
      }
      case 'url': {
        // a link to a page, or to a place on it: from the server's root by default, so it works through
        // whatever address the board is opened at; --full for outside a board (a terminal, a review)
        const target = positionals[0] ?? ''
        const { proj, id } = pageIn(target)
        const base = await serverOf(proj)
        const anchor = positionals.slice(1).join(' ').trim()
        if (anchor) await checkAnchor(proj, base, id, anchor)
        const link = `${base}/${id}${dockQuery(opts.dock)}${anchor ? hashOf(anchor) : ''}`
        console.log(opts.full ? link : link.slice(new URL(base).origin.length))
        break
      }
      case 'check': {
        // what is wrong on pages, as their server renders them: the notices above a page (Rendered.problems,
        // a config or its frontmatter), the errors blocks show in place (a diagram that doesn't parse),
        // broken links, and what the plugins find from the log (Plugin.check)
        const proj = needProject()
        const base = await serverOf(proj)
        const all = (dir: string, rel = ''): string[] =>
          fs
            .readdirSync(dir, { withFileTypes: true })
            .flatMap(e =>
              e.isDirectory()
                ? all(path.join(dir, e.name), `${rel}${e.name}/`)
                : e.name.endsWith('.md')
                  ? [`${rel}${e.name.slice(0, -3)}`]
                  : [],
            )
        const ids = positionals.length ? positionals.map(p => pageIn(p).id) : all(proj.pagesDir).sort()
        const { problemsOf, config } = await checker(proj, base)
        let found = 0
        for (const id of ids) {
          const res = await fetch(`${base}/api/wp/render?page=${encodeURIComponent(id)}`)
          if (!res.ok) {
            console.log(`${id}\n  no such page`)
            found++
            continue
          }
          found += printProblems(id, await problemsOf(id, (await res.json()) as RenderedForCheck))
        }
        // the config's errors are every page's: said once, at the end
        for (const n of config) console.log(n)
        found += config.size
        // an agent checks the page it wrote: it follows it. Only the pages named: a check of every
        // page makes none of them the agent's
        for (const p of positionals) {
          const { proj: of, id } = pageIn(p)
          await followPage(of, of.dir === proj.dir ? base : await serverOf(of), id)
        }
        if (!found) console.log(`nothing wrong on ${ids.length === 1 ? ids[0] : `${ids.length} pages`}`)
        else exit(1)
        break
      }
      case 'migrate': {
        const { migrateTasksFiles } = await import('../plugins/task/migrate.ts') // loaded here: see the imports
        const { migrateGone } = await import('./gone.ts') // loaded here: see the imports
        const { markdownFiles, migrate } = await import('./migrate.ts') // loaded here: see the imports
        // a project and machine still under the old name (whiteboard) moved to workpad's names, then
        // pages in an older syntax rewritten in the current one: a dry run unless --write
        const old = project ? null : oldProjectDir()
        const renames = [...(old ? projectSteps(old) : []), ...machineSteps()]
        for (const step of renames) {
          console.log(step.what)
          if (opts.write) step.run()
        }
        const pagesOf = (dir: string) => path.join(dir, opts.write ? '.workpad' : OLD, 'pages')
        const targets = positionals.length
          ? positionals
          : [project?.pagesDir ?? (old ? pagesOf(old) : needProject().pagesDir)].filter(t => fs.existsSync(t))
        const files = targets.flatMap(t => {
          if (!fs.existsSync(t)) throw new Error(`no such file or folder: ${t}`)
          return markdownFiles(t)
        })
        let changed = 0
        for (const file of files) {
          const before = fs.readFileSync(file, 'utf8')
          const { source, applied } = migrate(before)
          if (!applied.length) continue
          changed++
          if (opts.write) fs.writeFileSync(file, source)
          const what = applied.map(a => `${a.migration.name}${a.changes > 1 ? ` ×${a.changes}` : ''}`).join(', ')
          const rel = path.relative(process.cwd(), file)
          console.log(`${rel.startsWith('..') ? path.resolve(file) : rel}\n  ${what}`)
        }
        // and the project's log, its events in the shape this workpad reads (src/migrate-log.ts)
        const logFile = !positionals.length && project ? project.eventsFile : null
        const logged = logFile ? migrateLog(logFile, !!opts.write) : []
        if (logged.length) {
          const rel = path.relative(process.cwd(), logFile!)
          const what = logged.map(a => `${a.migration.name} ×${a.changes}`).join(', ')
          console.log(`${rel.startsWith('..') ? logFile : rel}\n  ${what}`)
        }
        // and the tasks files of an older workpad, a task list's plan and ticks as events in the log (plugins/task)
        const tasks = logFile ? migrateTasksFiles(project!.wp, logFile, !!opts.write) : []
        for (const t of tasks) {
          const rel = path.relative(process.cwd(), t.file)
          const what = t.skipped
            ? `left as it is: ${t.skipped}`
            : `a task:plan and ${t.ticks} task:tick${t.ticks === 1 ? '' : 's'} on ${t.page}, then the file removed`
          console.log(`${rel.startsWith('..') ? t.file : rel}\n  ${what}`)
        }
        // and the pages whose file went by hand with their events left in the log: archived as the
        // server does once they are gone a while, back if their file returns (src/gone.ts)
        const gone = logFile
          ? await migrateGone(project!, !!opts.write, async () => (await projectConfig(project!)).plugins)
          : []
        for (const g of gone)
          console.log(
            `${g.page}\n  its file is gone; ${g.events} event${g.events === 1 ? '' : 's'} ${g.file ? `archived in ${relFile(g.file)}` : 'to archive'}`,
          )
        const tasksMoved = tasks.filter(t => !t.skipped).length
        const pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`
        const folders = renames.filter(r => !r.what.startsWith(' ')).length
        const moved = folders ? `${folders} folder${folders === 1 ? '' : 's'}` : ''
        const tasksFiles = tasksMoved ? `${tasksMoved} tasks file${tasksMoved === 1 ? '' : 's'}` : ''
        const gonePages = gone.length ? pages(gone.length) : ''
        if (!changed && !moved && !logged.length && !tasksMoved && !gone.length) console.log(`nothing to migrate: ${pages(files.length)} in the current syntax`)
        else if (opts.write)
          console.log(
            [
              moved && `moved ${moved} to the new name`,
              changed && `migrated ${pages(changed)}`,
              logged.length && 'migrated the log',
              tasksFiles && `moved ${tasksFiles} into the log`,
              gonePages && `archived ${gonePages} whose file is gone`,
            ]
              .filter(Boolean)
              .join('; '),
          )
        else {
          const todo = [
            moved && `${moved} to move to the new name`,
            changed && `${pages(changed)} to migrate`,
            logged.length && 'the log to migrate',
            tasksFiles && `${tasksFiles} to move into the log`,
            gonePages && `${gonePages} whose file is gone to archive`,
          ].filter(Boolean)
          const how = moved
            ? 'does it'
            : `rewrites ${changed + (logged.length ? 1 : 0) + tasksMoved + gone.length === 1 ? 'it' : 'them'}`
          console.log(`${todo.join(' and ')}; workpad migrate --write ${how}`)
          exit(1)
        }
        break
      }
      case 'anchors': {
        const { blocksOf, selectBlocks } = await import('./set.ts') // loaded here: see the imports
        // what a page can be linked to: `#<id>` and what it is; with a selector, the blocks that fit
        const [target, selector] = positionals
        if (!target || positionals.length > 2) throw new Error('usage: workpad anchors <page|file> [<selector>] [--json]')
        const { proj, id } = pageIn(target)
        let anchors = await anchorsAt(await serverOf(proj), id)
        const file = fileOf(proj, target)
        const blocks = fs.existsSync(file) ? blocksOf(fs.readFileSync(file, 'utf8')) : []
        if (selector !== undefined) {
          if (!blocks.length && !fs.existsSync(file)) throw new Error(`no file ${relFile(file)} to select blocks in`)
          const chosen = new Set(selectBlocks(fs.readFileSync(file, 'utf8'), selector).blocks.map(b => b.id))
          anchors = anchors.filter(a => chosen.has(a.id))
        }
        if (opts.json) {
          // one object per block, in page order: `anchor` is what `set`, `get` and `remove` take
          const out = anchors.map(a => {
            const block = blocks.find(b => b.id === a.id)
            const name = a.kind === 'heading' ? a.id : a.id.slice(a.kind.length + 1)
            return { anchor: hashOf(a.id), type: a.kind, name, label: a.label, ...(block ? { attrs: block.attrs } : {}) }
          })
          console.log(JSON.stringify(out, null, 2))
          break
        }
        if (!anchors.length) console.error(`workpad: nothing on ${id} has an anchor`)
        for (const a of anchors)
          console.log(`${hashOf(a.id)}  ${a.kind}${a.label !== a.id.slice(a.kind.length + 1) ? `  ${a.label}` : ''}`)
        break
      }
      case 'get': {
        const { getBlocks, selectBlocks } = await import('./set.ts') // loaded here: see the imports
        // a page's markdown, or one block of it by name (a form, a heading's section, a named block), or
        // every block a selector fits, as written: to read a part of a page without its file, before
        // `set` replaces it
        const [target, name] = positionals
        if (!target) throw new Error('usage: workpad get <page|file> [<anchor|selector>]')
        const { file } = existingPage(needProject(), target)
        const source = fs.readFileSync(file, 'utf8')
        io.stdout.write(name ? `${getBlocks(source, selectBlocks(source, name).blocks)}\n` : source)
        break
      }
      case 'set': {
        const { blocksOf, selectBlocks, setBlocks, replaceInBlocks, replaceInBlock, setBlock } = await import('./set.ts') // loaded here: see the imports
        // a block of a page replaced by name (a form, a heading's section, a named block), with markdown
        // from a file or standard input, or one text in it replaced: found by parsing the page, never
        // by matching its text. A selector takes every block it fits: one write, all or nothing
        const [target, name, replacement] = positionals
        const replacing = opts.replace !== undefined
        if (!target || !name || replacing === (opts.file !== undefined) || (replacing && replacement === undefined))
          throw new Error(
            "usage: workpad set <page|file> <anchor|selector> (--file <file|-> | --replace '<old>' '<new>') [--all] [--dry-run] [--drop-answers | --keep-answers]",
          )
        const proj = needProject()
        const page = existingPage(proj, target)
        const source = fs.readFileSync(page.file, 'utf8')
        const { blocks, many, type } = selectBlocks(source, name)
        let next: string
        let changes: Change[]
        let summary: string
        if (!many) {
          // one anchor: as it always was, the text must be in the block exactly once
          const block = blocks[0]
          next = replacing
            ? replaceInBlock(source, name, opts.replace!, replacement!)
            : setBlock(source, name, readInput(opts.file!, '--file'))
          const now = blocksOf(next).find(b => b.id === block.id)
          changes = [{ block, before: source.slice(block.from, block.to), after: now ? next.slice(now.from, now.to) : '' }]
          summary = `${replacing ? 'changed' : 'replaced'} ${hashOf(block.id)} (${block.kind === 'heading' ? 'its section' : block.kind})`
        } else if (replacing) {
          const done = replaceInBlocks(source, blocks, opts.replace!, replacement!)
          next = done.source
          changes = done.changes
          summary = `changed ${done.changes.length} of ${done.total} ${type ?? 'block'}s (${done.without} without the text)`
        } else {
          if (blocks.length > 1 && !opts.all)
            throw new Error(
              `${name} fits ${blocks.length} blocks, and --file would put the same content in each:\n${blocks.map(b => `  ${hashOf(b.id)}  ${b.kind}`).join('\n')}\nNothing was written. Add --all if that is meant; \`--replace\` changes the text in each instead`,
            )
          const content = readInput(opts.file!, '--file')
          const done = setBlocks(source, blocks, content)
          next = done.source
          changes = done.changes
          summary = `replaced ${changes.length} ${type ?? 'block'}${changes.length === 1 ? '' : 's'}`
        }
        if (opts['dry-run']) {
          const said = await writePage(proj, page, source, next, true)
          printDiffs(changes)
          console.log(`${summary.replace(/^changed/, 'would change').replace(/^replaced/, 'would replace')} in ${relFile(page.file)}${said}; nothing was written`)
          break
        }
        const said = await writePage(proj, page, source, next)
        console.log(`${summary} in ${relFile(page.file)}${said}`)
        break
      }
      case 'add': {
        const { addBlock, findBlock } = await import('./set.ts') // loaded here: see the imports
        // markdown put in a page as a block of its own: next to a block, at the end of a container, or
        // at the end of the page
        const [target] = positionals
        if (!target || opts.file === undefined || positionals.length > 1)
          throw new Error(
            'usage: workpad add <page|file> [--after <anchor> | --before <anchor> | --into <anchor>] --file <file|->',
          )
        const proj = needProject()
        const page = existingPage(proj, target)
        const source = fs.readFileSync(page.file, 'utf8')
        const place = placeOf()
        fs.writeFileSync(page.file, addBlock(source, readInput(opts.file, '--file'), place))
        console.log(
          `added ${place ? `${place.where} ${hashOf(findBlock(source, place.anchor).id)}` : 'at the end'} of ${relFile(page.file)}`,
        )
        break
      }
      case 'remove': {
        const { selectBlocks, removeBlocks } = await import('./set.ts') // loaded here: see the imports
        // blocks taken off a page (one by name, or every one a selector fits); what the log holds of
        // their forms and chats is said for, once, for the lot
        const [target, name] = positionals
        if (!target || !name || positionals.length > 2)
          throw new Error('usage: workpad remove <page|file> <anchor|selector> [--dry-run] [--drop-answers | --keep-answers]')
        const proj = needProject()
        const page = existingPage(proj, target)
        const source = fs.readFileSync(page.file, 'utf8')
        const { blocks, type } = selectBlocks(source, name)
        const { source: next, changes } = removeBlocks(source, blocks)
        const what =
          changes.length === 1
            ? `${hashOf(changes[0].block.id)} (${changes[0].block.kind === 'heading' ? 'its section' : changes[0].block.kind})`
            : `${changes.length} ${type ?? 'block'}s`
        if (opts['dry-run']) {
          const said = await writePage(proj, page, source, next, true)
          printDiffs(changes)
          console.log(`would remove ${what} from ${relFile(page.file)}${said}; nothing was written`)
          break
        }
        const said = await writePage(proj, page, source, next)
        console.log(`removed ${what} from ${relFile(page.file)}${said}`)
        break
      }
      case 'move': {
        const { findBlock, moveBlock } = await import('./set.ts') // loaded here: see the imports
        // a block to another place on its page, as written: its forms and chats keep their names, and
        // with them their answers
        const [target, name] = positionals
        const place = placeOf()
        if (!target || !name || !place || positionals.length > 2)
          throw new Error(
            'usage: workpad move <page|file> <anchor|form> (--after <anchor> | --before <anchor> | --into <anchor>)',
          )
        const proj = needProject()
        const page = existingPage(proj, target)
        const source = fs.readFileSync(page.file, 'utf8')
        const block = findBlock(source, name)
        const to = findBlock(source, place.anchor)
        const said = await writePage(proj, page, source, moveBlock(source, name, place))
        console.log(`moved ${hashOf(block.id)} ${place.where} ${hashOf(to.id)} in ${relFile(page.file)}${said}`)
        break
      }
      case 'tick': {
        const { tickStep } = await import('./set.ts') // loaded here: see the imports
        // a step's box ticked (`[x]`), or with --untick turned back (`[ ]`): the page's markdown and
        // nothing else, no event. Never a form's choice, which is the reader's
        const [target, name] = positionals
        if (!target || !name || positionals.length > 2) throw new Error('usage: workpad tick <page|file> <anchor> [--untick]')
        const page = existingPage(needProject(), target)
        const source = fs.readFileSync(page.file, 'utf8')
        const done = tickStep(source, name, !opts.untick)
        const what = opts.untick ? 'unticked' : 'ticked'
        if (!done.changed) {
          console.log(`${hashOf(done.block.id)} is ${what} already in ${relFile(page.file)}; nothing was written`)
          break
        }
        fs.writeFileSync(page.file, done.source)
        console.log(`${what} ${hashOf(done.block.id)} in ${relFile(page.file)}`)
        break
      }
      case 'archive':
      case 'destroy': {
        // a page that has done its job: its file leaves the pages, and its events leave the log (answers,
        // chats, comments, what was read, received and handled), so it lingers neither as a page nor in
        // the log. Archived, the file is kept in .workpad/archive/ with what was answered on it
        // written in (src/archive.ts); destroyed, nothing is kept
        const target = positionals[0]
        if (!target) throw new Error(`usage: workpad ${cmd} <page|file>`)
        const proj = needProject()
        const id = pageNow(proj, target)
        if (id.startsWith('-/'))
          throw new Error(
            `${target} is a file of the repository, not a page: ${cmd} is for the pages in ${relFile(proj.pagesDir)}`,
          )
        const file = path.join(proj.pagesDir, `${id}.md`)
        const exists = fs.existsSync(file)
        const events = readEvents(proj.eventsFile).filter(e => e.page === id)
        if (!exists && !events.length) {
          console.error(`workpad: there is no page ${id}, nor events of it`)
          exit(1)
        }
        // an agent still waiting on it would wait on nothing
        const base = await running(proj)
        if (base) {
          try {
            const listening = (
              (await (await fetch(`${base}/api/wp/listeners?page=${encodeURIComponent(id)}`)).json()) as Listener[]
            ).filter(l => l.page === id)
            if (listening.length)
              console.error(
                `workpad: ${listening.length} still listen${listening.length > 1 ? '' : 's'} on ${id}; stop ${listening.length > 1 ? 'them' : 'it'}, ${listening.length > 1 ? 'they' : 'it'} will hear nothing more`,
              )
          } catch {
            /* the server is going: nothing to say */
          }
        }
        let kept = ''
        let removed: number
        if (cmd === 'archive') {
          const done = await archivePage({
            wp: proj.wp,
            eventsFile: proj.eventsFile,
            page: id,
            source: exists ? fs.readFileSync(file, 'utf8') : null,
            plugins: (await projectConfig(proj)).plugins,
          })
          kept = `, kept with its answers in ${relFile(done.file)}`
          if (exists) fs.rmSync(file)
          // archived, the page keeps what its events named (the archive holds them)
          removed = done.events.length
        } else {
          if (exists) fs.rmSync(file)
          const gone = pruneEvents(proj.eventsFile, id)
          await tellRemoved(proj, gone)
          removed = gone.length
        }
        console.log(
          `${cmd === 'archive' ? 'archived' : 'destroyed'} ${id}: ${exists ? 'removed its file' : 'it had no file'}${kept}, and ${removed} event${removed === 1 ? '' : 's'} from the log`,
        )
        break
      }
      case 'mv': {
        // a page to another id, with everything said on it: its file moves, and the log says so in one
        // event, through which what it holds of the page follows it (src/moves.ts). Through the
        // server when one runs, so who listens on the page goes along and open tabs follow it
        const [fromArg, toArg] = positionals
        if (!fromArg || !toArg || positionals.length > 2) throw new Error('usage: workpad mv <page|file> <new page>')
        const proj = needProject()
        const from = pageId(proj, fromArg)
        const to = pageId(proj, toArg)
        const me = await whoAmI(proj)
        const base = await running(proj)
        let moved: { from: string; to: string; follows: Followed }
        if (base) {
          const res = await fetch(`${base}/api/wp/move`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-workpad-token': projectToken(proj.wp) },
            body: JSON.stringify({ from, to, ...(me ? { agent: me } : {}) }),
          })
          const body = await res.json()
          if (!res.ok) throw new Error(body.error ?? res.statusText)
          moved = body
        } else moved = movePage(proj, from, to, me)
        console.log(movedLine(moved.from, moved.to, moved.follows))
        break
      }
      case 'prune': {
        // a page's events, gone from the log, the page kept: all of them (it starts over), or one type,
        // or one event
        const target = positionals[0]
        if (!target) throw new Error('usage: workpad prune <page|file> [--type <type>] [--id <event id>]')
        const proj = needProject()
        const id = pageNow(proj, target)
        const gone = pruneEvents(
          proj.eventsFile,
          id,
          e => (!opts.type || e.type === opts.type) && (!opts.id || e.id === opts.id),
        )
        await tellRemoved(proj, gone)
        const removed = gone.length
        const which = [opts.type && `of type ${opts.type}`, opts.id && `with id ${opts.id}`].filter(Boolean).join(', ')
        console.log(
          `pruned ${removed} event${removed === 1 ? '' : 's'} of ${id}${which ? ` (${which})` : ''} from the log; the page stays`,
        )
        break
      }
      case 'edit': {
        // an agent's own event, changed in place: --data is merged into its data
        const eventId = positionals[0]
        const data = eventData()
        if (!eventId || data === undefined)
          throw new Error(
            "usage: workpad edit <event id> --data <json> | --file <file|-> | --text-file <file|->   (merged into the event's data)",
          )
        const proj = needProject()
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('the data must be a JSON object')
        await keepImages(proj, data as Record<string, unknown>)
        // a chat message's new text is checked as append checks it: refused
        // with problems, the event left as it was
        const before = readEvents(proj.eventsFile).find(e => e.id === eventId)
        const text = (data as Record<string, unknown>).text
        if (before && !fromReader(before) && typeof text === 'string' && text !== before.data.text)
          await refuseBrokenMessage(
            proj,
            before.page,
            before.type,
            text,
            `${before.page}: the message ${eventId}`,
            'it was left as it was',
          )
        // its id, as append prints it: the agent just wrote what changed
        console.log(`edited ${editEvent(proj.eventsFile, eventId, data as Record<string, unknown>).id}`)
        break
      }
      case 'scroll': {
        // show the reader a place on a page they have open: every tab with it scrolls there
        const [target, ...where] = positionals
        const to = where.join(' ').trim()
        if (!target || !to) throw new Error('usage: workpad scroll <page|file> <heading, form name or text>')
        const proj = needProject()
        const id = pageNow(proj, target)
        const base = await needServer()
        // what the page shows, to say now when nothing on it matches
        const rendered = (await (
          await fetch(`${base}/api/wp/render?page=${encodeURIComponent(id)}`)
        )
          .json()
          .catch(() => null)) as { html?: string; data?: unknown } | null
        const text = (rendered?.html ?? '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&[a-z#0-9]+;/gi, ' ')
          .replace(/\s+/g, ' ')
          .toLowerCase()
        const named = new RegExp(`<form[^>]*\\bname="${to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(
          rendered?.html ?? '',
        )
        if (rendered && !named && !text.includes(to.replace(/\s+/g, ' ').toLowerCase())) {
          console.error(
            `workpad: nothing on ${id} matches ${JSON.stringify(to)} (a heading's text, a form's name, or text on the page)`,
          )
          exit(1)
        }
        const res = await fetch(`${base}/api/wp/scroll`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ page: id, to }),
        })
        const { tabs } = (await res.json()) as { tabs: number }
        if (!tabs) {
          // a tab may be open but not connected: a background tab connects again when it is shown, and
          // then scrolls there (the scroll is in the log)
          console.error(
            `workpad: no tab of ${id} is connected now; one that is open scrolls there once it is back (a background tab connects again when it is shown). \`workpad show ${target}\` prints its URL`,
          )
          exit(1)
        }
        console.log(`scrolled ${tabs} tab${tabs > 1 ? 's' : ''} of ${id} to ${JSON.stringify(to)}`)
        break
      }
      case 'docs': {
        // how pages are written and the menu: a line per block, grouped by what an agent wants to do.
        // `workpad docs <topic>`: one of the core's topics (docs/<topic>.md in the package), read
        // without a server; `workpad docs <block|plugin>`: the docs of the plugin that brings it;
        // --all: every topic and every plugin's
        const topicsDir = packagePath('docs')
        const topics = fs
          .readdirSync(topicsDir)
          .filter(f => f.endsWith('.md'))
          .map(f => f.slice(0, -3))
          .sort()
        const topic = (name: string) => fs.readFileSync(path.join(topicsDir, `${name}.md`), 'utf8').trim()
        if (positionals[0] && topics.includes(positionals[0])) {
          if (opts.all) throw new Error('docs takes a topic, a block or a plugin, or --all, not both')
          console.log(topic(positionals[0]))
          break
        }
        const info = await api('/api/wp/docs')
        for (const e of info.errors) console.error(`config error: ${e}`)
        const plugins: { name: string; blocks?: string[]; menu?: boolean }[] = info.plugins ?? []
        const asked = positionals[0]
        if (asked && opts.all) throw new Error('docs takes a block or plugin, or --all, not both')
        const only = asked && (plugins.find(x => x.name === asked) ?? plugins.find(x => x.blocks?.includes(asked)))
        if (asked && !only)
          throw new Error(
            `no topic, block or plugin named "${asked}" here: the topics are ${topics.join(', ')}, the blocks are on the menu (workpad docs), the plugins are ${plugins.map(x => x.name).join(', ')}`,
          )
        const shown = (x: { name: string }) => (only ? x.name === only.name : !!opts.all)
        if (!only)
          console.log(
            info.pages ? `${info.pages.trim()}\n` : 'The config failed to load, so pages show as their raw text.\n',
          )
        if (!only && !opts.all) {
          const rest = plugins.filter(x => !x.menu).map(x => x.name)
          if (rest.length) console.log(`Plugins with nothing on the menu: ${rest.join(', ')}.\n`)
          console.log(
            `How to write a block: workpad docs <block>, the docs of the plugin that brings it (a plugin by its name too). Working with the board: workpad docs <topic>, the topics ${topics.join(', ')}. Everything at once: workpad docs --all.`,
          )
        }
        if (opts.all) for (const t of topics) console.log(`<!-- topic: ${t} -->\n${topic(t)}\n`)
        for (const e of (info.plugins ?? []).filter(shown)) {
          console.log(`<!-- plugin: ${e.name} -->\n# Plugin: ${e.name}\n`)
          if (e.error) console.log(`It failed to load: ${e.error}\n`)
          if (e.docs) console.log(`${e.docs.trim()}\n`)
          if (e.events?.length) {
            console.log(
              'Events it writes (handed out: a `listen` on the page gets them, and `status` counts them; the others only when asked for by type):\n',
            )
            for (const v of e.events)
              console.log(
                `- \`${v.type}\`${v.handOut ? ' (handed out)' : ''}${v.description ? `: ${v.description}` : ''}`,
              )
            console.log()
          }
          for (const c of e.commands)
            console.log(`- \`workpad ${[c.name, c.usage].filter(Boolean).join(' ')}\`: ${c.description}`)
          if (e.routes.length)
            console.log(`\nRoutes (\`auth\`: needs the project's token, header \`x-workpad-token\`):\n`)
          for (const r of e.routes) {
            const takes = [
              r.body && `body ${JSON.stringify(r.body)}`,
              r.query && `query ${JSON.stringify(r.query)}`,
            ]
              .filter(Boolean)
              .join(', ')
            console.log(
              `- \`${r.method} ${r.path}\`${r.auth ? ' (auth)' : ''}: ${r.description}${takes ? ` (${takes})` : ''}`,
            )
          }
          console.log()
        }
        break
      }
      case 'events': {
        // the log as it is: every matching event, also the agent's own, and nothing marked received
        const f = filter()
        const log = needProject().eventsFile
        const { events, end } = read(log)
        let list = events.filter(e => matches(e, f))
        if (opts.since) {
          const i = list.findIndex(e => e.id === opts.since)
          const since = opts.since
          list = i >= 0 ? list.slice(i + 1) : list.filter(e => e.ts > since)
        }
        if (opts.last) list = list.slice(-Number(opts.last))
        for (const e of list) console.log(JSON.stringify(e))
        if (opts.follow)
          follow(log, end, e => {
            if (matches(e, f)) console.log(JSON.stringify(e))
          })
        break
      }
      case 'thread': {
        const { thread } = await import('./thread.ts') // loaded here: see the imports
        // an answer with its question: the form as written, the answers to it, and its chat (src/thread.ts)
        const eventId = positionals[0]
        if (!eventId) throw new Error('usage: workpad thread <event id>')
        const proj = needProject()
        // what the plugins say a chat's messages are about (PluginChats.context)
        await projectConfig(proj)
        const events = readEvents(proj.eventsFile)
        const event = events.find(e => e.id === eventId)
        if (!event) throw new Error(`no event ${eventId} in ${proj.eventsFile}`)
        const file = path.join(proj.pagesDir, `${event.page}.md`)
        const source = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
        console.log(
          thread(
            eventId,
            // the pictures its messages name, with where they are on disk (plugins/chat/uploads.ts)
            events.filter(e => e.page === event.page).map(e => withImagePaths(e, proj.wp)),
            source,
          ),
        )
        break
      }
      case 'settle': {
        const { chatNames } = await import('./pages/markdown.ts') // loaded here: see the imports
        const { setBlock } = await import('./set.ts') // loaded here: see the imports
        // questions a conclusion reached elsewhere answered (in a chat, the design moving on): settled,
        // they stop counting as unanswered (status, the page's counter, the turn-end check). The page's
        // forms named, or with --all every open (and held) one (asked for, so it's never run by
        // mistake); an answer after it opens one again (status.ts, SETTLE)
        const proj = needProject()
        const target = positionals[0]
        if (!target) throw new Error('usage: workpad settle <page|file> <form>… | --all')
        const p = await pageStatus(proj, target)
        const named = positionals.slice(1)
        if (named.length && opts.all) throw new Error('settle takes forms or --all, not both')
        if (!named.length && !opts.all)
          throw new Error(
            `name the forms to settle, or --all for every open one: open on ${p.page} ${p.open.length ? `are ${p.open.join(', ')}` : 'is none'}`,
          )
        // --replace-with: the form on the page becomes what was decided, in the same step. Made first,
        // so a form the page doesn't have settles nothing
        let replaced: string | null = null
        if (opts['replace-with'] !== undefined) {
          if (opts.all || named.length !== 1)
            throw new Error('--replace-with replaces one form: name it, without --all')
          const name = named[0]!
          // a form the reader answered stays: it folds into its box with their answer and its chat,
          // which is how the page shows the decision; a callout in its place would take them off it
          const answered = readEvents(proj.eventsFile).some(e => e.page === p.page && e.type === name && fromReader(e))
          if (answered)
            throw new Error(
              `the reader answered ${name} on ${p.page}: it stays, folded into its box with their answer. ` +
                `--replace-with is for a question nobody answered; change the text around the form instead`,
            )
          const source = fs.readFileSync(p.file, 'utf8')
          let markdown = readInput(opts['replace-with'], '--replace-with')
          // the form's chat stays where the form was, when it has messages: a chat block of its name
          // after the decision (unless the decision brings one), so it isn't left off the page
          const talked = readEvents(proj.eventsFile).some(
            e => e.page === p.page && e.type === 'chat:message' && e.data?.chat === name,
          )
          if (talked && !chatNames(markdown).includes(name))
            markdown = `${markdown.trimEnd()}\n\n::chat{name=${name}}\n`
          replaced = setBlock(source, `form:${name}`, markdown)
        }
        const { forms, skipped } = settleForms(proj.eventsFile, p, opts.all ? 'all' : named, await whoAmI(proj))
        for (const { name, state } of skipped) console.error(`workpad: ${name} isn't open (${state}): left as it is`)
        console.log(forms.length ? `settled on ${p.page}: ${forms.join(', ')}` : `nothing to settle on ${p.page}`)
        if (replaced !== null) {
          fs.writeFileSync(p.file, replaced)
          console.log(`replaced the form ${named[0]} on ${p.page}`)
        }
        break
      }
      case 'hold': {
        // a question that waits on something else than the reader (another merge, a decision
        // elsewhere): held, with why, it stops counting as waiting for them, and is open again once
        // released (status.ts, HOLD)
        const proj = needProject()
        const [target, ...rest] = positionals
        const reason = rest.length > 1 ? rest.at(-1)! : ''
        const forms = rest.slice(0, -1)
        if (!target || !forms.length || !reason.trim())
          throw new Error('usage: workpad hold <page|file> <form>… "<reason>"')
        const p = await pageStatus(proj, target)
        holdForms(proj.eventsFile, p, forms, reason, await whoAmI(proj))
        console.log(`held on ${p.page}: ${forms.join(', ')} (${reason.trim()})`)
        break
      }
      case 'release': {
        // held questions, open again
        const proj = needProject()
        const [target, ...forms] = positionals
        if (!target || !forms.length) throw new Error('usage: workpad release <page|file> <form>…')
        const p = await pageStatus(proj, target)
        releaseForms(proj.eventsFile, p, forms, await whoAmI(proj))
        console.log(`released on ${p.page}: ${forms.join(', ')}`)
        break
      }
      case 'handled': {
        // the agent acted on these answers: they are handled, and no wait hands them out again
        const proj = needProject()
        if (!positionals.length) throw new Error('usage: workpad handled <event id> [<event id>…]')
        // the plugins say which of their events want a reply in a chat instead (EventSpec.replyIn)
        await projectConfig(proj)
        const events = readEvents(proj.eventsFile)
        const handled = handledIds(events)
        const me = await whoAmI(proj)
        // every id known first, so a typo among them handles none, nor one of the reader's messages: a
        // chat message or a comment gets its answer where it was asked, a reply that handles it. Then
        // the ids it handled now, in one line: the marks themselves are the log's
        for (const id of positionals) {
          const event = events.find(e => e.id === id)
          if (!event) throw new Error(`no event ${id} in ${proj.eventsFile}`)
          const reply = replyTo(event)
          if (reply) throw new Error(reply)
        }
        const done: string[] = []
        for (const id of positionals) {
          const event = events.find(e => e.id === id)!
          if (handled.has(id)) console.error(`workpad: ${id} was handled already`)
          else {
            handle(proj.eventsFile, event, me)
            handled.add(id)
            done.push(id)
          }
        }
        if (done.length) console.log(`handled ${done.join(' ')}`)
        break
      }
      case 'listen': {
        // What happens on the pages for this identity (who runs it: --agent, WORKPAD_AGENT, a plugin's
        // session): the reader's answers and other agents' events, never its own; also those from
        // before; of the plugins' events, those they declare for an agent (see handOut). One it received
        // before and still not handled comes again, marked `"again": true`. It prints each as it comes
        // and runs on; with --wait it prints all there are and stops, or with none, the first to come;
        // with --channel it hands the pages over to the session's channel and stops. Any number listen
        // on a page, each hearing everything. Without --page: every page (in a project of the machine's
        // entries, every page of the entry). With --unfollowed: the pages no live session follows, for a
        // coordinator (holdUnfollowed).
        const proj = needProject()
        const f = filter()
        const { me: agent, session } = await whoAmIWithSession(proj)
        // what it wrote in its session, when WORKPAD_AGENT or --agent names it, is its own too
        const aliases = new Set(session ? [session] : [])
        if (opts.follow)
          throw new Error(
            'listen runs on by itself: --wait stops at the first answer, --channel hands over to the channel',
          )
        if (opts.wait && opts.channel) throw new Error('listen takes --wait or --channel, not both')
        if (opts.timeout && !opts.wait) throw new Error('--timeout goes with --wait')
        if (opts.unfollowed) {
          if (pagesGiven.length) throw new Error('--unfollowed takes the pages no one follows: no --page with it')
          if (opts.channel) await channelUnfollowed(proj, agent)
          else await unfollowedListen(proj, f.type ?? null, agent)
          break
        }
        if (opts.channel) {
          await channelListen(proj, agent)
          break
        }
        const entry = !f.page && isShared(proj) ? matchesEntries(readMachineConfig()!, proj.dir) : null
        if (entry) {
          await entryListen(entry, f, agent, aliases)
          break
        }
        const isForAgent = await liveForAgent(proj)
        // the pages it listens on: each --page, so an agent with several pages needs one listen; who
        // listens on a page is subscribed to it (once), so it outlasts this listen
        const pages = [...new Set(pagesGiven.map(p => pageNow(proj, p)))]
        for (const page of pages) subscribe(proj, page, agent)
        const queryFor = (page?: string) => ({
          ...(page ? { page } : {}),
          ...(f.type ? { type: f.type } : {}),
          ...(agent ? { agent } : {}),
        })
        // one line each; one handed out before and still not handled says so. What it printed, and
        // when it started, tell the chats that talked within it (the reminder below)
        const started = Date.now()
        const printed = new Set<string>()
        const print = (e: WpEvent, again: boolean) => {
          printed.add(e.id)
          console.log(JSON.stringify(again ? { ...e, again: true } : e))
        }
        const at = () => needServer().catch(() => null)
        const options = { batch: !!opts.wait, forAgent: isForAgent, agent, aliases }
        if (opts.timeout && opts.wait)
          setTimeout(
            () => {
              console.error('timeout')
              exit(2)
            },
            Number(opts.timeout) * 1000,
          )
        // registered on each page (or on every page) before it reads the log
        await Promise.all(
          (pages.length ? pages : [undefined]).map(page => listen({ at, query: queryFor(page) }, { orNone: true })),
        )
        // several pages: what is on any of them (each with the pages below it, as one --page)
        const given = pages.length > 1 ? { ...f, page: null, pages } : f
        void handOut(proj.eventsFile, given, print, options).then(async () => {
          // a listen ends with answers, and the agent acts on them. What is left needs it again, which
          // is easily forgotten: say so, right with the answers: the answers to handle (reply, or
          // workpad handled), the chats waiting for a reply, the questions still unanswered
          if (opts.wait && pages.length) {
            try {
              const statuses = (
                await Promise.all(pages.map(page => api(`/api/wp/status?page=${encodeURIComponent(page)}`)))
              ).flat() as PageStatus[]
              // the open forms whose chat talked since the agent's last turn end, or within this listen
              const since = (agent ? turnStart(proj.wp, agent) : null) ?? started
              const log = readEvents(proj.eventsFile)
              const counts = (e: WpEvent) => printed.has(e.id) || Date.parse(e.ts) >= since
              for (const p of statuses) {
                const again = `\`workpad listen --wait --page ${relFile(p.file)}\``
                // the reader's messages only by a reply: a chat's are its waiting chats below
                const { answers, comments } = toHandle(p)
                if (answers.length)
                  console.error(
                    `workpad: handle these on ${p.page} once you acted on them: reply in their chat, or \`workpad handled ${answers.map(e => e.id).join(' ')}\`; until then each listen hands them out again`,
                  )
                if (comments.length)
                  console.error(
                    `workpad: waiting for your reply on ${p.page} in the thread of the comment${comments.length > 1 ? 's' : ''} ${comments.map(e => e.id).join(', ')}`,
                  )
                const chats = chatsToReply(p)
                if (chats.length)
                  console.error(
                    `workpad: waiting for your reply on ${p.page}: the chat${chats.length > 1 ? 's' : ''} ${chats.join(', ')}`,
                  )
                if (waitingOpen(p).length)
                  console.error(
                    `workpad: still unanswered on ${p.page}: ${talkedMark(waitingOpen(p), talkedForms(log, p.page, waitingOpen(p), counts))} → run ${again} again, in the background, once you've acted on this`,
                  )
              }
            } catch {
              /* no status: the answers are what matters */
            }
          }
          exit(0)
        })
        break
      }
      case 'append': {
        // the agent's side of the log: anything a page's plugins understand, such as a reply to a
        // comment. Waits skip what is appended here, so an agent does not hear its own events.
        const proj = needProject()
        if (!pageOpt || !opts.type)
          throw new Error(
            "usage: workpad append --page <page|file> --type <type> [--data '<json>' | --file <file|->] [--text-file <file|->] [--settles [<form>,…]] [--quiet]",
          )
        // a page that exists: events for one nobody shows are lost to everyone (a page's path read as a
        // file of the repository once wrote to `-/design/docking.md`)
        const page = existingPage(proj, pageOpt).id
        const data = (eventData() ?? {}) as Record<string, unknown>
        // --quiet: a chat message that is status, not prose (a tool call, a progress line): no news
        // to the reader and no prompt for an agent (status.ts isQuiet). One that settles a question is
        // prose by definition
        if (opts.quiet) {
          if (opts.type !== 'chat:message') throw new Error('--quiet goes with a chat message (--type chat:message)')
          data.quiet = true
        }
        if (opts.type === 'chat:message' && data.quiet === true && opts.settles !== undefined)
          throw new Error(
            'a quiet message settles nothing: --settles is for a reply that decided the question, which is news to the reader. Send it without --quiet. Nothing was appended.',
          )
        if (opts.type === 'chat:message') await keepImages(proj, data)
        // an event without the data its type requires shows nowhere (a chat message with no text):
        // most often its JSON was lost to the shell's quoting
        const refused = refusal(opts.type, data as Record<string, unknown>, (await projectConfig(proj)).requires)
        if (refused)
          throw new Error(
            `${refused}\nNothing was appended. Pass it so the shell's quoting can't lose it: the JSON in a file with --file message.json, or the text on standard input with --text-file -`,
          )
        // --settles: the reply decided forms of the page; they are settled by it in the same step, each
        // with this message as what settled it. Checked before anything is written: a name the page
        // lacks appends nothing
        let settles: { p: PageStatus; forms: string[] } | null = null
        if (opts.settles !== undefined) {
          if (opts.type !== 'chat:message') throw new Error('--settles goes with a chat message (--type chat:message)')
          const p = await pageStatus(proj, page)
          const open = `open on ${p.page} ${p.open.length ? `are ${p.open.join(', ')}` : 'is none'}`
          const named = String(opts.settles)
            .split(',')
            .map(n => n.trim())
            .filter(Boolean)
          // the form whose chat it is: its own, or one written in it (`<form>/<name>`)
          const own = formOfChat(String(data.chat), p.asks)
          if (!named.length && !own)
            throw new Error(
              `--settles without names settles the form whose chat the message is in, and ${data.chat} is no form's chat on ${p.page}: name the forms (--settles a,b); ${open}. Nothing was appended.`,
            )
          const unknown = named.filter(n => !p.asks.includes(n))
          if (unknown.length)
            throw new Error(`no form ${unknown.join(', ')} on ${p.page}: ${open}. Nothing was appended.`)
          settles = { p, forms: named.length ? named : [own!] }
        }
        // a chat message is checked as a page is: one with problems is refused
        if (typeof data.text === 'string')
          await refuseBrokenMessage(
            proj,
            page,
            opts.type,
            data.text,
            `${page}: the message in ${data.chat}`,
            'nothing was appended',
          )
        const { me, session } = await whoAmIWithSession(proj)
        // its id alone, for `workpad edit` or a `replaces`: the agent just wrote the rest, and an agent
        // pays for every byte printed (a chat reply echoed back cost its length twice)
        const event = appendEvent(proj.eventsFile, { page, type: opts.type, data }, 'cli', me, session)
        console.log(`appended ${event.id}`)
        if (settles) {
          const { forms, skipped } = settleForms(proj.eventsFile, settles.p, settles.forms, me, event.id)
          for (const { name, state } of skipped) console.error(`workpad: ${name} isn't open (${state}): left as it is`)
          if (forms.length) console.log(`settled ${forms.join(', ')}`)
        }
        break
      }
      case 'status':
        await status()
        break
      case 'paths': {
        // what the shared server needs of the disk, from the machine config: for whatever boxes it in
        // (a sandbox wrapper: `safehouse --add-dirs="$(workpad paths --write)" …`)
        const config = readMachineConfig()
        if (!config) throw new Error(`no machine config: ${machineDir()}/config.json`)
        const paths = serverPaths(config, { packageDir: PACKAGE_DIR })
        // a sandbox grants only folders that exist: the state folder is workpad's own, so it is made
        // here; an entry's folder not there yet is left out (a restart grants it once it is)
        try {
          fs.mkdirSync(stateDir(), { recursive: true })
        } catch {
          /* made by whoever may: the wrapper runs outside the agents' sandboxes */
        }
        const write = paths.write.filter(d => fs.existsSync(d))
        const read = paths.read.filter(d => fs.existsSync(d))
        if (opts.write) console.log(write.join(':'))
        else if (opts.read) console.log(read.join(':'))
        else console.log(`write: ${write.join(':')}\nread:  ${read.join(':')}`)
        break
      }
      case 'fetch': {
        const args = parseFetchArgs(rest)
        const proj = needProject()
        const target = fetchTarget(args.url, await ensureServer())
        const headers = new Headers(args.headers)
        headers.set('x-workpad-token', projectToken(proj.wp))
        const res = await fetch(target, { method: args.method, headers, body: bodyOf(args.data, stdin) })
        exitCode = await printResponse(res, io.stdout, io.stderr)
        break
      }
      case 'skill': {
        // the agent skill ships in this package; link it into whatever folder an agent reads skills from
        const source = packagePath('skills', 'workpad')
        if (!positionals[0]) {
          console.log(source)
          break
        }
        const target = path.join(path.resolve(positionals[0].replace(/^~(?=$|\/)/, os.homedir())), 'workpad')
        let existing = null
        try {
          existing = fs.lstatSync(target)
        } catch {}
        if (existing) {
          if (existing.isSymbolicLink() && path.resolve(path.dirname(target), fs.readlinkSync(target)) === source) {
            console.log(`already linked: ${target} -> ${source}`)
            break
          }
          console.error(`workpad: ${target} already exists; remove it first to link the skill there`)
          exit(1)
        }
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.symlinkSync(source, target)
        console.log(`linked: ${target} -> ${source}`)
        break
      }
      default: {
        // `workpad <plugin> [sub] …`: a command of one of the project's plugins
        const commands = project ? await projectCommands(project) : []
        // `workpad help <command> [sub]`: as `<command> [sub] --help`
        if (cmd === 'help' && rest[0]) {
          const [name, sub] = rest
          if (BUILTIN_COMMANDS.has(name!)) console.log(await commandHelp(name!))
          else {
            const theirs = commands.filter(c => c.plugin === name)
            const one = theirs.find(c => c.sub === sub) ?? (sub ? undefined : theirs.find(c => !c.sub))
            if (!theirs.length)
              throw new Error(`no command ${name}${project ? '' : ' (outside a project only the built-in ones)'}`)
            console.log(one ? pluginCommandHelp(one) : theirs.map(c => pluginCommandHelp(c)).join('\n\n'))
          }
          break
        }
        const mine = commands.filter(c => c.plugin === cmd)
        // `workpad progress` is `workpad task` now: said, with the command it is, and nothing done
        if (cmd === 'progress' && !mine.length) {
          console.error(`workpad: \`workpad progress\` is \`workpad task\` now: ${progressAsTask(rest)}`)
          exit(1)
        }
        const found = mine.find(c => c.sub && c.sub === rest[0]) ?? mine.find(c => !c.sub)
        // `workpad <plugin> <sub> --help`: that command's help; `workpad <plugin> --help`: all of
        // the plugin's commands
        if (mine.length && asksHelp(found?.sub ? rest.slice(1) : rest)) {
          console.log(found?.sub ? pluginCommandHelp(found) : mine.map(c => pluginCommandHelp(c)).join('\n\n'))
          break
        }
        if (found && project) {
          const args = found.sub ? rest.slice(1) : rest
          const { options, positionals, rest: after } = parseCommandArgs(found.command, args, found.name)
          const me = await whoAmI(project)
          const context: Omit<CommandContext, 'assetsDir'> = {
            options,
            positionals,
            rest: after,
            project: { name: project.name, dir: project.dir, wp: project.wp },
            eventsFile: project.eventsFile,
            // the plugin's folder: `.workpad/<name>/`
            dataDir: pluginDir(project.wp, found.plugin),
            token: projectToken(project.wp),
            server: ensureServer,
            running: async () => {
              const base = await running(project)
              if (!base) {
                // not running, or running and stuck: the second is said, not taken for the first
                const shared = isShared(project)
                const at = recordedOrigin(shared ? machineServerFile() : project.serverFile)
                const slow = at && slowLookup(at, shared ? 'the shared server' : 'the server')
                if (slow) throw new Error(slow)
                if (at && (await stuckAt(at)))
                  throw new Error(stuck(at, shared ? 'its login service log' : project.logFile))
                return null
              }
              const health = isShared(project)
                ? await sharedServer(machineServerFile())
                : await fetch(`${base}/api/wp/health`, { signal: AbortSignal.timeout(5000) })
                    .then(r => r.json())
                    .catch(() => null)
              return { base, version: String(health?.version ?? 'unknown') }
            },
            version: VERSION,
            agent: me,
            // the API, at the project's server, started at its first call
            wp: client(async () => probe(await ensureServer()), { token: projectToken(project.wp), agent: me }),
            page: page => pageId(project, page),
            pagePath: page => `/${pageId(project, page ?? '')}`,
            status: async page => api(`/api/wp/status${page ? `?page=${encodeURIComponent(pageId(project, page))}` : ''}`),
            hearing: () => hearingIn(project),
            handOut: async (filter, onEvent, options) =>
              handOut(
                project.eventsFile,
                { ...filter, page: filter.page ? pageId(project, filter.page) : null },
                onEvent,
                {
                  ...options,
                  forAgent: await liveForAgent(project, options?.signal),
                },
              ),
            listen: (page, { agent = null, signal } = {}) =>
              listen({
                at: () => ensureServer().catch(() => null),
                query: { page: pageId(project, page), ...(agent ? { agent } : {}) },
                signal,
              }),
            unfollowed: (onEvent, { agent = null, mark, signal } = {}) =>
              holdUnfollowed(project, { at: () => ensureServer().catch(() => null), agent, mark, signal, onEvent }),
            channel: (session, handlers) => holdChannel(() => ensureServer().catch(() => null), session, handlers),
            authLink: async to =>
              `${await ensureServer()}/_/auth?token=${encodeURIComponent(projectToken(project.wp))}&to=${encodeURIComponent(to)}`,
          }
          await found.command.run(withAssetsDir(context, project.wp, found.plugin))
          break
        }
        // asked for, the help goes to standard output; after a command it doesn't know, to standard error
        const asked = !cmd || cmd === 'help' || opts.help
        const print = asked ? console.log : console.error
        print(HELP)
        if (commands.length) {
          print(`\nfrom this project's plugins:\n`)
          for (const c of commands)
            print(`  workpad ${[c.name, usage(c.command)].filter(Boolean).join(' ')}\n      ${c.command.description}`)
        }
        if (mine.length) console.error(`\nworkpad: ${cmd} has no command ${JSON.stringify(rest[0] ?? '')}`)
        if (!asked) exit(1)
      }
    }

    /**
     * `workpad listen --channel`: the pages (each --page, else every page of the project, also those
     * made later) become this session's, and its channel brings their answers from its next round, also
     * those waiting now: so nothing is printed here, which would hand them out twice. Only for a session
     * whose channel is confirmed (`workpad agent ping`); else nothing is taken on. A page it heard only
     * from its confirm on (Hearing.fresh) is its own now: the channel catches up with what waited there.
     */
    async function channelListen(proj: Project, who: string | null) {
      const agent = await confirmedChannel(who)
      const pages = [...new Set(pagesGiven.map(p => pageNow(proj, p)))]
      // taken on through the channel: it brings what is new, and the reader's answers still waiting;
      // what other agents said before is not brought (a catch-up: HandOutOptions.catchUp)
      for (const page of pages.length ? pages : ['']) subscribe(proj, page, agent, { channel: true })
      const { events } = read(proj.eventsFile)
      const { handedOut } = await projectConfig(proj)
      const isForAgent = forAgent(handedOut)
      const handled = handledIds(events)
      const had = receivedBy(events, agent)
      const on = (page: string) => !pages.length || pages.some(p => page === p || page.startsWith(`${p}/`))
      const skipped = events.filter(
        e =>
          agentsMessage(e) &&
          !!e.by &&
          e.by !== agent &&
          e.session !== agent &&
          isForAgent(e.type) &&
          !handled.has(e.id) &&
          !had.has(e.id) &&
          on(e.page),
      )
      const where = pages.length ? pages.join(', ') : 'every page, also those made later'
      console.log(`the channel brings the answers on ${where}: your answers waiting there first, then each as it comes`)
      if (skipped.length) {
        const at = [...new Set(skipped.map(e => e.page))]
        console.log(
          `${skipped.length} earlier message${skipped.length === 1 ? '' : 's'} from other agents not brought (on ${at.join(', ')}): \`workpad thread <id>\` or \`workpad events --page <page>\` reads them`,
        )
      }
    }

    /** `agent`, when a confirmed channel brings answers to it; else the command ends saying so. */
    async function confirmedChannel(agent: string | null): Promise<string> {
      if (!agent) throw new Error('--channel needs a session: no --agent, WORKPAD_AGENT or plugin session names one')
      const channels = (await api('/api/wp/channels')) as { session: string; confirmed: boolean }[]
      if (!channels.some(c => c.session === agent && c.confirmed)) {
        console.error(
          'workpad: no confirmed channel brings answers to this session: run `workpad agent ping` and confirm its pong, or listen without --channel',
        )
        exit(1)
      }
      return agent
    }

    /** Where an answer on an unfollowed page is, under the shared server: its project's folder, and its page's address. */
    interface From {
      project: string
      url: string
    }

    /**
     * Take the pages no one follows (`workpad listen --unfollowed`): a listen held at the server, which
     * holds it on each such page and says which they are as that changes; from each, the reader's
     * answers no other agent received (not the page's own agents' messages, nor what a session took
     * and works on between turns) go to `onEvent`, received by `agent` unless `mark` is false. Under
     * the shared server the pages of every project of this one's entry, each answer with where it is
     * (`from`). `onFirst`: the pages there were at first handed out what waited on them. Resolves once
     * the server holds it, or after a first try that found none running (it holds it once one runs).
     */
    async function holdUnfollowed(
      proj: Project,
      options: {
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
      const shared = isShared(proj)
      const entry = shared ? matchesEntries(readMachineConfig()!, proj.dir) : null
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
              (e, again) =>
                onEvent(e, again, shared ? { project: p.dir, url: `${origin}${p.base}/${address(e.page)}` } : null),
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
          at: shared
            ? async () => {
                origin = (await sharedServer(machineServerFile()))?.origin ?? ''
                return origin || null
              }
            : options.at,
          query: { unfollowed: '1', ...(entry && { entry }), ...(type && { type }), ...(agent && { agent }) },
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

    /**
     * `workpad listen --unfollowed`: the reader's answers on the pages no one follows, one line each, as
     * they come; with --wait all there are, or with none the first to come, and it stops. Under the
     * shared server each line says where it is (`project`, `url`).
     */
    async function unfollowedListen(proj: Project, type: string | null, agent: string | null) {
      if (opts.timeout && opts.wait)
        setTimeout(
          () => {
            console.error('timeout')
            exit(2)
          },
          Number(opts.timeout) * 1000,
        )
      let printed = 0
      // the first pages had what waited on them handed out: a --wait stops at the next one now
      let following = false
      let ending = false
      // after the last one is marked received, which follows printing it
      const end = () => {
        if (ending) return
        ending = true
        setImmediate(() => exit(0))
      }
      await holdUnfollowed(proj, {
        at: () => needServer().catch(() => null),
        agent,
        type,
        onEvent: (e, again, from) => {
          console.log(JSON.stringify({ ...e, ...(again && { again: true }), ...from }))
          printed++
          if (opts.wait && following) end()
        },
        onFirst: () => {
          following = true
          if (opts.wait && printed) end()
        },
      })
      // keeps the command running: the connection does not
      setInterval(() => {}, 1 << 30)
    }

    /**
     * `workpad listen --unfollowed --channel`: the session's confirmed channel takes the pages no one
     * follows, for as long as it runs; none becomes the session's (status.ts, takesUnfollowed).
     */
    async function channelUnfollowed(proj: Project, agent: string | null) {
      const me = await confirmedChannel(agent)
      if (!takesUnfollowed(readEvents(proj.eventsFile), me))
        appendEvent(
          proj.eventsFile,
          { page: '', type: SUBSCRIBE, data: { channel: true, unfollowed: true } },
          'cli',
          me,
        )
      const entry = isShared(proj) ? matchesEntries(readMachineConfig()!, proj.dir) : null
      console.log(
        `the channel brings the answers on the pages no one follows${entry ? `, in every project of ${entry}` : ''}: those waiting there first, then each as it comes; a page drops out while someone else follows it`,
      )
    }

    /**
     * A listen over a whole entry: every page of each of its projects, from each project's own log, each
     * event with the project it is from (`project`, its folder) and its page's `url`. Any number run.
     * Without a shared server running it waits for one, as any listen does. Projects that appear
     * meanwhile are followed too.
     */
    async function entryListen(entry: string, f: EventFilter, agent: string | null, aliases: ReadonlySet<string>) {
      const file = machineServerFile()
      // across projects as they come: with --wait it stops at the first
      const count = opts.wait ? 1 : Infinity
      const done = new AbortController()
      let total = 0
      // after the last event is recorded as received, which follows handing it out
      done.signal.addEventListener('abort', () => setImmediate(() => exit(0)))
      if (opts.timeout && opts.wait)
        setTimeout(
          () => {
            console.error('timeout')
            exit(2)
          },
          Number(opts.timeout) * 1000,
        )
      let origin = ''
      const page = (id: string) => id.split('/').map(encodeURIComponent).join('/')
      // a hand-out per project of the entry, as the shared server names them, each event with its
      // project and its page's address
      const update = everyProject((p, signal) => {
        const proj = projectAt(p.dir)
        if (!proj) return
        void liveForAgent(proj, signal).then(isForAgent =>
          handOut(
            proj.eventsFile,
            { type: f.type },
            e => {
              console.log(JSON.stringify({ ...e, project: p.dir, url: `${origin}${p.base}/${page(e.page)}` }))
              if (++total >= count) done.abort()
            },
            { forAgent: isForAgent, agent, aliases, signal: AbortSignal.any([signal, done.signal]) },
          ),
        )
      })
      // held at the shared server for as long as this runs (again after a restart)
      await listen({
        at: async () => {
          origin = (await sharedServer(file))?.origin ?? ''
          return origin || null
        },
        query: { entry, ...(f.type ? { type: f.type } : {}), ...(agent ? { agent } : {}) },
        onSnapshot: update,
      })
      // keeps the command running: the connection does not
      setInterval(() => {}, 1 << 30)
    }

    /** The commands the project's plugins add: `workpad <plugin> [sub]`. */
    async function projectCommands(proj: Project) {
      const { plugins, errors } = await projectConfig(proj)
      for (const e of errors) console.error(`workpad: config error: ${(e as Error).message}`)
      return plugins.flatMap(pluginCommands)
    }
  }
}
