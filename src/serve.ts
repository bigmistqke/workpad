/**
 * Runs a project's server as a process of its own.
 *
 * Running a project's server as a process of its own (`workpad serve`, which `workpad show`
 * starts in the background): the shared server's own code with the project as its whole root
 * (createHub's `solo`), one per project, on its own port (the first it took: see
 * ports.ts), else the default, else the next free one that no other project has, recorded in
 * .workpad/server.json so the command line finds it
 * (with $WORKPAD_URL, where it is reached instead of at localhost: see serverUrl in entries.ts).
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { DEFAULT_PORT, type Project } from './config.ts'
import { watchServer, watchStalls } from './watchdog.ts'
import {
  alive,
  recordedPid,
  recordedPort,
  recordedSharedPort,
  runningServer,
  sharedServer,
  type SharedServer,
} from './running.ts'
import {
  listenHost,
  machineConfigFile,
  machineDir,
  machineServerFile,
  readMachineConfig,
  serverUrl,
  stateDir,
} from './entries.ts'
import { createHub, shutdownTokenFile } from './hub.ts'
import { claimPort, holdPort, ownedPorts, portsDir, releasePort } from './ports.ts'
import { compareVersions, VERSION } from './package.ts'
import { projectRefusal } from './migrate.ts'

/** Listen on the previous port, else the default, else the next free one; then record it in server.json. */
export async function start(project: Project): Promise<number> {
  // one server per project: another may have started a moment ago
  const other = await runningServer(project, { except: process.pid })
  if (other) {
    console.log(`workpad: ${project.name} is already served at ${other}`)
    process.exit(0)
  }
  // one that runs but doesn't answer yet (starting, or busy as every client reconnects to it) is
  // serving too: a second would take another port, and the first would leave for it
  const recorded = recordedPid(project)
  if (recorded && recorded !== process.pid && alive(recorded)) {
    console.log(`workpad: ${project.name} is already served by pid ${recorded}, which doesn't answer yet`)
    process.exit(0)
  }
  // its own port taken: by a server of this project started at the same moment, which serves it
  // then; else by something else, and this one moves
  const serving = await serveProject(project, portCandidates(project), async taken => {
    if (!(await servesProject(taken, project.dir))) return
    console.log(`workpad: ${project.name} is already served at http://localhost:${taken}`)
    process.exit(0)
  })
  if (serving) {
    const { port } = serving
    watchStalls()
    // gone: the record keeps the port, without a process, so the next server knows its port even
    // where the claims (ports.ts) can't be kept
    process.on('exit', serving.unrecord)
    // one server per project: should another have started at the same moment, whichever one
    // server.json names last stays, and the others leave (their clients reconnect to it)
    const yieldToOther = async () => {
      if (await runningServer(project, { except: process.pid })) {
        console.log('workpad: another server of this project took over')
        process.exit(0)
      }
      holdPort(port, project.wp)
    }
    setTimeout(yieldToOther, 1500).unref()
    setInterval(yieldToOther, 30000).unref()
    leaveWhenGone(project.dir)
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => process.exit(0))
    console.log(`workpad: ${project.name} (${project.dir}) at ${serverUrl(null) ?? `http://localhost:${port}`}`)
    return port
  }
  throw new Error(`no free port from ${DEFAULT_PORT} to ${DEFAULT_PORT + 50} that no other project has`)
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
 * The ports a project's server tries, in order: its own (see ports.ts), else the one it had last
 * time unless another has it since, else `first` and the 50 after it.
 */
export function portCandidates(project: Project, first = DEFAULT_PORT): number[] {
  return [
    ...new Set(
      [ownedPorts(project.wp)[0], recordedPort(project), first, ...Array.from({ length: 50 }, (_, i) => first + 1 + i)].filter(
        (p): p is number => !!p,
      ),
    ),
  ]
}

/** A project's server listening, as serveProject leaves it. */
export interface Serving {
  port: number
  /** take this process out of server.json, keeping the port there for the next server */
  unrecord(): void
  /** stop serving: its watches and connections closed, its port let go, and unrecord() */
  close(): Promise<void>
}

/**
 * A project's server, listening on the first of `candidates` that is free and nobody else's
 * (listenOwn), and recorded in its server.json, where the command line finds it; null when none
 * is. What start() runs in a process of its own; a browser test file runs its tests' servers this
 * way, many in one process (test/browser/server-host.ts).
 */
export async function serveProject(
  project: Project,
  candidates: number[],
  ownTaken?: (port: number) => Promise<void>,
): Promise<Serving | null> {
  // data older than this workpad isn't served as if it were new: `workpad migrate` first
  const refusal = await projectRefusal(project)
  if (refusal) throw new Error(refusal)
  fs.mkdirSync(project.pagesDir, { recursive: true })
  const machine = readMachineConfig()
  const host = listenHost(machine)
  // the machine config's url is the shared server's: a project's own takes $WORKPAD_URL alone
  const url = serverUrl(null)
  const origins = [...(machine?.origins ?? []), ...(url ? [url] : [])]
  // the same server as the shared one, its root this one folder, served at /
  // its state folder, where its remotes' tunnels are kept, is the project's own
  const wp = createHub({ solo: project, origins, state: project.wp })
  await wp.ready()
  const server = http.createServer((req, res) => {
    void wp.handle(req, res)
  })
  server.on('upgrade', (req, conn, head) => wp.upgrade(req, conn, head))
  const owner = project.wp
  const port = await listenOwn(server, candidates, host, owner, ownTaken)
  if (!port) {
    wp.close()
    return null
  }
  fs.writeFileSync(project.serverFile, JSON.stringify({ port, pid: process.pid, ...(url && { url }) }, null, 2) + '\n')
  // listening: from now on its slow requests and socket errors go to its log
  watchServer(server)
  // the command that started this server waits for it; others can now find it
  try {
    fs.unlinkSync(path.join(project.wp, 'server.lock'))
  } catch {}
  const unrecord = () => {
    try {
      const record = JSON.parse(fs.readFileSync(project.serverFile, 'utf8'))
      if (record.pid !== process.pid) return
      delete record.pid
      fs.writeFileSync(project.serverFile, JSON.stringify(record, null, 2) + '\n')
    } catch {}
  }
  return {
    port,
    unrecord,
    async close() {
      wp.close()
      server.closeAllConnections()
      await new Promise(r => server.close(r))
      releasePort(port, owner)
      unrecord()
    },
  }
}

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

/** Is what listens on `port` at localhost the server of the project in `dir`? Asked a few times: one just started may not answer yet. */
async function servesProject(port: number, dir: string): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/api/wp/health`, { signal: AbortSignal.timeout(1000) })
      return res.ok && (await res.json())?.dir === dir
    } catch {}
    await new Promise(r => setTimeout(r, 300))
  }
  return false
}

// ---- the shared server ---------------------------------------------------------------------------
// One per machine (see entries.ts and hub.ts): on the machine config's port, else the default, else
// the next free one, recorded in the machine folder's server.json with its version, and its URL
// when the machine config or $WORKPAD_URL gives one (see serverUrl in entries.ts). A newer
// workpad takes over from an older one: it asks it to exit, then listens in its place. An older
// one, or one as new, leaves a running one be.

/** Run the shared server. Exits (0) when one as new or newer runs already. */
export async function startShared(dir = machineDir(), state = stateDir()): Promise<number> {
  const file = machineServerFile(state)
  const other = await sharedServer(file, { except: process.pid })
  if (other) {
    if (compareVersions(VERSION, other.version) <= 0) {
      console.log(`workpad: the shared server ${other.version} runs at ${other.origin}`)
      process.exit(0)
    }
    await takeOver(other, state)
  }
  const config = readMachineConfig(dir)
  if (!config) throw new Error(`no machine config: ${machineConfigFile(dir)}`)
  const url = serverUrl(config)
  fs.mkdirSync(state, { recursive: true })
  const hub = createHub({ dir, state, onShutdown: () => process.exit(0) })
  const server = http.createServer((req, res) => {
    void hub.handle(req, res)
  })
  server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
  const first = config.port ?? DEFAULT_PORT
  const candidates = [
    ...new Set(
      [
        other ? Number(new URL(other.origin).port) : null,
        ownedPorts(state)[0],
        recordedSharedPort(file),
        first,
        ...Array.from({ length: 50 }, (_, i) => first + 1 + i),
      ].filter((p): p is number => !!p),
    ),
  ]
  // a port is whose had it first, as a project's own server's (see ports.ts): the owner here is the state folder
  const port = await listenOwn(server, candidates, listenHost(config), state)
  if (port) {
    fs.writeFileSync(
      file,
      JSON.stringify({ port, pid: process.pid, version: VERSION, ...(url && { url }) }, null, 2) + '\n',
    )
    watchServer(server)
    watchStalls()
    try {
      fs.unlinkSync(path.join(state, 'server.lock'))
    } catch {}
    process.on('exit', () => {
      try {
        if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) fs.unlinkSync(file)
      } catch {}
    })
    // should another of the same version have started at the same moment, the one server.json
    // names stays; one newer than this takes over by asking
    const yieldToOther = async () => {
      if (await sharedServer(file, { except: process.pid })) {
        console.log('workpad: another shared server took over')
        process.exit(0)
      }
      holdPort(port, state)
    }
    setTimeout(yieldToOther, 1500).unref()
    setInterval(yieldToOther, 30000).unref()
    leaveWhenGone(state)
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => process.exit(0))
    const origin = url ?? `http://localhost:${port}`
    console.log(`workpad ${VERSION}: the shared server at ${origin}`)
    for (const p of hub.projects()) console.log(`  ${origin}${p.base}/  ${p.dir}`)
    return port
  }
  throw new Error(`no free port from ${first} to ${first + 50} that no project has`)
}

/** Ask an older shared server to make way, and wait until it has (else end its process). */
async function takeOver(other: SharedServer, state: string) {
  console.log(`workpad ${VERSION}: taking over from the shared server ${other.version} at ${other.origin}`)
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
