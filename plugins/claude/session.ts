/**
 * Finds which conversation a Claude Code process is on now.
 *
 * Which conversation a Claude Code process is on now. Claude Code puts the id in the environment
 * of what it starts (`CLAUDE_CODE_SESSION_ID`), but an MCP server keeps the environment it was
 * started with: on an interactive resume Claude Code starts its servers with a provisional id and
 * then switches the conversation to the resumed one, so the channel would follow nobody's pages.
 * A hook always gets the current id on its standard input (`session_id`), and it runs under the
 * same claude process as the channel. So each hook records the id under that process, and the
 * channel reads it back every round.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/**
 * The command line of the workpad this runs, for a command of it on another board (`-C <dir>`):
 * the channel and the hooks, when the channel serves another board than the session's folder's
 * (src/channel-moves.ts).
 */
export const workpadAt = (dir: string, ...args: string[]): [string, string[]] => [
  process.execPath,
  [
    fileURLToPath(new URL(`../../bin/workpad${path.extname(fileURLToPath(import.meta.url))}`, import.meta.url)),
    '-C',
    dir,
    ...args,
  ],
]

/** A process as ps lists it: its parent, when it started (ms, NaN when unread), its name. */
type Proc = { ppid: number; started: number; name: string }

/**
 * The machine's processes, from one ps, read once per process: a hook runs after every turn, and
 * each ps it started cost it a process (null: ps failed). In the C locale `lstart` is five words
 * (`Tue Dec 22 16:39:00 2026`) that Date.parse reads.
 */
let processes: Map<number, Proc> | null | undefined
function processTable(): Map<number, Proc> | null {
  if (processes !== undefined) return processes
  const ps = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,lstart=,comm='], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  })
  if (ps.status !== 0) return (processes = null)
  processes = new Map()
  for (const line of ps.stdout.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/)
    if (m) processes.set(Number(m[1]), { ppid: Number(m[2]), started: Date.parse(m[3]!), name: path.basename(m[4]!) })
  }
  return processes
}

/**
 * The pid of the claude process this one runs under: the nearest ancestor named `claude`, or null
 * when there is none (a claude run through node, a test, a terminal). One wrapper in between
 * (`npx workpad`) is looked past by name.
 */
export function claudePid(): number | null {
  const table = processTable()
  if (!table) return null
  for (let p = process.ppid; p > 1 && table.has(p); p = table.get(p)!.ppid) if (table.get(p)!.name === 'claude') return p
  return null
}

/**
 * The claude process this one runs under, as `<pid>-<start time>` (a pid is reused, its start time
 * tells the two apart): claudePid, or the parent when there is none.
 */
export function claudeProcess(): string {
  const pid = claudePid() ?? process.ppid
  const at = processTable()?.get(pid)?.started ?? NaN
  return Number.isNaN(at) ? String(pid) : `${pid}-${at / 1000}`
}

/** The folder a process runs in (with lsof), or null when it can't be read. */
function processCwd(pid: number): string | null {
  const lsof = spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' })
  if (lsof.status !== 0) return null
  return lsof.stdout.split('\n').find(l => l.startsWith('n'))?.slice(1) || null
}

/** A folder as the file system names it, symbolic links resolved (as given when it isn't there). */
export function real(dir: string): string {
  try {
    return fs.realpathSync(dir)
  } catch {
    return path.resolve(dir)
  }
}

/**
 * The folder Claude Code runs in, where it reads .mcp.json and its project settings: not always the
 * pages' project (a wrapper can hand a session another folder's pages). CLAUDE_PROJECT_DIR when set
 * (Claude Code gives it to hooks and MCP servers, not to an agent's commands); else the folder of
 * the claude process this one runs under (found with ps, else by the CLAUDE_PID Claude Code gives an
 * agent's commands); else, outside a session, `fallback`. With how it was found, for the doctor
 * (null: no session was found, and it is `fallback`).
 */
export function claudeFolder(fallback: string, env: NodeJS.ProcessEnv = process.env): { dir: string; from: string | null } {
  if (env.CLAUDE_PROJECT_DIR) return { dir: real(env.CLAUDE_PROJECT_DIR), from: 'CLAUDE_PROJECT_DIR' }
  const pid = claudePid() ?? (Number(env.CLAUDE_PID) || null)
  const cwd = pid ? processCwd(pid) : null
  if (cwd) return { dir: real(cwd), from: `the folder claude (pid ${pid}) runs in` }
  return { dir: real(fallback), from: null }
}

const sessionsDir = (dataDir: string) => path.join(dataDir, 'sessions')

/** The conversation a hook says this claude process is on; records of processes that ended go. */
export function recordSession(dataDir: string, session: string) {
  const dir = sessionsDir(dataDir)
  const file = path.join(dir, claudeProcess())
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === session) return
  fs.mkdirSync(dir, { recursive: true })
  for (const name of fs.readdirSync(dir)) if (!alive(Number(name.split('-')[0]))) fs.rmSync(path.join(dir, name))
  fs.writeFileSync(`${file}.tmp`, session)
  fs.renameSync(`${file}.tmp`, file)
}

/** The conversation the hooks last recorded for this claude process, or null when none ran yet. */
export function recordedSession(dataDir: string, claude: string): string | null {
  try {
    return fs.readFileSync(path.join(sessionsDir(dataDir), claude), 'utf8') || null
  } catch {
    return null
  }
}

function alive(pid: number) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}
