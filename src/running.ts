// Finding a project's running server: the port in .whiteboard/server.json, checked by asking the
// server which project it serves (the port may since have been taken by another project's). The
// command line uses it to reach the server, and a starting server to see whether one runs already.
import fs from 'node:fs'
import net from 'node:net'
import type { Project } from './config.ts'

/**
 * How long a server may take to say it is there: a loaded machine (many agents, builds) can take
 * seconds, and a server taken for gone is one a command starts again or does without.
 */
const HEALTH_TIMEOUT = 5000

/** The port the last server of this project recorded, or null. */
export function recordedPort(project: Project): number | null {
  try {
    return Number(JSON.parse(fs.readFileSync(project.serverFile, 'utf8')).port) || null
  } catch {
    return null
  }
}

/** The process server.json names for this project, if it names one. */
export function recordedPid(project: Project): number | null {
  try {
    return Number(JSON.parse(fs.readFileSync(project.serverFile, 'utf8')).pid) || null
  } catch {
    return null
  }
}

/** Does process `pid` run? One of another user's (EPERM) does too. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The base URL of this project's running server, or null. `except`: a process to not count (the asking server itself). */
export async function runningServer(project: Project, { except }: { except?: number } = {}): Promise<string | null> {
  const port = recordedPort(project)
  if (!port) return null
  const base = `http://localhost:${port}`
  try {
    const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT) })
    const health = res.ok ? await res.json() : null
    return health?.dir === project.dir && health.pid !== except ? base : null
  } catch {
    return null
  }
}

/** The shared server as its health says: where it is, its version, the projects it serves. */
export interface SharedServer {
  origin: string
  pid: number
  version: string
  projects: { entry: string; dir: string; base: string }[]
}

/** The port the shared server recorded in the machine folder, or null. */
export function recordedSharedPort(file: string): number | null {
  try {
    return Number(JSON.parse(fs.readFileSync(file, 'utf8')).port) || null
  } catch {
    return null
  }
}

/**
 * The machine's running shared server, or null: the port in its record, checked by asking it.
 * `rescan`: have it look for projects first (one just made, say). `except`: a process not to count.
 */
export async function sharedServer(
  file: string,
  { rescan = false, except }: { rescan?: boolean; except?: number } = {},
): Promise<SharedServer | null> {
  const port = recordedSharedPort(file)
  if (!port) return null
  const origin = `http://localhost:${port}`
  try {
    const res = await fetch(`${origin}/api/health${rescan ? '?rescan' : ''}`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT),
    })
    const health = res.ok ? await res.json() : null
    if (!health?.hub || health.pid === except) return null
    return { origin, pid: health.pid, version: String(health.version ?? '0.0.0'), projects: health.projects ?? [] }
  } catch {
    return null
  }
}

/**
 * Does something accept connections on `port`? For a server whose health check got no answer: one
 * that accepts but doesn't answer is stuck (its event loop blocked, or out of file descriptors),
 * which is not the same as one that isn't running, and is said otherwise.
 */
export function accepts(port: number, timeout = 1000): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    const done = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeout, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** A server on `port` that accepts connections and gives its health check no answer at all. */
export async function stuckAt(port: number): Promise<boolean> {
  if (!(await accepts(port))) return false
  try {
    await fetch(`http://localhost:${port}/api/health`, { signal: AbortSignal.timeout(2000) })
    return false
  } catch {
    return true
  }
}

/** What to say about a server on `port` that accepts connections but didn't answer its health check. */
export const stuck = (port: number, log: string) =>
  `the server at http://localhost:${port} accepts connections but doesn't answer: it is stuck (its event loop blocked, or out of file descriptors). Restart it; ${log} may say why`
