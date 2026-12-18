/**
 * `workpad claude doctor`: checks that the Claude Code channel works and says how to fix it.
 *
 * `workpad claude doctor`: everything the channel needs to push the reader's answers into this
 * session, checked one by one, with what to do about each that fails. Each of these broke a channel
 * without a word once: Claude Code drops a server's messages when the session wasn't started with the
 * channels flag, a session reads .mcp.json from the folder it runs in only, and an Esc on "New MCP
 * server found" disables the server in a settings file `/mcp` then doesn't list at all (in a git
 * worktree without its own settings.local.json, in the main checkout's).
 *
 * The folder Claude Code runs in is not always the pages' project: a wrapper can hand a session in
 * one folder (a git worktree) the pages of another (a job's folder). .mcp.json and the approval are
 * read from Claude's folder (claudeFolder), and both are named when they differ.
 *
 * It reads, and changes nothing: the files, the claude process it runs under (its command line and
 * folder, with ps and lsof), and what the project's server says (never started for it). The
 * channel's command is started once, in Claude's folder, asked to initialize, and stopped.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import type { CommandContext } from '../../src/define.ts'
import { claudeFolder, claudePid, claudeProcess, real, recordedSession } from './session.ts'

const SERVER = 'workpad'
export const FLAG = '--dangerously-load-development-channels'

/** The command that starts a Claude Code session with the channel. */
export const START_WITH_CHANNEL = `claude ${FLAG} server:${SERVER}`

type Mark = 'ok' | 'fail' | 'skip'
interface Line {
  mark: Mark
  text: string
  /** what to do about it, for a fail */
  fix?: string
}

/** A JSON file, null when it isn't there, `undefined` when it can't be read or parsed (said in `why`). */
function readJson(file: string): { value: any; why?: string } | null {
  if (!fs.existsSync(file)) return null
  try {
    return { value: JSON.parse(fs.readFileSync(file, 'utf8')) }
  } catch (err) {
    return { value: undefined, why: (err as NodeJS.ErrnoException).code ?? 'not valid JSON' }
  }
}

/**
 * `$VAR`, `${VAR}` and `${VAR:-default}` in a command, its args or env as Claude Code expands them
 * (the default when VAR is unset or empty); CLAUDE_PROJECT_DIR is the project.
 */
export function expand(s: string, env: Record<string, string | undefined>): string {
  return s.replace(/\$\{(\w+)(?::-([^}]*))?\}|\$(\w+)/g, (_, a, fallback, b) => {
    const value = env[a ?? b]
    return fallback !== undefined && !value ? fallback : (value ?? '')
  })
}

/** Start the channel's command, ask it to initialize, and stop it: whether it answered, or why not. */
function probe(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise(resolve => {
    let out = ''
    let err = ''
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
    const done = (why: string | null) => {
      clearTimeout(timer)
      child.kill()
      resolve(why)
    }
    const timer = setTimeout(() => done(`no answer to initialize within 15s${err ? `: ${err.trim().split('\n').at(-1)}` : ''}`), 15000)
    child.on('error', e => done(`it doesn't start: ${e.message}`))
    child.on('exit', code => done(`it exited (${code}) before answering${err ? `: ${err.trim().split('\n').at(-1)}` : ''}`))
    child.stderr.on('data', d => (err += d))
    child.stdout.on('data', d => {
      out += d
      for (const line of out.split('\n'))
        try {
          if (JSON.parse(line)?.result?.serverInfo?.name === SERVER) return done(null)
        } catch {}
    })
    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'workpad-doctor', version: '1' } },
      }) + '\n',
    )
  })
}

/** The main checkout of a git worktree, or null when `dir` is no worktree (or no repository). */
export function mainCheckout(dir: string): string | null {
  const git = (...args: string[]) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  const common = git('rev-parse', '--path-format=absolute', '--git-common-dir')
  const own = git('rev-parse', '--path-format=absolute', '--git-dir')
  if (common.status !== 0 || own.status !== 0) return null
  if (common.stdout.trim() === own.stdout.trim()) return null
  return path.dirname(common.stdout.trim())
}

/** Where Claude Code is told to use or not use the project's .mcp.json servers, and what each says of ours. */
export function approvals(dir: string, home = os.homedir()): Line[] {
  const files: { file: string; read: (v: any) => any }[] = [
    { file: path.join(dir, '.claude', 'settings.json'), read: v => v },
    { file: path.join(dir, '.claude', 'settings.local.json'), read: v => v },
  ]
  const main = mainCheckout(dir)
  if (main && !fs.existsSync(path.join(dir, '.claude', 'settings.local.json')))
    files.push({ file: path.join(main, '.claude', 'settings.local.json'), read: v => v })
  files.push({ file: path.join(home, '.claude', 'settings.json'), read: v => v })
  files.push({ file: path.join(home, '.claude.json'), read: v => v?.projects?.[dir] })

  const lines: Line[] = []
  let enabled: string | null = null
  const unreadable: string[] = []
  for (const { file, read } of files) {
    const json = readJson(file)
    if (!json) continue
    if (json.value === undefined) {
      unreadable.push(`${file} (${json.why})`)
      continue
    }
    const scope = read(json.value)
    if (!scope) continue
    if (Array.isArray(scope.disabledMcpjsonServers) && scope.disabledMcpjsonServers.includes(SERVER))
      lines.push({
        mark: 'fail',
        text: `the server is disabled in ${file} (disabledMcpjsonServers)`,
        fix: `remove "${SERVER}" from disabledMcpjsonServers there, then restart the session`,
      })
    if (
      !enabled &&
      (scope.enableAllProjectMcpServers === true ||
        (Array.isArray(scope.enabledMcpjsonServers) && scope.enabledMcpjsonServers.includes(SERVER)))
    )
      enabled = file
  }
  for (const file of unreadable)
    lines.push({ mark: 'skip', text: `couldn't read ${file}: a setting there isn't checked` })
  if (!lines.some(l => l.mark === 'fail'))
    lines.push(
      enabled
        ? { mark: 'ok', text: `the server is enabled (${enabled}) and disabled nowhere` }
        : {
            mark: 'fail',
            text: 'the server is approved nowhere: Claude Code asks "New MCP server found" at the next start, and an Esc there disables it',
            fix: `answer "Use this MCP server", or add "enabledMcpjsonServers": ["${SERVER}"] to ${path.join(dir, '.claude', 'settings.local.json')}`,
          },
    )
  return lines
}

/**
 * Was the claude process this runs under started with the channels flag: null when it can't be
 * told (no claude process above this one, or its command line can't be read).
 */
export function startedWithChannel(): boolean | null {
  const pid = claudePid()
  const args = pid ? claudeArgs(pid) : null
  return args == null ? null : new RegExp(`${FLAG}(=|\\s+)\\S*server:${SERVER}\\b`).test(args)
}

/** The claude process's command line. */
function claudeArgs(pid: number): string | null {
  const ps = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' })
  return ps.status === 0 ? ps.stdout.trim() : null
}

/**
 * The checks of what Claude Code reads where it runs (`claude`, see claudeFolder): which folder
 * that is, beside the pages' project (`pages`), when the two differ; the channel in its .mcp.json,
 * and that its command answers, started there as Claude Code starts it; and the server approved and
 * disabled nowhere in its settings. Each fix points at the folder it is for.
 */
export async function channelChecks(
  pages: string,
  claude: { dir: string; from: string | null },
  home = os.homedir(),
): Promise<Line[]> {
  const dir = claude.dir
  const apart = real(pages) !== dir
  const lines: Line[] = []
  if (apart)
    lines.push({
      mark: 'skip',
      text: `pages: ${pages}; Claude's project: ${dir} (${claude.from ?? 'no Claude Code session found'}). The channel and its approval are read from Claude's`,
    })
  else if (claude.from)
    lines.push({ mark: 'ok', text: `Claude Code runs in the project's folder (${dir})` })
  const install = apart ? `workpad claude install --claude-dir ${dir}` : 'workpad claude install'

  // the channel in .mcp.json, and its command starts
  const mcpFile = path.join(dir, '.mcp.json')
  const mcp = readJson(mcpFile)
  const entry = mcp?.value?.mcpServers?.[SERVER]
  if (!mcp) lines.push({ mark: 'fail', text: `no ${mcpFile}`, fix: install })
  else if (mcp.value === undefined) lines.push({ mark: 'fail', text: `${mcpFile}: ${mcp.why}`, fix: 'fix the file' })
  else if (!entry?.command) lines.push({ mark: 'fail', text: `${mcpFile} has no "${SERVER}" server`, fix: install })
  else {
    const base = { ...process.env, CLAUDE_PROJECT_DIR: dir }
    const own = Object.entries((entry.env ?? {}) as Record<string, string>).map(([k, v]) => [k, expand(String(v), base)])
    const env = { ...base, ...Object.fromEntries(own) }
    const command = expand(entry.command, env)
    const args = ((entry.args ?? []) as string[]).map(a => expand(a, env))
    const why = await probe(command, args, dir, env)
    const shown = [entry.command, ...(entry.args ?? [])].join(' ')
    lines.push(
      why
        ? { mark: 'fail', text: `the channel's command in ${mcpFile} doesn't answer: ${why}`, fix: `run it by hand in ${dir} to see why: ${shown}` }
        : { mark: 'ok', text: `${mcpFile} has the channel, and its command answers (${shown})` },
    )
  }

  // enabled, and disabled in no settings scope
  lines.push(...approvals(dir, home))
  return lines
}

/** The workpad version a project pins (its package.json), and the one installed there, when it has them. */
function pinned(dir: string): { pin: string | null; installed: string | null } {
  const pkg = readJson(path.join(dir, 'package.json'))?.value
  const pin = pkg?.dependencies?.['@bigmistqke/workpad'] ?? pkg?.devDependencies?.['@bigmistqke/workpad'] ?? null
  const installed = readJson(path.join(dir, 'node_modules', '@bigmistqke', 'workpad', 'package.json'))?.value?.version ?? null
  return { pin, installed }
}

export async function doctor(ctx: CommandContext) {
  const dir = ctx.project.dir
  // 1. where Claude Code runs; the channel in its .mcp.json; 2. approved, and disabled in no settings scope
  const lines = await channelChecks(dir, claudeFolder(dir))

  // 3. the session: started with the flag
  const pid = claudePid()
  const envSession = process.env.CLAUDE_CODE_SESSION_ID || null
  if (!pid)
    lines.push({
      mark: 'skip',
      text: envSession
        ? "couldn't find the claude process (is ps permitted here?): its launch flag is not checked"
        : 'not run from a Claude Code session: its launch and channel are not checked',
    })
  else {
    const args = claudeArgs(pid)
    if (args == null) lines.push({ mark: 'skip', text: `couldn't read the command line of claude (pid ${pid})` })
    else if (new RegExp(`${FLAG}(=|\\s+)\\S*server:${SERVER}\\b`).test(args))
      lines.push({ mark: 'ok', text: `the session was started with ${FLAG} server:${SERVER}` })
    else
      lines.push({
        mark: 'fail',
        text: `the session was started without ${FLAG} server:${SERVER}: Claude Code drops what the channel sends`,
        fix: `restart it with: claude ${FLAG} server:${SERVER} (a resume or a restore keeps no flag it wasn't given)`,
      })
  }

  // 4. the server, its version, and a channel for this session; 5. its ping confirmed
  // a server that accepts connections but doesn't answer is said as stuck, not as not running
  let stuckWhy: string | null = null
  const server = await ctx.running().catch(err => ((stuckWhy = (err as Error).message), null))
  const { pin, installed } = pinned(dir)
  if (stuckWhy) lines.push({ mark: 'fail', text: stuckWhy, fix: 'restart the server' })
  else if (!server) lines.push({ mark: 'fail', text: "the project's server isn't running", fix: 'workpad show <page> starts it; a shared server is started outside the sandboxes (workpad serve)' })
  else {
    const expected = installed ?? ctx.version
    lines.push(
      server.version === expected
        ? { mark: 'ok', text: `the server runs at ${server.base}, ${server.version}${pin ? ` (pinned ${pin})` : ''}` }
        : {
            mark: 'fail',
            text: `the server runs ${server.version}, the project ${installed ? `has ${installed} installed` : `runs ${ctx.version}`}${pin ? ` (pinned ${pin})` : ''}`,
            fix: 'restart the server so it runs the installed version',
          },
    )
    // the session as the channel follows it: what the hooks recorded for this claude process, else the environment's
    const session = pid ? (recordedSession(ctx.dataDir, claudeProcess()) ?? envSession) : envSession
    if (pid && !session) lines.push({ mark: 'fail', text: 'no session id: the hooks recorded none and CLAUDE_CODE_SESSION_ID is empty', fix: 'workpad claude install, then restart the session' })
    else if (session) {
      const channels: { session: string; confirmed: boolean }[] | null = await fetch(`${server.base}/api/wp/channels`, {
        headers: { 'x-workpad-token': ctx.token },
        signal: AbortSignal.timeout(5000),
      })
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null)
      const mine = channels?.filter(c => c.session === session) ?? []
      if (!channels) lines.push({ mark: 'skip', text: `the server doesn't list its channels (older than ${ctx.version}?)` })
      else if (!mine.length)
        lines.push({
          mark: 'fail',
          text: `no channel holds a line for this session (${session}) at the server`,
          fix: 'restart the session with the flag; when it has one already, see .workpad/claude/channel.log',
        })
      else {
        lines.push({ mark: 'ok', text: `a channel holds a line for this session (${session})` })
        lines.push(
          mine.some(c => c.confirmed)
            ? { mark: 'ok', text: 'its ping was confirmed: what it pushes reaches the session' }
            : { mark: 'fail', text: 'its ping was never confirmed: it listens on no page yet', fix: 'workpad agent ping, and confirm the pong it pushes' },
        )
        // it follows the pages the session is subscribed to, and no other: say which, so none isn't taken for all
        const pages = (await ctx.status().catch(() => [])).filter(p => p.subscribers.includes(session)).map(p => p.page)
        lines.push({
          mark: 'skip',
          text: pages.length
            ? `it follows ${pages.length} page${pages.length > 1 ? 's' : ''}, those this session is subscribed to: ${pages.join(', ')}`
            : 'it follows no page: only those this session made (workpad new) or listened on by name (listen --page) are its own',
        })
      }
    }
  }

  const sign: Record<Mark, string> = { ok: '✓', fail: '✗', skip: '–' }
  for (const l of lines) console.log(`${sign[l.mark]} ${l.text}${l.fix ? `\n    → ${l.fix}` : ''}`)
  const failed = lines.filter(l => l.mark === 'fail').length
  console.log(failed ? `\n${failed} to fix.` : '\nThe channel has what it needs.')
  if (failed) process.exitCode = 1
}
