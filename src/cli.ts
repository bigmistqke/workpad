/**
 * The command line, callable from code and tests.
 *
 * The command line, callable: `run(args, io)` runs one command as `workpad <args>` would, and
 * returns its exit code. bin/workpad.ts is the process around it; a test calls it in-process for a
 * command that finishes (no wait), its standard input given as `stdin`: no process to start, nor
 * its modules to load again.
 */
import { parseArgs } from 'node:util'
import { Console } from 'node:console'
import { project as projectAt, resolveProject } from './config.ts'
import { read, follow } from './events.ts'
import { BUILTIN_COMMANDS } from './loader.ts'
import { asksHelp } from './plugins.ts'
import { commandHelp } from './help.ts'
import { VERSION } from './package.ts'
import { whose } from './status.ts'
import { listen } from './listen.ts'
import { giveStdin, readStdin } from './stdin.ts'
import { filesThroughStdin, remoteAddress, runRemote, type Remote } from './remote.ts'
import { createContext, type Base, type Ctx } from './commands/context.ts'
import { isNewProject, ownRefusal } from './steps.ts'
import { migrations } from './migrations.ts'

/**
 * The commands a project with migration steps left still runs: the one that runs them, those that
 * only say something, and `serve`, whose server compares every owner's steps itself as it starts.
 */
const RUN_UNMIGRATED = new Set([undefined, 'migrate', 'where', 'help', 'init', 'serve'])

/** The options of the commands, parsed as `workpad <command> <options>` takes them. */
const parse = (args: string[]) =>
  parseArgs({
    // where each option is (a -C after the command, below)
    tokens: true,
    args,
    allowPositionals: true,
    options: {
      // more than once for listen only: several pages at a time
      pad: { type: 'string', multiple: true },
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
      // migrate: each changed line; the last copy put back; every project of the machine's root
      diff: { type: 'boolean' },
      undo: { type: 'boolean' },
      root: { type: 'boolean' },
      // -C after the command, as before it
      C: { type: 'string', short: 'C' },
    },
  })

/** What parse() returns: the options and positionals of a command line. */
export type Parsed = ReturnType<typeof parse>

/**
 * The process's title, as `ps` shows it: `workpad <command> <words>`, then the project in brackets
 * and the pads it was given. The words are the command's positionals that aren't options (`claude
 * channel`, `serve`); a long title is cut, as the system would.
 */
export function processTitle(cmd: string, words: readonly string[], pads: readonly string[], project?: string): string {
  const parts = ['workpad', cmd, ...words.filter(w => !w.startsWith('-')).slice(0, 2)]
  if (project) parts.push(`[${project}]`)
  if (pads.length) parts.push(pads.join(' '))
  const title = parts.join(' ')
  return title.length > 120 ? `${title.slice(0, 119)}…` : title
}

/**
 * What an old `workpad progress <page> <id> …` is as a task list's command: `task done` or `task
 * failed` for an end, else `task log`, with the same words.
 */
export function progressAsTask(args: string[]): string {
  const quote = (a: string) => (/^[\w./:@%+=,-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`)
  const [page, id, first, ...rest] = args
  if (!page || !id) return 'workpad task log <pad> <id> [<n>/<total>] "<note>"'
  const words =
    first === 'done' || first === 'failed'
      ? [first, page, id, ...rest]
      : ['log', page, id, ...(first ? [first] : []), ...rest]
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
    exitCode = await command()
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

  async function command(): Promise<number> {
    // a failing command prints its message, not a stack trace
    const fail = (err: unknown): never => {
      console.error(`workpad: ${(err as Error)?.message ?? err}`)
      return exit(1)
    }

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
      return exit(
        await runRemote(remote, sent.args, { stdout: io.stdout, stderr: io.stderr, stdin: sent.input ?? io.stdin }),
      )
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
    const parsed: Parsed =
      cmd && (!BUILTIN_COMMANDS.has(cmd) || cmd === 'fetch')
        ? { values: {}, positionals: [], tokens: [] }
        : parse(
            // `append --settles` without names takes none: the form whose chat the message is in
            cmd === 'append'
              ? rest.map((a, i) =>
                  a === '--settles' && (i === rest.length - 1 || rest[i + 1]!.startsWith('-')) ? '--settles=' : a,
                )
              : rest,
          )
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
    // what `ps`, top and Activity Monitor show for this process, instead of `node`: the command
    // first (the short name keeps 16 characters), then its project and the pads it was given
    // (a plugin's command isn't parsed here: its words are as given)
    if (cmd)
      process.title = processTitle(
        cmd,
        BUILTIN_COMMANDS.has(cmd) ? positionals : rest,
        (opts.pad as string[] | undefined) ?? [],
        project?.name,
      )

    /** Every --pad given; only listen takes more than one. */
    const pagesGiven: string[] = (opts.pad as string[] | undefined) ?? []
    if (pagesGiven.length > 1 && cmd !== 'listen') {
      console.error(`workpad: ${cmd} takes --pad once; only listen takes several`)
      exit(1)
    }
    /** The one --pad of a command that takes one. */
    const pageOpt: string | undefined = pagesGiven[0]

    const base: Base = {
      io,
      exit,
      fail,
      cmd,
      first,
      rest,
      argv,
      args,
      opts,
      positionals,
      parsed,
      start,
      project,
      pageOpt,
      pagesGiven,
      leadingC,
      trailingC,
    }
    // a new project with no record (a fresh clone) is recorded at every owner's newest number on
    // its first use, before it has data a step would change. Dynamic: the plugins' numbers need its
    // config loaded, which only this once does
    if (project && cmd !== 'init' && cmd !== 'help' && isNewProject(project.wp))
      await (await import('./migrate.ts')).recordNew(project)
    // data older than this workpad (or newer) is never read as if it weren't: from workpad's own
    // steps alone here, one small file read; where plugins load, every owner's (src/migrate.ts)
    if (project && !RUN_UNMIGRATED.has(cmd)) {
      const refusal = ownRefusal(project.wp, migrations)
      if (refusal) fail(new Error(refusal))
    }
    const c: Ctx = { ...base, ...createContext(base) }
    let code: number | void
    switch (cmd) {
      case 'serve':
        code = await (await import('./commands/serve.ts')).default(c)
        break
      case 'build':
        code = await (await import('./commands/build.ts')).default(c)
        break
      case 'init':
        code = await (await import('./commands/init.ts')).default(c)
        break
      case 'where':
        code = await (await import('./commands/where.ts')).default(c)
        break
      case 'new':
        code = await (await import('./commands/new.ts')).default(c)
        break
      case 'agent':
        code = await (await import('./commands/agent.ts')).default(c)
        break
      case 'show':
        code = await (await import('./commands/show.ts')).default(c)
        break
      case 'url':
        code = await (await import('./commands/url.ts')).default(c)
        break
      case 'check':
        code = await (await import('./commands/check.ts')).default(c)
        break
      case 'anchors':
        code = await (await import('./commands/anchors.ts')).default(c)
        break
      case 'get':
        code = await (await import('./commands/get.ts')).default(c)
        break
      case 'set':
        code = await (await import('./commands/set.ts')).default(c)
        break
      case 'add':
        code = await (await import('./commands/add.ts')).default(c)
        break
      case 'remove':
        code = await (await import('./commands/remove.ts')).default(c)
        break
      case 'move':
        code = await (await import('./commands/move.ts')).default(c)
        break
      case 'tick':
        code = await (await import('./commands/tick.ts')).default(c)
        break
      case 'archive':
      case 'destroy':
        code = await (await import('./commands/destroy.ts')).default(c)
        break
      case 'mv':
        code = await (await import('./commands/mv.ts')).default(c)
        break
      case 'prune':
        code = await (await import('./commands/prune.ts')).default(c)
        break
      case 'edit':
        code = await (await import('./commands/edit.ts')).default(c)
        break
      case 'scroll':
        code = await (await import('./commands/scroll.ts')).default(c)
        break
      case 'docs':
        code = await (await import('./commands/docs.ts')).default(c)
        break
      case 'trace':
        code = await (await import('./commands/trace.ts')).default(c)
        break
      case 'events':
        code = await (await import('./commands/events.ts')).default(c)
        break
      case 'thread':
        code = await (await import('./commands/thread.ts')).default(c)
        break
      case 'settle':
        code = await (await import('./commands/settle.ts')).default(c)
        break
      case 'hold':
        code = await (await import('./commands/hold.ts')).default(c)
        break
      case 'release':
        code = await (await import('./commands/release.ts')).default(c)
        break
      case 'handled':
        code = await (await import('./commands/handled.ts')).default(c)
        break
      case 'listen':
        code = await (await import('./commands/listen.ts')).default(c)
        break
      case 'append':
        code = await (await import('./commands/append.ts')).default(c)
        break
      case 'status':
        code = await (await import('./commands/status.ts')).default(c)
        break
      case 'paths':
        code = await (await import('./commands/paths.ts')).default(c)
        break
      case 'fetch':
        code = await (await import('./commands/fetch.ts')).default(c)
        break
      case 'skill':
        code = await (await import('./commands/skill.ts')).default(c)
        break
      case 'migrate':
        code = await (await import('./commands/migrate.ts')).default(c)
        break
      default:
        code = await (await import('./commands/help.ts')).default(c)
    }
    return code ?? 0
  }
}
