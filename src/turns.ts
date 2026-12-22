/**
 * When an agent session's turn last ended.
 *
 * A coding agent's harness gives the session what a channel pushes (the pong of `workpad agent
 * ping`, an answer) only once its turn ends, so `workpad agent ping --wait`, run in the background
 * while the agent works on, counts its timeout from the first turn end after its ping, not from the
 * ping. The plugins of coding agents record it: - claude: the SessionStart hook marks the session as
 * one whose turn ends are recorded, and the Stop hook records each end it lets happen (not one it
 * continues with a reminder); - opencode: its channel marks a session once it follows it, and `hook
 * stop`, which the plugin opencode loads runs when the session goes idle, records each end. The file
 * holds the time of the last end (ms since the epoch, this machine's clock, as the wait's), or
 * nothing: marked, no end yet. A session without a file (another harness, a hook not installed) has
 * none of this, and the wait counts from its ping.
 */
import fs from 'node:fs'
import path from 'node:path'

/** The folder in `.workpad/` the turn ends are kept in: bookkeeping, which the server doesn't watch. */
export const TURNS_DIR = 'turns'

const dirOf = (wp: string) => path.join(wp, TURNS_DIR)
const fileOf = (wp: string, session: string) => path.join(dirOf(wp), encodeURIComponent(session))

/** Records older than this go when a turn end is written: their sessions are long over. */
const KEEP = 7 * 24 * 3600_000

/**
 * Record for `session` that its turn ended now (`ended`), or only that its turn ends are recorded
 * (a mark: an end recorded before stays).
 */
export function recordTurn(wp: string, session: string | null, ended: boolean) {
  if (!session) return
  const dir = dirOf(wp)
  const file = fileOf(wp, session)
  if (!ended && fs.existsSync(file)) return
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, '.gitignore'), "# when each agent session's turn last ended; not for git\n*\n")
  }
  if (ended)
    for (const name of fs.readdirSync(dir))
      if (name !== '.gitignore' && Date.now() - fs.statSync(path.join(dir, name)).mtimeMs > KEEP)
        fs.rmSync(path.join(dir, name), { force: true })
  fs.writeFileSync(`${file}.tmp`, ended ? String(Date.now()) : '')
  fs.renameSync(`${file}.tmp`, file)
}

/**
 * When `session`'s current turn started, as far as is recorded (ms): its last turn's end, else when
 * its turn ends began to be recorded (the session's start); null when nothing is recorded.
 */
export function turnStart(wp: string, session: string): number | null {
  const turns = lastTurnEnd(wp, session)
  if (!turns) return null
  if (turns.ended !== null) return turns.ended
  try {
    return fs.statSync(fileOf(wp, session)).mtimeMs
  } catch {
    return null
  }
}

/**
 * What is recorded of `session`'s turns: null when nothing is (its turn ends aren't recorded);
 * else when its last turn ended, null when none has since it was marked.
 */
export function lastTurnEnd(wp: string, session: string): { ended: number | null } | null {
  let text: string
  try {
    text = fs.readFileSync(fileOf(wp, session), 'utf8')
  } catch {
    return null
  }
  const ended = Number(text)
  return { ended: text && Number.isFinite(ended) ? ended : null }
}
