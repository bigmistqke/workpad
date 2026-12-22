/**
 * Finds a project's running server and checks it is the right one.
 *
 * Finding a project's running server: where .workpad/server.json says it is (its URL when one is
 * configured, else its port at localhost), checked by asking the server which project it serves (the
 * port may since have been taken by another project's). The command line uses it to reach the
 * server, and a starting server to see whether one runs already.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { Project } from './config.ts'
import { machineServerFile, matchesRoot, readMachineConfig } from './entries.ts'
import { lookup, lookupOf, serverName } from './lookup.ts'
import { timer } from './timers.ts'

/**
 * How long a server may take to say it is there (timers.ts): a loaded machine (many agents, builds)
 * can take seconds, and a server taken for gone is one a command starts again or does without.
 */
const healthTimeout = () => timer('health')

/**
 * Is the name of the server at `origin` looked up (lookup.ts)? Waited for before its health check,
 * as long as the lookup timer: an mDNS name can take seconds, which is not the server being slow to
 * answer. False when the name has no address, or its lookup goes on longer (slowLookup says so).
 */
export async function nameFound(origin: string): Promise<boolean> {
  let wait: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      serverName(new URL(origin).hostname).then(() => true),
      new Promise<boolean>(resolve => (wait = setTimeout(() => resolve(false), timer('lookup')))),
    ])
  } catch {
    return false
  } finally {
    clearTimeout(wait)
  }
}

/**
 * What to say about `who` (the server, the shared server) at `origin` when its health check got no
 * answer because its name is still being looked up; null when it isn't. Such a server may well run:
 * it is not said to be not running.
 */
export function slowLookup(origin: string, who = 'the server'): string | null {
  const { hostname } = new URL(origin)
  const looking = lookupOf(hostname)
  if (!looking || looking.took !== null) return null
  const s = (ms: number) => `${(ms / 1000).toFixed(1)}s`
  return `${who} at ${origin} didn't answer within ${s(timer('lookup'))}: looking up its name ${hostname} has taken ${s(Date.now() - looking.started)} and goes on. The machine's name lookup (mDNS) is slow; try again`
}

/** The port the last server of this project recorded, or null. */
export function recordedPort(project: Project): number | null {
  try {
    return Number(JSON.parse(fs.readFileSync(project.serverFile, 'utf8')).port) || null
  } catch {
    return null
  }
}

/**
 * Where the server a record (a server.json) names is reached: the URL it recorded (a server in a
 * container, see serverUrl in entries.ts), else its port at localhost; null without a record.
 */
export function recordedOrigin(file: string): string | null {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (typeof record.url === 'string' && record.url) return record.url
    return Number(record.port) ? `http://localhost:${Number(record.port)}` : null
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

/**
 * A wait for a project's server to start: next(ms) resolves when its server.json or server.lock
 * changes (a starting server writes the one once it listens, then removes the other), or after `ms`,
 * whichever comes first; a change since the last next() resolves it at once. Without a way to watch
 * the folder, it waits the `ms`. close() when done.
 */
export function serverFileChanges(project: Project): { next(ms: number): Promise<void>; close(): void } {
  const names = new Set([path.basename(project.serverFile), 'server.lock'])
  let changed = false
  let wake: (() => void) | null = null
  let watcher: fs.FSWatcher | undefined
  try {
    watcher = fs.watch(project.wp, (_, name) => {
      if (name && !names.has(String(name))) return
      changed = true
      wake?.()
    })
    watcher.on('error', () => {})
  } catch {
    /* polled alone */
  }
  return {
    next(ms) {
      return new Promise(resolve => {
        const done = () => {
          clearTimeout(timer)
          wake = null
          changed = false
          resolve()
        }
        const timer = setTimeout(done, changed ? 0 : ms)
        wake = done
      })
    },
    close: () => watcher?.close(),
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
  const base = recordedOrigin(project.serverFile)
  if (!base || !(await nameFound(base))) return null
  try {
    const res = await fetch(`${base}/api/wp/health`, { signal: AbortSignal.timeout(healthTimeout()) })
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
  projects: { server: string; dir: string; base: string }[]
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
 * The machine's running shared server, or null: where its record says it is, checked by asking it.
 * `rescan`: have it look for projects first (one just made, say). `except`: a process not to count.
 */
export async function sharedServer(
  file: string,
  { rescan = false, except }: { rescan?: boolean; except?: number } = {},
): Promise<SharedServer | null> {
  const origin = recordedOrigin(file)
  if (!origin || !(await nameFound(origin))) return null
  try {
    const res = await fetch(`${origin}/api/wp/health${rescan ? '?rescan' : ''}`, {
      signal: AbortSignal.timeout(healthTimeout()),
    })
    const health = res.ok ? await res.json() : null
    if (!health?.hub || health.pid === except) return null
    return { origin, pid: health.pid, version: String(health.version ?? '0.0.0'), projects: health.projects ?? [] }
  } catch {
    return null
  }
}

/**
 * Does something accept connections at `origin` (a server's, as recordedOrigin gives it)? For a
 * server whose health check got no answer: one that accepts but doesn't answer is stuck (its event
 * loop blocked, or out of file descriptors), which is not the same as one that isn't running, and is
 * said otherwise. Localhost is asked at 127.0.0.1, where the servers listen by default.
 */
export async function accepts(origin: string, timeout = 1000): Promise<boolean> {
  const url = new URL(origin)
  const host = url.hostname === 'localhost' ? '127.0.0.1' : url.hostname.replace(/^\[|\]$/g, '')
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80)
  if (!(await nameFound(origin))) return false
  return new Promise(resolve => {
    const socket = net.connect({ port, host, lookup })
    const done = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeout, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** Codes of a certificate Node doesn't trust (its CA isn't among Node's), as opposed to one that is wrong. */
const UNTRUSTED = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
])

/**
 * What to say about the server at `origin` whose certificate Node rejected with `err` (fetch's), or
 * null when it isn't a certificate's fault. Curl and the browser may well take it: they trust the
 * system's CAs, which Node doesn't by default.
 */
export function certificateProblem(origin: string, err: unknown): string | null {
  const cause = (err as { cause?: { code?: unknown; message?: unknown } } | null)?.cause
  const code = typeof cause?.code === 'string' ? cause.code : ''
  if (!/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return null
  const said = `Node rejects the certificate of the server at ${origin} (${code}: ${cause!.message})`
  return UNTRUSTED.has(code)
    ? `${said}. Have Node trust its CA: NODE_EXTRA_CA_CERTS=<the CA's .pem file>, or NODE_OPTIONS=--use-system-ca to take the system's`
    : said
}

/**
 * A server at `origin` that accepts connections and gives its health check no answer at all. One
 * whose certificate Node rejects answers no health check either, and is not stuck: that throws,
 * saying so (certificateProblem).
 */
export async function stuckAt(origin: string): Promise<boolean> {
  if (!(await accepts(origin))) return false
  try {
    await fetch(`${origin}/api/wp/health`, { signal: AbortSignal.timeout(2000) })
    return false
  } catch (err) {
    const certificate = certificateProblem(origin, err)
    if (certificate) throw new Error(certificate)
    return true
  }
}

/** What to say about a server at `origin` that accepts connections but didn't answer its health check. */
export const stuck = (origin: string, log: string) =>
  `the server at ${origin} accepts connections but doesn't answer: it is stuck (its event loop blocked, or out of file descriptors). Restart it; ${log} may say why`

/**
 * Is this project in the machine's root (see src/entries.ts)? Then the shared server serves
 * it, under its path, and no server of its own runs. A project outside every include runs its own.
 */
export function isShared(proj: Project): boolean {
  const config = readMachineConfig()
  return !!config && !!matchesRoot(config, proj.dir)
}

/**
 * The URL a project is served at now (`http://localhost:4777`, or `http://localhost:4777/rg/develop`
 * under the shared server; at the URL the server recorded when it has one,
 * `https://workpad.local/rg/develop`), or null when nothing serves it.
 */
export async function projectServer(proj: Project): Promise<string | null> {
  if (!isShared(proj)) return runningServer(proj)
  const file = machineServerFile()
  const shared = await sharedServer(file)
  if (!shared) return null
  // a project made a moment ago: the server looks again
  const mine =
    shared.projects.find(p => p.dir === proj.dir) ??
    (await sharedServer(file, { rescan: true }))?.projects.find(p => p.dir === proj.dir)
  return mine ? `${shared.origin}${mine.base}` : null
}
