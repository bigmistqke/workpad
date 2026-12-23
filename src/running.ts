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
import { machineDir, matchesRoot, readMachineConfig, stateDir } from './entries.ts'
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

/**
 * A server's record: `server.json` in its state folder, the project's `.workpad/` for a server of
 * one project, the machine's state folder for a server of the root.
 */
export const recordFile = (state: string) => path.join(state, 'server.json')

/** The port the last server of a state folder (a project's `.workpad/`, or the machine's) recorded, or null. */
export function recordedPort(state: string): number | null {
  try {
    return Number(JSON.parse(fs.readFileSync(recordFile(state), 'utf8')).port) || null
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

/** The process a state folder's server.json names, if it names one. */
export function recordedPid(state: string): number | null {
  try {
    return Number(JSON.parse(fs.readFileSync(recordFile(state), 'utf8')).pid) || null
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

/** The base URL of this project's running server of its own, or null. `except`: a process to not count (the asking server itself). */
export async function runningServer(project: Project, { except }: { except?: number } = {}): Promise<string | null> {
  return (await recordedServer(project.wp, { dir: project.dir, except }))?.origin ?? null
}

/** A running server as its record and its health say: where, its process, its version, what it serves. */
export interface RecordedServer {
  origin: string
  pid: number
  version: string
  /** the folder it says it serves: its one project's, or the machine folder */
  dir: string
  projects: { server: string; dir: string; base: string }[]
}

/**
 * The running server a state folder's record names, checked by asking it; null when none answers
 * there. `dir`: the folder it must say it serves (the port may since have been taken by another
 * project's server); `rescan`: have it look for projects first (one just made, say); `except`: a
 * process not to count (the asking server itself).
 */
export async function recordedServer(
  state: string,
  { dir, rescan = false, except }: { dir?: string; rescan?: boolean; except?: number } = {},
): Promise<RecordedServer | null> {
  const origin = recordedOrigin(recordFile(state))
  if (!origin || !(await nameFound(origin))) return null
  try {
    const res = await fetch(`${origin}/api/wp/health${rescan ? '?rescan' : ''}`, {
      signal: AbortSignal.timeout(healthTimeout()),
    })
    const health = res.ok ? await res.json() : null
    if (!health?.hub || health.pid === except || (dir !== undefined && health.dir !== dir)) return null
    return {
      origin,
      pid: health.pid,
      version: String(health.version ?? '0.0.0'),
      dir: String(health.dir ?? ''),
      projects: health.projects ?? [],
    }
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

/** What a server serves: one project, or the machine config's root (`dir` its machine folder, `state` its state folder). */
export interface Serves {
  project?: Project
  /** the machine folder (its config.json); default machineDir() */
  dir?: string
  /** a server of the root's state folder; default stateDir(). A server of one project's is its `.workpad/` */
  state?: string
}

/** Where a server keeps what it writes (its state folder), and the folder it says it serves (its health's `dir`). */
export const whereOf = (serves: Serves) => ({
  state: serves.project?.wp ?? serves.state ?? stateDir(),
  served: serves.project?.dir ?? serves.dir ?? machineDir(),
})

/**
 * What the server that serves a project serves: the machine config's root when its root includes
 * the project (see src/entries.ts), else the project alone.
 */
export function whoServes(proj: Project): Serves {
  const config = readMachineConfig()
  return config && matchesRoot(config, proj.dir) ? {} : { project: proj }
}

/**
 * The URL a project is served at now (`http://localhost:4777`, or `http://localhost:4777/rg/develop`
 * under a server of the root; at the URL the server recorded when it has one,
 * `https://workpad.local/rg/develop`), or null when nothing serves it.
 */
export async function projectServer(proj: Project): Promise<string | null> {
  const { state, served } = whereOf(whoServes(proj))
  const server = await recordedServer(state, { dir: served })
  if (!server) return null
  // a project made a moment ago: the server looks again
  const mine =
    server.projects.find(p => p.dir === proj.dir) ??
    (await recordedServer(state, { dir: served, rescan: true }))?.projects.find(p => p.dir === proj.dir)
  return mine ? `${server.origin}${mine.base}` : null
}

/**
 * Where the server that serves a project records itself: what it serves (whoServes), its state
 * folder, its record (`server.json`) and its log (`server.log`) there.
 */
export function serverRecord(proj: Project) {
  const serves = whoServes(proj)
  const { state, served } = whereOf(serves)
  return { serves, state, served, file: recordFile(state), log: path.join(state, 'server.log') }
}

/** The server that serves a project, running and answering, as its health says; null when none does. */
export function servingServer(proj: Project, options: { rescan?: boolean } = {}): Promise<RecordedServer | null> {
  const { state, served } = whereOf(whoServes(proj))
  return recordedServer(state, { dir: served, ...options })
}
