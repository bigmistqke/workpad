/** The help, and the commands of the project's plugins: what `workpad` runs for a name it has no command of its own for. */
import { pageId, type Project } from '../config.ts'
import { handOut, forAgent } from '../events.ts'
import { hearing } from '../roles.ts'
import { BUILTIN_COMMANDS, pluginDir } from '../loader.ts'
import { withAssetsDir } from '../assets.ts'
import { pluginCommands, parseCommandArgs, usage, pluginCommandHelp, asksHelp } from '../plugins.ts'
import { commandHelp, commandList } from '../help.ts'
import { projectToken } from '../auth.ts'
import { isShared, recordedOrigin, sharedServer, slowLookup, stuck, stuckAt } from '../running.ts'
import { machineDir, machineServerFile } from '../entries.ts'
import { VERSION } from '../package.ts'
import { client, probe } from '../api.ts'
import { holdChannel, listen } from '../listen.ts'
import type { CommandContext } from '../define.ts'
import { running } from './helpers.ts'
import { progressAsTask } from '../cli.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const HELP = `workpad — markdown pads in the browser, what the reader does on them as events in an ndjson log

${commandList()}

\`workpad <command> --help\` says what a command takes and does, and does nothing else.
\`workpad --version\` prints the version of workpad that runs.

Every command works on the project of the current folder: the nearest folder upward with a
.workpad/ folder (in a git worktree, its main checkout's, unless it has pads of its own).
\`workpad -C <folder> <command>\` runs as if started in that folder, as \`git -C\` does: another
project, without cd. \`WORKPAD_PROJECT=<folder>\` does the same for scripts and spawned
agents; -C wins over it. \`-C <host>:<path>\` (as scp names a folder: \`-C mini:~/rg/develop\`) runs the
command on that machine's project, by its own workpad over ssh; a file named with --file or
--text-file goes to it as standard input, and \`show\` and \`url\` print its URLs.
A project needs no config: .workpad/config.ts only says what differs from
the defaults (markdown with the built-in plugins). Each project runs its own server; its port is in .workpad/server.json.
A project the machine config's root includes (${machineDir()}/config.json) is served by the one shared
server instead, under its path (/<folder>, the folder's own name), with an index of every project at /. A remote
{ "type": "ssh", "host": "mini", "localPort": 4779 } (the machine config's remotes) is another
machine's server (a remote): the shared server keeps an ssh tunnel to it open at localhost:4779, and its overview
lists that remote's projects; a remote { "type": "local", "path": "<glob of folders>" } lists the
servers of those folders the same way, with no tunnel. It is started
outside the agents' sandboxes (\`workpad serve\` outside any project, or a login service), and
\`serve\` takes an older one over; commands never start it. A wait without a server waits for one.
A pad appends events {id, ts, page, type, action, data} to .workpad/events.ndjson;
which types it sends is up to its plugins (\`workpad docs\` says). The project's plugins
can add commands and routes of their own (\`workpad fetch <plugin>/<path>\`): \`workpad help\`
in a project lists the commands, \`workpad docs <plugin>\` its routes.`

  const exit: (code: number) => never = c.exit
  const {
    cmd,
    first,
    rest,
    args,
    opts,
    positionals,
    project,
    filter,
    ensureServer,
    api,
    projectConfig,
    liveForAgent,
    hearingIn,
    whoAmI,
    status,
    holdUnfollowed,
  } = c

  /** The commands the project's plugins add: `workpad <plugin> [sub]`. */
  async function projectCommands(proj: Project) {
    const { plugins, errors } = await projectConfig(proj)
    for (const e of errors) console.error(`workpad: config error: ${(e as Error).message}`)
    return plugins.flatMap(pluginCommands)
  }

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
    return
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
    return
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
          if (at && (await stuckAt(at))) throw new Error(stuck(at, shared ? 'its login service log' : project.logFile))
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
        handOut(project.eventsFile, { ...filter, page: filter.page ? pageId(project, filter.page) : null }, onEvent, {
          ...options,
          forAgent: await liveForAgent(project, options?.signal),
        }),
      listen: (page, { agent = null, signal } = {}) =>
        listen({
          at: () => ensureServer().catch(() => null),
          query: { page: pageId(project, page), ...(agent ? { agent } : {}) },
          signal,
        }),
      unfollowed: (onEvent, { agent = null, mark, signal } = {}) =>
        holdUnfollowed(project, { at: () => ensureServer().catch(() => null), agent, mark, signal, onEvent }),
      channel: (session, handlers) =>
        holdChannel(() => ensureServer().catch(() => null), session, handlers, projectToken(project.wp)),
      authLink: async to =>
        `${await ensureServer()}/_/auth?token=${encodeURIComponent(projectToken(project.wp))}&to=${encodeURIComponent(to)}`,
    }
    await found.command.run(withAssetsDir(context, project.wp, found.plugin))
    return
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
