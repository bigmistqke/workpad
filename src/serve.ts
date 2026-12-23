/**
 * Runs a server as a process of its own: `workpad serve`, which `workpad show` starts in the
 * background.
 *
 * One way to start a server, whatever it serves (src/hub.ts): one project (`project`), or the
 * machine config's root. What differs follows from that. Its state folder, where it keeps its record
 * (`server.json`, with its port, process, version and $WORKPAD_URL or the machine config's url: see
 * serverUrl in entries.ts), the lock of a start and its claim on a port (ports.ts), is the project's
 * `.workpad/` for one project and the machine's state folder for the root. It listens on the port it
 * had (its claim, else its record), else the first (the machine config's port for the root, else the
 * default), else the next free one that no other server has. One runs per state folder: a second
 * leaves for the first.
 */
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { DEFAULT_PORT, type Project } from './config.ts'
import { watchServer, watchStalls } from './watchdog.ts'
import { alive, recordFile, recordedPid, recordedPort, recordedServer, whereOf as where, type RecordedServer, type Serves } from './running.ts'
export type { Serves }
import { listenHost, machineConfigFile, readMachineConfig, serverUrl } from './entries.ts'
import { createHub, shutdownTokenFile } from './hub.ts'
import { claimPort, holdPort, ownedPorts, portsDir, releasePort } from './ports.ts'
import { compareVersions, VERSION } from './package.ts'
import { projectRefusal } from './migrate.ts'

/** Run a server, recorded where the command line finds it. Exits (0) when one serves it already. */
export async function start(serves: Serves): Promise<number> {
  const { project } = serves
  const { state, served } = where(serves)
  const name = project ? project.name : 'the root'
  const other = await recordedServer(state, { dir: served, except: process.pid })
  if (other) {
    // a newer workpad takes over from an older server of the root; a project's own is used as it is
    // (an open question: see the project-remotes pad, "One server")
    if (project || compareVersions(VERSION, other.version) <= 0) {
      console.log(`workpad: ${name} is already served at ${other.origin} (workpad ${other.version})`)
      process.exit(0)
    }
    await takeOver(other, state)
  }
  // one that runs but doesn't answer yet (starting, or busy as every client reconnects to it) is
  // serving too: a second would take another port, and the first would leave for it
  const recorded = recordedPid(state)
  if (!other && recorded && recorded !== process.pid && alive(recorded)) {
    console.log(`workpad: ${name} is already served by pid ${recorded}, which doesn't answer yet`)
    process.exit(0)
  }
  const machine = readMachineConfig(serves.dir)
  if (!project && !machine) throw new Error(`no machine config: ${machineConfigFile(serves.dir)}`)
  const first = project ? DEFAULT_PORT : (machine?.port ?? DEFAULT_PORT)
  const candidates = [
    ...new Set([other ? Number(new URL(other.origin).port) : null, ...portCandidates(state, first)].filter((p): p is number => p != null && !!(p || first === 0))),
  ]
  // its own port taken: by a server of the same folder started at the same moment, which serves it
  // then; else by something else, and this one moves
  const serving = await listen(serves, candidates, {
    ownTaken: async taken => {
      if (!(await servesFolder(taken, served))) return
      console.log(`workpad: ${name} is already served at http://localhost:${taken}`)
      process.exit(0)
    },
    onShutdown: () => process.exit(0),
  })
  if (!serving) throw new Error(`no free port from ${first} to ${first + 50} that no other server has`)
  const { port } = serving
  watchStalls()
  // gone: the record keeps the port, without a process, so the next server knows its port even
  // where the claims (ports.ts) can't be kept
  process.on('exit', serving.unrecord)
  // one server per state folder: should another have started at the same moment, whichever one
  // server.json names last stays, and the others leave (their clients reconnect to it)
  const yieldToOther = async () => {
    if (await recordedServer(state, { dir: served, except: process.pid })) {
      console.log(`workpad: another server of ${name} took over`)
      process.exit(0)
    }
    holdPort(port, state)
  }
  setTimeout(yieldToOther, 1500).unref()
  setInterval(yieldToOther, 30000).unref()
  leaveWhenGone(project?.dir ?? state)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => process.exit(0))
  const origin = serving.url ?? `http://localhost:${port}`
  console.log(`workpad ${VERSION}: ${project ? `${project.name} (${project.dir})` : 'the root'} at ${origin}`)
  if (!project) for (const p of serving.projects()) console.log(`  ${origin}${p.base}/  ${p.dir}`)
  return port
}

/**
 * Leave when there is nothing left to serve: `folder` is gone (a project removed, a worktree cleaned
 * up, a test's temporary folder), or the process $WORKPAD_STOP_WITH names ended. A server runs in the
 * background, apart from the command that started it, so nothing else ends it: the tests set
 * $WORKPAD_STOP_WITH to their own process (test/servers.ts), and a test run that was killed takes its
 * servers with it. A look every second. The folder is known by its inode: one made again at the same
 * path (a write that recreates it) is another folder.
 */
function leaveWhenGone(folder: string) {
  const ino = fs.statSync(folder).ino
  const owner = Number(process.env.WORKPAD_STOP_WITH) || null
  setInterval(() => {
    if (fs.statSync(folder, { throwIfNoEntry: false })?.ino !== ino) {
      console.log(`workpad: ${folder} is gone; stopping`)
      process.exit(0)
    }
    if (owner && !alive(owner)) {
      console.log(`workpad: process ${owner} ($WORKPAD_STOP_WITH) ended; stopping`)
      process.exit(0)
    }
  }, 1000).unref()
}

/**
 * The ports a server tries, in order: its own (see ports.ts), else the one it had last time unless
 * another has it since, else `first` and the 50 after it; with `first` 0, any free port the system gives. `state`: its state folder (a project's `.workpad/`).
 */
export function portCandidates(state: string, first = DEFAULT_PORT): number[] {
  // 0 (the config's port, or $WORKPAD_PORT): any free port, anew at each start (the tests' servers)
  if (first === 0) return [0]
  return [
    ...new Set(
      [ownedPorts(state)[0], recordedPort(state), first, ...Array.from({ length: 50 }, (_, i) => first + 1 + i)].filter(
        (p): p is number => !!p,
      ),
    ),
  ]
}

/** A server listening, as listen leaves it. */
export interface Serving {
  port: number
  /** where it says it is reached, when not at localhost */
  url: string | null
  /** the projects it serves now */
  projects(): { dir: string; base: string }[]
  /** take this process out of server.json, keeping the port there for the next server */
  unrecord(): void
  /** stop serving: its watches and connections closed, its port let go, and unrecord() */
  close(): Promise<void>
}

/**
 * A server, listening on the first of `candidates` that is free and nobody else's (listenOwn), and
 * recorded in its state folder's server.json, where the command line finds it; null when none is.
 * What start() runs in a process of its own; a browser test file runs its tests' servers this way,
 * many in one process (test/browser/server-host.ts). `ownTaken`: its own port is taken by something
 * else; `onShutdown`: a newer workpad asked it to make way.
 */
export async function listen(
  serves: Serves,
  candidates: number[],
  { ownTaken, onShutdown }: { ownTaken?: (port: number) => Promise<void>; onShutdown?: () => void } = {},
): Promise<Serving | null> {
  const { project } = serves
  const { state } = where(serves)
  const machine = readMachineConfig(serves.dir)
  if (project) {
    // data older than this workpad isn't served as if it were new: `workpad migrate` first. With
    // the root, each project is refused on its own (hub.ts) and the others are served
    const refusal = await projectRefusal(project)
    if (refusal) throw new Error(refusal)
    fs.mkdirSync(project.pagesDir, { recursive: true })
  }
  fs.mkdirSync(state, { recursive: true })
  const host = listenHost(machine)
  // the machine config's url is where the root's server is reached: a project's takes $WORKPAD_URL alone
  const url = serverUrl(project ? null : machine)
  // a server of the root reads the machine config's origins itself, as it changes
  const origins = project ? [...(machine?.origins ?? []), ...(url ? [url] : [])] : []
  const wp = createHub({ project, dir: serves.dir, state, origins, onShutdown })
  await wp.ready()
  const server = http.createServer((req, res) => {
    void wp.handle(req, res)
  })
  server.on('upgrade', (req, conn, head) => wp.upgrade(req, conn, head))
  const port = await listenOwn(server, candidates, host, state, ownTaken)
  if (!port) {
    wp.close()
    return null
  }
  const file = recordFile(state)
  fs.writeFileSync(file, JSON.stringify({ port, pid: process.pid, version: VERSION, ...(url && { url }) }, null, 2) + '\n')
  // listening: from now on its slow requests and socket errors go to its log
  watchServer(server)
  // the command that started this server waits for it; others can now find it
  try {
    fs.unlinkSync(path.join(state, 'server.lock'))
  } catch {}
  const unrecord = () => {
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (record.pid !== process.pid) return
      delete record.pid
      fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n')
    } catch {}
  }
  return {
    port,
    url,
    projects: () => wp.projects(),
    unrecord,
    async close() {
      wp.close()
      server.closeAllConnections()
      await new Promise(r => server.close(r))
      releasePort(port, state)
      unrecord()
    },
  }
}

/** A server of one project, listening (listen): what the browser tests run, many in one process. */
export const serveProject = (project: Project, candidates: number[], ownTaken?: (port: number) => Promise<void>) =>
  listen({ project }, candidates, { ownTaken })

/**
 * Listen on the first of `candidates` that is `owner`'s or nobody's (see ports.ts), and keep it as
 * `owner`'s from then on: one it had before and now left (something else listens there) is let go.
 * `ownTaken`: called with `owner`'s own port when something else listens there, before moving on.
 * Null when none is free.
 */
export async function listenOwn(
  server: http.Server,
  candidates: number[],
  host: string,
  owner: string,
  ownTaken?: (port: number) => Promise<void>,
  dir = portsDir(),
): Promise<number | null> {
  for (const port of candidates) {
    // 0: whichever port the system gives, so no other process can take it between choosing and binding
    if (port === 0) {
      if (!(await listenOn(server, 0, host))) continue
      const bound = (server.address() as AddressInfo).port
      holdPort(bound, owner, dir)
      for (const old of ownedPorts(owner, dir)) if (old !== bound) releasePort(old, owner, dir)
      return bound
    }
    const claim = claimPort(port, owner, dir)
    if (claim === 'taken') continue
    if (!(await listenOn(server, port, host))) {
      if (claim === 'new') releasePort(port, owner, dir)
      else if (claim === 'held') await ownTaken?.(port)
      continue
    }
    holdPort(port, owner, dir)
    for (const old of ownedPorts(owner, dir)) if (old !== port) releasePort(old, owner, dir)
    return port
  }
  return null
}

/** Is what listens on `port` at localhost the server of the folder `dir` (its project's, or the machine folder)? Asked a few times: one just started may not answer yet. */
async function servesFolder(port: number, dir: string): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/api/wp/health`, { signal: AbortSignal.timeout(1000) })
      return res.ok && (await res.json())?.dir === dir
    } catch {}
    await new Promise(r => setTimeout(r, 300))
  }
  return false
}

/** Ask an older server of the root to make way, and wait until it has (else end its process). */
async function takeOver(other: RecordedServer, state: string) {
  console.log(`workpad ${VERSION}: taking over from the server ${other.version} at ${other.origin}`)
  // the token that says this is the user's own workpad: none to read, and it is asked without one
  let token = ''
  try {
    token = fs.readFileSync(shutdownTokenFile(state), 'utf8').trim()
  } catch {}
  try {
    await fetch(`${other.origin}/api/wp/shutdown`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token && { 'x-workpad-token': token }) },
      body: JSON.stringify({ version: VERSION }),
      signal: AbortSignal.timeout(2000),
    })
  } catch {}
  const gone = async () => {
    try {
      await fetch(`${other.origin}/api/wp/health`, { signal: AbortSignal.timeout(300) })
      return false
    } catch {
      return true
    }
  }
  for (let i = 0; i < 25; i++) {
    if (await gone()) return
    await new Promise(r => setTimeout(r, 200))
  }
  // one that does not know /api/wp/shutdown (from before it moved): its process, by the pid it gave
  try {
    process.kill(other.pid, 'SIGTERM')
  } catch {}
  for (let i = 0; i < 25 && !(await gone()); i++) await new Promise(r => setTimeout(r, 200))
}

function listenOn(server: http.Server, port: number, host: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off('listening', onListening)
      err.code === 'EADDRINUSE' ? resolve(false) : reject(err)
    }
    const onListening = () => {
      server.off('error', onError)
      resolve(true)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, host)
  })
}
