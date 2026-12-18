/**
 * Keeps which port is whose on this machine, so each server takes only its own or a free one.
 *
 * Which port is whose, on this machine. A port belongs to the first server that took it: a project's
 * own server (its owner is the project's .workpad folder) or the shared server (its state folder).
 * A server starting up takes only a port that is its own or nobody's, also when another's is free
 * at that moment (that server is stopped, or still starting): a tab of that project at that port
 * would otherwise show this one's pages. Without this, two projects swapped ports on every restart:
 * the one whose port was taken fell back to 4777, the other's, and so on.
 *
 * One file per port, `<port>`, holding its owner's folder: created only when absent (O_EXCL), so of
 * two servers starting at the same moment only one gets a port. A claim whose owner's folder is gone
 * for good (a project deleted, a worktree removed) is nobody's: the next server to look takes it.
 * A server that had to leave its port (something else listens there) takes a new one and lets the
 * old one go: from then on the new one is its port.
 *
 * It is a convenience, not a lock: where the folder can't be written, every port counts as free
 * and a server takes the first free one, as it did before.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { stateDir } from './entries.ts'

/**
 * Where the claims are: in the state folder of a throwaway machine (`$WORKPAD_STATE` or
 * `$WORKPAD_HOME` set, in tests), else in the user's temp folder, which a server started inside an
 * agent's sandbox can write as well as one started outside it (the state folder, in the home
 * folder, is out of a sandbox's reach).
 */
export function portsDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WORKPAD_STATE || env.WORKPAD_HOME) return path.join(stateDir(env), 'ports')
  return path.join(os.tmpdir(), `workpad-${process.getuid?.() ?? 'user'}`, 'ports')
}

/** What claiming a port came to: it was ours already, it is ours now, it is another's, or nobody keeps claims here. */
export type Claim = 'held' | 'new' | 'taken' | 'unknown'

/** The owner the claim of `port` names, or null. */
export function ownerOf(port: number, dir = portsDir()): string | null {
  try {
    return fs.readFileSync(path.join(dir, String(port)), 'utf8').trim() || null
  } catch {
    return null
  }
}

/**
 * Is `owner` gone for good: its folder is surely not there. One this process may not look into (a
 * folder outside an agent's sandbox) is still someone's.
 */
function gone(owner: string): boolean {
  try {
    fs.statSync(owner)
    return false
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT'
  }
}

function emptyLongAgo(file: string): boolean {
  try {
    return Date.now() - fs.statSync(file).mtimeMs > 10_000
  } catch {
    // let go of a moment ago: nobody's
    return true
  }
}

/** Claim `port` for `owner`, unless another has it. A claim kept is touched (the temp folder ages files out). */
export function claimPort(port: number, owner: string, dir = portsDir()): Claim {
  const file = path.join(dir, String(port))
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch {
    return 'unknown'
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, owner + '\n', { flag: 'wx' })
      return 'new'
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') return 'unknown'
    }
    const was = ownerOf(port, dir)
    if (was === owner) {
      try {
        const now = new Date()
        fs.utimesSync(file, now, now)
      } catch {}
      return 'held'
    }
    // one half written (empty) is someone's a moment from now; one whose owner is gone, or left
    // empty long ago, is nobody's
    if (was ? !gone(was) : !emptyLongAgo(file)) return 'taken'
    try {
      fs.unlinkSync(file)
    } catch {}
  }
  return 'taken'
}

/**
 * Record `port` as `owner`'s, whoever's claim was there: for a server listening on it, which no other
 * can then be. Two that claimed it at the same moment, of whom this one got it, may have left the
 * other's claim, or none. Written whole (a rename), so no one reads it half written.
 */
export function holdPort(port: number, owner: string, dir = portsDir()) {
  const tmp = path.join(dir, `.${port}.${process.pid}`)
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(tmp, owner + '\n')
    fs.renameSync(tmp, path.join(dir, String(port)))
  } catch {}
}

/** Let `port` go, if `owner` has it. */
export function releasePort(port: number, owner: string, dir = portsDir()) {
  if (ownerOf(port, dir) !== owner) return
  try {
    fs.unlinkSync(path.join(dir, String(port)))
  } catch {}
}

/** The ports `owner` has claimed, lowest first. */
export function ownedPorts(owner: string, dir = portsDir()): number[] {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter(n => /^\d+$/.test(n) && ownerOf(Number(n), dir) === owner)
    .map(Number)
    .sort((a, b) => a - b)
}
