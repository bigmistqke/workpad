/**
 * The Claude Code plugin: connects a Claude Code session to its workpad pages.
 *
 * Claude Code, as a workpad plugin: an agent session is subscribed to the pages it makes, a
 * channel pushes the reader's answers on them into it (channel.ts), and a turn that ends with
 * something left on them goes on once. In a config:
 *
 *   import claude from '@bigmistqke/workpad/claude'
 *   export default defineConfig({ plugins: [claude()] })
 *
 * `workpad claude install` sets it up for the project, in one (`uninstall` takes it out again):
 * - the channel: the MCP server in its .mcp.json, which pushes each answer into the session;
 * - two hooks in its .claude/settings.json, each running `workpad claude hook <mode>`, and each
 *   first recording the session for the channel, since a resume leaves it with another id
 *   (session.ts). Then:
 *   - session (a session starts): pings the session's channel, as `workpad agent ping` does, when
 *     the channel is set up and none confirmed yet;
 *   - stop (a turn ends): confirms that ping when its pong is in the session's conversation (its
 *     transcript), as `workpad agent ping <code>` does, saying so in a line; then, when the
 *     session's pages have something left for the agent (a question nobody listens for, an answer
 *     it didn't handle, a chat waiting for its reply), its turn goes on once, told what to do; a
 *     turn a hook already continued ends, and the reader sees what is open.
 *
 * Claude Code gives each conversation an id, in the environment of the commands it runs
 * (`CLAUDE_CODE_SESSION_ID`) and on the standard input of a hook (`session_id`). That id is who the
 * session is on the boards, unless `WORKPAD_AGENT` names it otherwise: `workpad new` subscribes
 * it to the page it makes.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CommandContext, Listener, PageStatus, Plugin, WpEvent } from '../../src/define.ts'
import { parseValues } from '../../src/roles.ts'
import { identity, stopReminder, workpadCommand, type ChannelState } from '../../src/agents.ts'
import { receivedBy } from '../../src/events.ts'
import { channel } from './channel.ts'
import { doctor, startedWithChannel, START_WITH_CHANNEL } from './doctor.ts'
import { recordSession, workpadAt } from './session.ts'
import { channelOf } from '../../src/channel-moves.ts'
import { spawn } from 'node:child_process'
import { recordTurn } from '../../src/turns.ts'
import { readStdin, stdinIsTerminal } from '../../src/stdin.ts'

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
          "what Claude Code runs on an event: record the session for the channel; then session pings the channel (when set up and not confirmed), and stop confirms the pong it finds in the conversation, then, when the session's pads have something left for the agent, continues the turn once",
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
          "the MCP channel Claude Code starts with each session (with the development-channels flag): pushes the reader's answers on the session's pads into it",
        run: channel,
      },
      doctor: {
        description:
          "check what the channel needs, a line each with what to do: the .mcp.json entry and its command, the server approved and disabled in no settings file (both where Claude Code runs, named beside the pads' project when it is another folder), the session started with the channels flag, the server up at the project's version, a channel for this session, its ping confirmed",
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
          // what it cannot know: whether the session it runs in loaded the server just written
          console.log(
            `workpad cannot tell whether this session loaded the server it wrote. Start a session with the channel: ${START_WITH_CHANNEL}\nCheck it: workpad claude doctor`,
          )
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
  if (stdinIsTerminal()) return {}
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
  const agent = identity(input.session_id ?? process.env.CLAUDE_CODE_SESSION_ID ?? null)
  // The session's channel serves another board (`workpad -C <folder> agent ping`): the hook runs
  // there, as that folder's, so the turn-end check reads the pages the channel brings and confirms
  // its pong there, and the channel there learns the session from it
  const away = agent ? channelOf(agent) : null
  if (away && away.dir !== ctx.project.dir) {
    // (not waited for in a blocking way: the board's server may run in this process, in tests)
    const [cmd, args] = workpadAt(away.dir, 'claude', 'hook', mode)
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.stdin.end(JSON.stringify(input))
    await new Promise(done => child.on('close', done))
    if (err) console.error(err.trimEnd())
    if (out) console.log(out.trimEnd())
    return
  }
  if (mode === 'session') {
    // `workpad agent ping --wait` counts from a turn's end (turns.ts): from here on they are recorded
    recordTurn(ctx.project.wp, agent, false)
    return pingAtStart(ctx, agent)
  }
  // the pong of the session's ping, in its conversation: confirmed here, as `workpad agent ping <code>` does
  const text = transcriptOf(input.transcript_path)
  const confirmed = await confirmFromTranscript(ctx, agent, text)
  // A turn ends with something on the session's pages left: its turn goes on once, with that as the
  // reason; Claude Code marks a turn a hook continued (stop_hook_active), and that one ends, with
  // what is open shown to the reader instead.
  const left = await stopReminder(ctx, agent, {
    inFlight: log => inFlight(log, agent, text),
    channel: () => channelState(ctx, agent),
  })
  // the turn ends, unless the reminder below sends it on: then its next end is the one (turns.ts)
  if (!left || input.stop_hook_active) recordTurn(ctx.project.wp, agent, true)
  if (!left) return void (confirmed && console.log(JSON.stringify({ systemMessage: confirmed })))
  if (input.stop_hook_active)
    return void console.log(JSON.stringify({ systemMessage: [confirmed, left.shown].filter(Boolean).join('\n') }))
  // As context for the turn, not a block: the turn goes on all the same (with the same guard,
  // stop_hook_active), but Claude Code shows it as "Stop hook feedback", not as a hook error with
  // every Stop hook's command listed above it (other tools' hooks can be long scripts). The reason
  // alone: Claude Code shows it to the reader too, so a systemMessage beside it said it twice.
  console.log(
    JSON.stringify({
      ...(confirmed && { systemMessage: confirmed }),
      hookSpecificOutput: { hookEventName: 'Stop', additionalContext: left.reason },
    }),
  )
}

/**
 * What the hook can tell of the session's channel, for the reminder (ChannelState): confirmed when
 * the server lists one for the session that confirmed; none when no server is written for the
 * project (.mcp.json, or the user's ~/.claude.json) or the claude process was started without the
 * channels flag (read with ps); else possible. Whether the session has the server approved it cannot
 * tell without the doctor's settings checks, and a flag it cannot read (no ps, no claude process
 * above the hook) it does not guess: then the channel counts as possible, which a ping settles.
 */
async function channelState(ctx: CommandContext, agent: string | null): Promise<ChannelState> {
  if (!channelConfigured(ctx.project.dir))
    return { kind: 'none', how: 'run `workpad claude install`, then start a session with the channel' }
  if (startedWithChannel() === false)
    return { kind: 'none', how: `restart it with: ${START_WITH_CHANNEL} (a resume or a restore keeps no flag it wasn't given)` }
  const base = (await ctx.running().catch(() => null))?.base
  if (agent && base) {
    const channels = (await fetch(`${base}/api/wp/channels`, { signal: AbortSignal.timeout(5000) })
      .then(r => (r.ok ? r.json() : []))
      .catch(() => [])) as { session: string; confirmed: boolean }[]
    if (channels.some(c => c.session === agent && c.confirmed)) return { kind: 'confirmed' }
  }
  return { kind: 'possible' }
}

/** The session's conversation as Claude Code keeps it (the hook's `transcript_path`), or null. */
function transcriptOf(file: string | undefined): string | null {
  if (!file) return null
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** The role the agent's environment gives it, for a ping (as `workpad agent ping` reads it). */
const roleOf = () => {
  const role = process.env.WORKPAD_ROLE || null
  return role ? { role, values: parseValues([], process.env.WORKPAD_SET) } : {}
}

/**
 * Is the channel set up for sessions here: a `workpad` server in the .mcp.json of the folder Claude
 * Code runs in (CLAUDE_PROJECT_DIR, else the project's), or one registered for the user or that
 * project in ~/.claude.json.
 */
export function channelConfigured(dir: string, home = os.homedir()): boolean {
  const ours = (servers: unknown) => !!(servers as Record<string, unknown> | undefined)?.workpad
  const json = (file: string) => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return null
    }
  }
  const claude = process.env.CLAUDE_PROJECT_DIR || dir
  if (ours(json(path.join(claude, '.mcp.json'))?.mcpServers)) return true
  const user = json(path.join(home, '.claude.json'))
  return ours(user?.mcpServers) || ours(user?.projects?.[claude]?.mcpServers)
}

/** How long after a session starts its channel is pinged once it comes, in seconds. */
const PING_WITHIN = 60

/**
 * A session starts: ping its channel, as `workpad agent ping` does, unless one confirmed already
 * (the server says so then, and pings nothing). Claude Code starts the channel beside this hook, so
 * the server pings it once it comes (`within`). Its pong comes into the conversation; a Stop hook
 * then finds it there and confirms it (confirmFromTranscript). Nothing is said.
 */
async function pingAtStart(ctx: CommandContext, agent: string | null) {
  if (!agent || !channelConfigured(ctx.project.dir)) return
  const base = await ctx.server()
  const res = await fetch(`${base}/api/wp/ping`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-workpad-token': ctx.token },
    body: JSON.stringify({ session: agent, within: PING_WITHIN, ...roleOf() }),
  })
  if (!res.ok) throw new Error(`the ping failed: ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText}`)
}

/** The codes of the pongs in a conversation, the latest last: the line a channel pushed (agents.ts, pong). */
export const pongCodes = (text: string): string[] =>
  [...text.matchAll(/workpad: pong\.[^"]*?Run `workpad (?:-C (?:'[^']*'|\S+) )?agent ping ([0-9a-f]+)` to confirm/g)].map(m => m[1]!)

/**
 * Confirm the session's channel by the pong it pushed, when the conversation holds it: the proof that
 * what the channel pushes reaches the session, so nothing is confirmed without it. As `workpad agent
 * ping <code>` does; then, for a moment, until the channel listens on the session's pages, so the
 * reminder after it doesn't say nobody does. The line that says so, or null: no pong in it, or the
 * channel confirmed already.
 */
async function confirmFromTranscript(ctx: CommandContext, agent: string | null, text: string | null): Promise<string | null> {
  if (!agent || !text) return null
  const codes = pongCodes(text)
  if (!codes.length) return null
  const base = (await ctx.running())?.base
  if (!base) return null
  const get = async (route: string) => (await fetch(`${base}${route}`, { signal: AbortSignal.timeout(5000) })).json()
  const channels = (await get('/api/wp/channels')) as { session: string; confirmed: boolean }[]
  if (channels.some(c => c.session === agent && c.confirmed)) return null
  for (const code of codes.reverse()) {
    const res = await fetch(`${base}/api/wp/ping`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-workpad-token': ctx.token },
      // its own channel's only: a code in the conversation can be another session's (read from its output)
      body: JSON.stringify({ code, session: agent, ...roleOf() }),
    })
    if (!res.ok) continue
    // the channel takes its pages on once told: give it a moment, as the reminder reads who listens
    const until = Date.now() + 3000
    while (Date.now() < until) {
      const mine = ((await ctx.status()) as PageStatus[]).filter(p => p.subscribers.includes(agent)).map(p => p.page)
      const held = new Set(((await get('/api/wp/listeners')) as Listener[]).filter(l => l.agent === agent).map(l => l.page))
      if (mine.every(p => held.has(p))) break
      await new Promise(r => setTimeout(r, 200))
    }
    return `workpad: confirmed this session's channel by its pong in the conversation (${code}): answers on your pads come to you now`
  }
  return null
}

/**
 * The answers this agent received that its conversation doesn't hold yet: its channel sent them
 * (marked received as it does), and Claude Code keeps a channel's message until the turn ends. Told
 * apart by the transcript: an answer that reached the agent is in it, by its id (the channel's
 * message names it). Without a transcript, none: better a reminder too many than one missed.
 */
function inFlight(log: WpEvent[], agent: string | null, text: string | null): Set<string> {
  if (!agent || text === null) return new Set()
  const received = receivedBy(log, agent)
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
  console.log(`channel added to ${file}`)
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
