// Claude Code, as a workpad plugin: an agent session is subscribed to the pages it makes, a
// channel pushes the reader's answers on them into it (channel.ts), and a turn that ends with
// something left on them goes on once. In a config:
//
//   import claude from '@bigmistqke/workpad/claude'
//   export default defineConfig({ plugins: [claude()] })
//
// `workpad claude install` sets it up for the project, in one (`uninstall` takes it out again):
// - the channel: the MCP server in its .mcp.json, which pushes each answer into the session;
// - two hooks in its .claude/settings.json, each running `workpad claude hook <mode>`, and each
//   first recording the session for the channel, since a resume leaves it with another id
//   (session.ts). Then:
//   - session (a session starts): nothing more;
//   - stop (a turn ends): when the session's pages have something left for the agent (a question
//     nobody listens for, an answer it didn't handle, a chat waiting for its reply), its turn goes
//     on once, told what to do; a turn a hook already continued ends, and the reader sees what is
//     open.
//
// Claude Code gives each conversation an id, in the environment of the commands it runs
// (`CLAUDE_CODE_SESSION_ID`) and on the standard input of a hook (`session_id`). That id is who the
// session is on the boards, unless `WORKPAD_AGENT` names it otherwise: `workpad new` subscribes
// it to the page it makes.
import fs from 'node:fs'
import path from 'node:path'
import type { CommandContext, Plugin } from '../../src/define.ts'
import { identity, stopReminder, workpadCommand } from '../../src/agents.ts'
import { read, receivedBy } from '../../src/events.ts'
import { channel } from './channel.ts'
import { doctor } from './doctor.ts'
import { recordSession } from './session.ts'
import { recordTurn } from '../../src/turns.ts'
import { readStdin } from '../../src/stdin.ts'

type Mode = 'session' | 'stop'

/** Claude Code's settings file, as far as hooks go. */
interface Settings {
  hooks?: Record<string, { hooks?: { type?: string; command?: string }[] }[]>
}

/** The hooks install adds: each mode, and the event it runs on. */
const MODES: Record<Mode, string> = { session: 'SessionStart', stop: 'Stop' }

/** A hook command of this plugin's, also one that runs workpad another way (`node …/workpad.ts`). */
const OURS = /\bworkpad(?:\.ts"?)? claude hook \w+/
const ours = (command = '') => OURS.test(command)

export default function claude(): Plugin {
  return {
    name: 'claude',
    session: () => process.env.CLAUDE_CODE_SESSION_ID || null,
    commands: {
      hook: {
        description:
          "what Claude Code runs on an event: record the session for the channel; then session says nothing, and stop, when the session's pages have something left for the agent, continues the turn once",
        args: '<session|stop>',
        async run(ctx) {
          const mode = ctx.positionals[0] as Mode
          if (!mode || !(mode in MODES))
            throw new Error(`usage: workpad claude hook <${Object.keys(MODES).join('|')}>`)
          // a hook that fails must not get in the way of the session it runs in: say why, and exit cleanly
          try {
            await hook(ctx, mode)
          } catch (err) {
            console.error(`workpad claude hook ${mode}: ${(err as Error).message}`)
          }
        },
      },
      channel: {
        description:
          "the MCP channel Claude Code starts with each session (with the development-channels flag): pushes the reader's answers on the session's pages into it",
        run: channel,
      },
      doctor: {
        description:
          "check what the channel needs, a line each with what to do: the .mcp.json entry and its command, the server approved and disabled in no settings file (both where Claude Code runs, named beside the pages' project when it is another folder), the session started with the channels flag, the server up at the project's version, a channel for this session, its ping confirmed",
        run: doctor,
      },
      install: {
        description:
          "add the channel to the .mcp.json and its hooks to the .claude/settings.json of the folder Claude Code runs in: this project's, or --claude-dir",
        options: { 'claude-dir': CLAUDE_DIR },
        run: ctx => {
          const dir = claudeDir(ctx)
          installChannel(dir)
          installHooks(dir)
        },
      },
      uninstall: {
        description:
          "take the channel and its hooks out of the settings again (this project's, or --claude-dir's); other hooks, servers and settings stay",
        options: { 'claude-dir': CLAUDE_DIR },
        run: ctx => {
          const dir = claudeDir(ctx)
          uninstallChannel(dir)
          uninstallHooks(dir)
        },
      },
    },
  }
}

/**
 * The folder Claude Code runs in, when it isn't the pages' project: a session a wrapper hands
 * another folder's pages reads .mcp.json and its settings from its own folder.
 */
const CLAUDE_DIR = {
  type: 'string?',
  value: 'folder',
  description: "the folder Claude Code runs in, when not this project's (`workpad claude doctor` names it)",
} as const
const claudeDir = (ctx: CommandContext) => path.resolve((ctx.options['claude-dir'] as string | undefined) ?? ctx.project.dir)

/** The JSON Claude Code passes a hook on its standard input, or nothing. */
function hookInput(): { session_id?: string; stop_hook_active?: boolean; transcript_path?: string } {
  if (process.stdin.isTTY) return {}
  try {
    return JSON.parse(readStdin().toString('utf8') || '{}')
  } catch {
    return {}
  }
}

async function hook(ctx: CommandContext, mode: Mode) {
  const input = hookInput()
  // the channel's environment can hold an id the conversation left (a resume): tell it the current one
  if (input.session_id) recordSession(ctx.dataDir, input.session_id)
  // `workpad agent ping --wait` counts from a turn's end (turns.ts): from here on they are recorded
  if (mode === 'session')
    return recordTurn(ctx.project.wp, identity(input.session_id ?? process.env.CLAUDE_CODE_SESSION_ID ?? null), false)
  // A turn ends with something on the session's pages left: its turn goes on once, with that as the
  // reason; Claude Code marks a turn a hook continued (stop_hook_active), and that one ends, with
  // what is open shown to the reader instead.
  const agent = identity(input.session_id ?? process.env.CLAUDE_CODE_SESSION_ID ?? null)
  const left = await stopReminder(ctx, agent, inFlight(ctx, agent, input.transcript_path))
  // the turn ends, unless the reminder below sends it on: then its next end is the one (turns.ts)
  if (!left || input.stop_hook_active) recordTurn(ctx.project.wp, agent, true)
  if (!left) return
  if (input.stop_hook_active) return void console.log(JSON.stringify({ systemMessage: left.shown }))
  // As context for the turn, not a block: the turn goes on all the same (with the same guard,
  // stop_hook_active), but Claude Code shows it as "Stop hook feedback", not as a hook error with
  // every Stop hook's command listed above it (other tools' hooks can be long scripts). The reason
  // alone: Claude Code shows it to the reader too, so a systemMessage beside it said it twice.
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: left.reason } }))
}

/**
 * The answers this agent received that its conversation doesn't hold yet: its channel sent them
 * (marked received as it does), and Claude Code keeps a channel's message until the turn ends. Told
 * apart by the transcript: an answer that reached the agent is in it, by its id (the channel's
 * message names it). Without a transcript, none: better a reminder too many than one missed.
 */
function inFlight(ctx: CommandContext, agent: string | null, transcript: string | undefined): Set<string> {
  if (!agent || !transcript) return new Set()
  let text: string
  try {
    text = fs.readFileSync(transcript, 'utf8')
  } catch {
    return new Set()
  }
  const received = receivedBy(read(ctx.eventsFile).events, agent)
  return new Set([...received].filter(id => !text.includes(id)))
}

/** A JSON file of Claude Code's settings ({} when there is none). */
function readJson<T extends object>(file: string): T {
  if (!fs.existsSync(file)) return {} as T
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    throw new Error(`${file} is not valid JSON; fix it first`)
  }
}

/** Write it in one rename; one left empty goes. */
function writeJson(file: string, value: object) {
  if (!Object.keys(value).length) return void fs.rmSync(file, { force: true })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2) + '\n')
  fs.renameSync(`${file}.tmp`, file)
}


/** The hook groups of one event without ours, and without the groups that leaves empty. */
const without = (groups: NonNullable<Settings['hooks']>[string]) =>
  groups.map(g => ({ ...g, hooks: (g.hooks ?? []).filter(h => !ours(h.command)) })).filter(g => g.hooks.length)

const settingsFile = (dir: string) => path.join(dir, '.claude', 'settings.json')

/** Add the hooks to the project's .claude/settings.json, in place of ours that run another command. */
function installHooks(dir: string) {
  const file = settingsFile(dir)
  const settings = readJson<Settings>(file)
  const bin = workpadCommand(dir).join(' ')
  const hooks = (settings.hooks ??= {})
  const changed: string[] = []
  for (const [mode, event] of Object.entries(MODES)) {
    const command = `${bin} claude hook ${mode}`
    const groups = hooks[event] ?? []
    const now = groups.flatMap(g => g.hooks ?? []).filter(h => ours(h.command))
    if (now.length === 1 && now[0].command === command) continue
    hooks[event] = [...without(groups), { hooks: [{ type: 'command', command }] }]
    changed.push(event)
  }
  // ours on an event install doesn't use any more
  for (const [event, groups] of Object.entries(hooks))
    if (!(Object.values(MODES) as string[]).includes(event) && groups.some(g => g.hooks?.some(h => ours(h.command)))) {
      const kept = without(groups)
      if (kept.length) hooks[event] = kept
      else delete hooks[event]
      changed.push(event)
    }
  if (!changed.length) return console.log(`hooks already installed: ${file}`)
  writeJson(file, settings)
  console.log(`hooks set in ${file}: ${changed.join(', ')}`)
}

/**
 * Take our hooks out of the project's .claude/settings.json, and nothing else: other hooks and
 * settings stay. A file that held only ours goes.
 */
function uninstallHooks(dir: string) {
  const file = settingsFile(dir)
  const settings = readJson<Settings>(file)
  const removed: string[] = []
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    if (!groups.some(g => g.hooks?.some(h => ours(h.command)))) continue
    const kept = without(groups)
    removed.push(event)
    if (kept.length) settings.hooks![event] = kept
    else delete settings.hooks![event]
  }
  if (!removed.length) return console.log(`no workpad hooks in ${file}`)
  if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks
  writeJson(file, settings)
  console.log(`hooks removed from ${file}: ${removed.join(', ')}`)
}

/** The project's MCP servers, as far as the channel goes. */
interface McpConfig {
  mcpServers?: Record<string, { command?: string; args?: string[] }>
}
const mcpFile = (dir: string) => path.join(dir, '.mcp.json')

/** Register the channel (channel.ts) in the project's .mcp.json, as the server `workpad`. */
function installChannel(dir: string) {
  const file = mcpFile(dir)
  const config = readJson<McpConfig>(file)
  const [command, ...args] = [...workpadCommand(dir), 'claude', 'channel']
  const servers = (config.mcpServers ??= {})
  const now = servers.workpad
  if (now?.command === command && JSON.stringify(now.args) === JSON.stringify(args))
    return console.log(`channel already installed: ${file}`)
  servers.workpad = { command, args }
  writeJson(file, config)
  console.log(
    `channel added to ${file}; a session loads it when started with: claude --dangerously-load-development-channels server:workpad`,
  )
}

/** Take the channel out of the project's .mcp.json; other servers stay. A file that held only it goes. */
function uninstallChannel(dir: string) {
  const file = mcpFile(dir)
  const config = readJson<McpConfig>(file)
  const ours = config.mcpServers?.workpad
  if (!ours?.args?.includes('channel')) return console.log(`no workpad channel in ${file}`)
  delete config.mcpServers!.workpad
  if (!Object.keys(config.mcpServers!).length) delete config.mcpServers
  writeJson(file, config)
  console.log(`channel removed from ${file}`)
}
