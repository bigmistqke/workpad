// A throwaway workpad project for a browser test: a temporary folder with a config and pages,
// its server started from source on a free port, and the command line to run in it.
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { hostBatch, hostRun, hostServers, hostServes } from '../host-run.ts'
import { serverPid, stopChildren, stopProcess } from '../servers.ts'
import { fileURLToPath } from 'node:url'
import { Writable } from 'node:stream'
import { isDeepStrictEqual } from 'node:util'
import assert from 'node:assert/strict'
import { run } from '../../src/cli.ts'
import { after, beforeEach } from 'node:test'
import type { Answer as HostAnswer, Request as HostRequest } from './server-host.ts'
import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from 'playwright'

// this file's projects are served from its command host
hostServes()

const CLI = fileURLToPath(new URL('../../bin/workpad.ts', import.meta.url))

// Node's compile cache for every process a test starts (its server, its commands, the command host),
// when the test script hasn't set it already: each would otherwise type-strip and compile the
// engine's TypeScript again, about half of a server's start. Node checks each entry against the
// source's contents, so what runs is always the code as it is now.
process.env.NODE_COMPILE_CACHE ??= fileURLToPath(new URL('../../node_modules/.cache/node-compile', import.meta.url))

/**
 * The product's own waits (src/timers.ts) short for every process a test starts, so that what a
 * test checks comes in a fraction of the time: a channel's round, the poll of `agent ping --wait`.
 * A test that waits out one of them (a round in which nothing may come) sizes its window by these;
 * one that checks a wait itself, or needs another short, gives its commands WORKPAD_TIMERS of its own.
 */
export const TIMERS = { channelRound: 500, pingPoll: 100 }
process.env.WORKPAD_TIMERS = Object.entries(TIMERS)
  .map(([name, ms]) => `${name}=${ms}`)
  .join(',')

/**
 * A GET or HEAD this process sends on a kept-alive connection its server already closed is sent
 * again, once, on a new one. The test waits for its commands synchronously (the command host,
 * spawnSync), its event loop blocked meanwhile: blocked past the server's keep-alive (5 s, and a
 * second's grace), it never saw the server close the idle connection, nor did fetch's own idle
 * timer let it go first, and the next fetch went out on it and was reset (ECONNRESET), or found it
 * closed (UND_ERR_SOCKET). A browser sends such a request again; so does this. Any other failure,
 * and a second one, is thrown as it was.
 */
const fetchOnce = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  try {
    return await fetchOnce(input, init)
  } catch (error) {
    const code = ((error as Error).cause as NodeJS.ErrnoException | undefined)?.code
    const closed = code === 'ECONNRESET' || code === 'UND_ERR_SOCKET'
    if (!closed || (method !== 'GET' && method !== 'HEAD') || init?.signal?.aborted) throw error
    return fetchOnce(input, init)
  }
}

/**
 * Where the helpers' time goes: with WORKPAD_TEST_TIMING=<file>, each command, server start and
 * browser context appends a line {file, what, ms} there (summed per file and kind).
 */
const TIMING = process.env.WORKPAD_TEST_TIMING
const testFile = path.basename(process.argv[1] ?? '')
function timed<T>(what: string, f: () => T): T {
  if (!TIMING) return f()
  const start = performance.now()
  const note = () =>
    fs.appendFileSync(
      TIMING,
      `${JSON.stringify({ file: testFile, what, ms: Math.round(performance.now() - start) })}\n`,
    )
  const out = f()
  if (out instanceof Promise) return out.finally(note) as T
  note()
  return out
}

/** What a command printed, and how it exited. */
export interface Ran {
  stdout: string
  stderr: string
  status: number
}

/**
 * Run a command of the command line in this process (run(), src/cli.ts), in `cwd` with `env`: no
 * process to start, nor the modules to load again. For a command that finishes, without stdin: a
 * wait, or what is about the process (its exit, a signal), runs as a process (Project.run).
 */
export async function call(
  args: string[],
  { cwd, env = process.env }: { cwd: string; env?: NodeJS.ProcessEnv },
): Promise<Ran> {
  const sink = () => {
    let text = ''
    const stream = new Writable({
      write(chunk, _encoding, done) {
        text += chunk
        done()
      },
    })
    return { stream, text: () => text }
  }
  const [stdout, stderr] = [sink(), sink()]
  const status = await run(args, { cwd, env, stdout: stdout.stream, stderr: stderr.stream })
  return { stdout: stdout.text(), stderr: stderr.text(), status }
}

/**
 * The commands a test runs by name (Project.cli, cliWith, run) that finish on their own run in the
 * file's command host (command-host.ts, run by ../host-run.ts): one process that loaded the command line once, where each
 * command is a call of run(). A process of its own for each took about half a second of CPU, and a
 * test runs twenty or thirty to build its page. What is about the process stays one: a wait
 * (listen but one that hands over to the channel and ends, --wait, --follow), the server (serve),
 * the terminal, the channels Claude Code and OpenCode run (`claude channel`, opencode), which read
 * the process's standard input as it comes. A command given standard input reads it in the host
 * as it would its own (readStdin(), src/stdin.ts): Claude Code's hooks (`claude hook`) run there.
 */
const AS_PROCESS = new Set(['serve', 'terminal', 'opencode'])
const WAITS = new Set(['--wait', '--follow'])

function asProcess(args: string[]): boolean {
  const i = args[0] === '-C' ? 2 : args[0]?.startsWith('-C') ? 1 : 0
  const [cmd = '', sub] = args.slice(i)
  if (AS_PROCESS.has(cmd) || args.some(a => WAITS.has(a))) return true
  if (cmd === 'claude') return sub === 'channel'
  // a listen runs on, but one that hands over to the channel (--channel), which ends
  if (cmd === 'listen') return !args.includes('--channel')
  return false
}

/** Run a command in the command host, or as a process where that is what it is about (see AS_PROCESS). */
function command(args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string): Ran {
  if (!asProcess(args)) return timed(`host ${args[0]}`, () => hostRun(args, cwd, env, input))
  return timed(`process ${args[0]}`, () => {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8', input: input ?? '' })
    return { stdout: r.stdout, stderr: r.stderr, status: r.status ?? -1 }
  })
}

/**
 * Run `batch`, commands that finish on their own (no process of their own: see AS_PROCESS), in the command
 * host one after the other, as one request: a test's setup of many (forty chat messages) waits
 * for one answer, not forty. Each runs as by itself, through run(). Their standard outputs; it
 * throws as commandOutput() at the first that fails, the rest not run.
 */
function commandsOutput(batch: string[][], cwd: string, env: NodeJS.ProcessEnv): string[] {
  const odd = batch.find(args => asProcess(args))
  if (odd) throw new Error(`workpad ${odd.join(' ')} runs as a process: give it to cli(), not cliAll()`)
  const results = timed(`host batch of ${batch.length}`, () => hostBatch(batch, cwd, env))
  const failed = results.find(r => r.status !== 0)
  if (failed) {
    const args = batch[results.indexOf(failed)]!
    process.stderr.write(failed.stderr)
    throw Object.assign(new Error(`Command failed: workpad ${args.join(' ')}\n${failed.stderr}`), failed)
  }
  return results.map(r => r.stdout)
}

/** As execFileSync: its standard output, or it throws with what it printed if it failed. */
function commandOutput(args: string[], cwd: string, env: NodeJS.ProcessEnv): string {
  const r = command(args, cwd, env)
  if (r.status === 0) return r.stdout
  process.stderr.write(r.stderr)
  throw Object.assign(new Error(`Command failed: workpad ${args.join(' ')}\n${r.stderr}`), r)
}

/**
 * The test file's servers (server-host.ts): in its command host (../host-run.ts), which serves every
 * test's project that doesn't ask for a server of its own, each on its own port with its own
 * server.json, as `workpad serve` would. Started by the first test that needs it, ended with the
 * file's process.
 */
interface ServerHost {
  pid: number
  ask(req: DistributiveOmit<HostRequest, 'id'>): Promise<HostAnswer>
}
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
let serverHost: Promise<ServerHost> | undefined
const hosted = (): Promise<ServerHost> => (serverHost ??= timed('server host start', startServerHost))

async function startServerHost(): Promise<ServerHost> {
  const { child, log } = hostServers()
  const pending = new Map<number, { resolve(a: HostAnswer): void; reject(e: Error): void }>()
  let next = 1
  // it keeps the file's process alive only while it is asked something
  const hold = (on: boolean) => {
    const channel = child.channel as unknown as { ref?(): void; unref?(): void } | undefined
    if (on) channel?.ref?.()
    else channel?.unref?.()
  }
  const logged = () => {
    try {
      return log ? fs.readFileSync(log, 'utf8') : ''
    } catch {
      return ''
    }
  }
  child.on('message', (a: HostAnswer) => {
    const p = pending.get(a.id)
    pending.delete(a.id)
    if (!pending.size) hold(false)
    if (a.error) p?.reject(new Error(`the server host: ${a.error}`))
    else p?.resolve(a)
  })
  child.on('exit', (code, signal) => {
    serverHost = undefined
    for (const p of pending.values())
      p.reject(new Error(`the server host ended (${code ?? signal}); its log:\n${logged()}`))
    pending.clear()
  })
  return {
    pid: child.pid!,
    ask(req) {
      const id = next++
      hold(true)
      return new Promise<HostAnswer>((resolve, reject) => {
        pending.set(id, { resolve, reject })
        child.send({ ...req, id })
      })
    },
  }
}

/**
 * What until() and becomes() wake on: a change that may have made their check true, instead of the
 * next of their 100 ms rounds (each of those took 50 ms on average past the change). A page of the
 * test's browser changed (its DOM, a scroll, a resize: CHANGES below), a project's log was written
 * (watched), or a command a test started printed something. The rounds stay, as the fallback for
 * what none of these see (a server's state read over HTTP, a WebKit page).
 */
const wakers = new Set<() => void>()
function changed(): void {
  for (const wake of [...wakers]) wake()
}

/** Listen for the next change from now on; `within(ms)` waits for it, or `ms` at most. */
function nextChange(): { within(ms: number): Promise<void>; stop(): void } {
  let seen = false
  let wake: (() => void) | undefined
  const listener = () => {
    seen = true
    wake?.()
  }
  wakers.add(listener)
  const stop = () => {
    wakers.delete(listener)
  }
  return {
    stop,
    within: ms =>
      new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer)
          stop()
          resolve()
        }
        const timer = setTimeout(done, ms)
        wake = done
        if (seen) done()
      }),
  }
}

/** A wait's round with no change to wake it: a plain 100 ms (ROUND). */
const roundOnly = (): ReturnType<typeof nextChange> => ({
  stop() {},
  within: ms => new Promise(r => setTimeout(r, ms)),
})

/** The round of a wait that saw no change: what nothing above reports is read again this often. */
const ROUND = 100
/** The least time between two reads of a wait, so a page that changes every frame doesn't spin it. */
const GAP = 10

/** Wait for a change or the next round, then at least GAP since the read began at `start`. */
async function nextRound(change: ReturnType<typeof nextChange>, start: number, end: number): Promise<void> {
  await change.within(Math.max(0, Math.min(ROUND, end - Date.now())))
  const gap = start + GAP - performance.now()
  if (gap > 0) await new Promise(r => setTimeout(r, gap))
}

/**
 * Watch a project's log for writes: the file itself (on macOS a kqueue watch, which reports at
 * once; a folder's is FSEvents', later by tens of milliseconds) once it is there, its folder until
 * then. A rewrite (rewriteEvents) replaces the file: its watch is made again.
 */
function watchLog(wp: string): () => void {
  const file = path.join(wp, 'events.ndjson')
  let folder: fs.FSWatcher | undefined
  let log: fs.FSWatcher | undefined
  let closed = false
  const arm = () => {
    if (closed || log) return
    try {
      log = fs.watch(file, kind => {
        changed()
        if (kind === 'rename') {
          log?.close()
          log = undefined
          arm()
        }
      })
      log.on('error', () => {
        log?.close()
        log = undefined
      })
      // a test that leaves its project open still ends
      log.unref()
    } catch {
      /* not there yet: the folder's watch arms it */
    }
  }
  try {
    folder = fs.watch(wp, () => {
      changed()
      arm()
    })
    folder.on('error', () => folder?.close())
    folder.unref()
  } catch {
    /* no .workpad folder: the rounds still read */
  }
  arm()
  return () => {
    closed = true
    folder?.close()
    log?.close()
  }
}

/**
 * What a page of the test's browser runs (chromiumForTest): it tells the test (the binding
 * `__wpChanged`) when its document changed, it scrolled or it was resized, at most one call in
 * flight. Nothing on the page is changed by it.
 */
const CHANGES = () => {
  const w = window as unknown as { __wpChanged?: () => Promise<void> }
  let pending = false
  const notify = () => {
    if (pending || typeof w.__wpChanged !== 'function') return
    pending = true
    w.__wpChanged().then(
      () => (pending = false),
      () => (pending = false),
    )
  }
  new MutationObserver(notify).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  })
  for (const type of ['scroll', 'resize', 'load', 'toggle', 'transitionend', 'animationend'])
    addEventListener(type, notify, { capture: true, passive: true })
}

/** A port nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

export interface Project {
  dir: string
  /** the environment its commands run with (its port, its state folder) */
  env: NodeJS.ProcessEnv
  /** the URL the server serves a page at */
  url(page: string): string
  /** run a command of the command line in the project; its standard output */
  cli(...args: string[]): string
  /** the same, with more in its environment (as a program in a terminal tab has) */
  cliWith(extra: Record<string, string>, ...args: string[]): string
  /**
   * run several commands, one after the other, as cli() each, in one go (a test's setup: its chat
   * messages, a task list's steps); `extra`: more in their environment. Their standard outputs.
   */
  cliAll(commands: string[][], extra?: Record<string, string>): string[]
  /** run a command that finishes in this process, not a new one (call()): what it printed, and how it exited */
  call(...args: string[]): Promise<Ran>
  /** run a command with something on its standard input and more in its environment: what it printed, and how it exited */
  run(args: string[], options?: { input?: string; env?: Record<string, string> }): Ran
  /** start a long-running command (a wait), and collect what it prints */
  spawn(...args: string[]): ChildProcess & { output(): string }
  /** the same, with more in its environment */
  spawnWith(extra: Record<string, string>, ...args: string[]): ChildProcess & { output(): string }
  /** the project's events, as the log has them */
  events(): Record<string, any>[]
  /** the event a command's output names by its id last (`appended <id>`), as the log has it */
  logged(output: string): Record<string, any>
  /** the same for each of several outputs (cliAll's), reading the log once */
  loggedAll(outputs: string[]): Record<string, any>[]
  /** an agent acted on the reader's answers of `type`: once one is in the log, mark them all handled */
  handle(type: string): Promise<void>
  /** write a page */
  page(name: string, source: string): string
  /** stop its server and anything it started, and remove the folder */
  close(): Promise<void>
}

/** The event `output` names by its id last (`appended <id>`), in `all`. */
function loggedIn(all: Record<string, any>[], output: string): Record<string, any> {
  const id = output.trim().split(/\s+/).at(-1)
  const event = all.find(e => e.id === id)
  if (!event) throw new Error(`no event ${id} in the log (the output was ${JSON.stringify(output)})`)
  return event
}

/**
 * A project with `config` as its config (none: the defaults) and `pages` by name, its server
 * running. `files` are other files in its folder, by path.
 *
 * Its server runs in the file's server host, beside the other tests' (each test still has a
 * project, a port, a log and a server of its own there). `ownServer`: in a process of its own,
 * started by `workpad show` as a user's is, for a test about that process: one that stops,
 * kills or restarts it, or starts another beside it, which in the host would take every test's
 * server with it.
 */
export function project(options: Parameters<typeof makeProject>[0] = {}): Promise<Project> {
  return timed('project()', async () => {
    // registered before anything can throw, so that a project that failed to start, or a test that
    // fails before the line that registers its close(), is stopped all the same (see leftOpen)
    const left: Left = { close: async () => {}, kill() {} }
    leftOpen.add(left)
    try {
      return await makeProject(options, left)
    } catch (error) {
      await left.close()
      throw error
    }
  })
}

async function makeProject(
  {
    config,
    pages = {},
    files = {},
    ownServer = false,
  }: {
    config?: string
    pages?: Record<string, string>
    files?: Record<string, string>
    ownServer?: boolean
  } = {},
  left: Left,
): Promise<Project> {
  // started now, to load while the project is made
  const host = ownServer ? null : hosted()
  // short: the terminal's socket lives in it
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-'))
  const port = await freePort()
  // its own state folder: the claims of ports (src/ports.ts) of this machine's projects don't
  // count, so the server takes the port it is given if nothing listens there by then
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-state-'))
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_PORT: String(port), WORKPAD_STATE: state }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  const children: ChildProcess[] = []
  let unwatch = () => {}
  let closing: Promise<void> | undefined
  left.close = close
  left.kill = killNow
  const cli = (...args: string[]) => commandOutput(args, dir, env)
  // in this process: every test makes a project, and a process for each command takes long
  const inProcess = async (...args: string[]) => {
    const r = await timed(`in-process ${args[0]}`, () => call(args, { cwd: dir, env }))
    if (r.status !== 0) throw new Error(`workpad ${args.join(' ')} exited with ${r.status}: ${r.stderr}`)
    return r
  }
  await inProcess('init')
  unwatch = watchLog(path.join(dir, '.workpad'))
  if (config) fs.writeFileSync(path.join(dir, '.workpad', 'config.ts'), config)
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text, { mode: 0o755 })
  }
  const page = (name: string, source: string) => {
    const file = path.join(dir, '.workpad', 'pages', `${name}.md`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, source)
    return file
  }
  for (const [name, source] of Object.entries(pages)) page(name, source)
  const spawnWith = (extra: Record<string, string>, ...args: string[]) => {
    timed(`spawn ${args[0]}`, () => 0)
    const child = spawn(process.execPath, [CLI, ...args], { cwd: dir, env: { ...env, ...extra } })
    let out = ''
    child.stdout!.on('data', d => {
      out += d
      changed()
    })
    child.on('exit', changed)
    children.push(child)
    return Object.assign(child, { output: () => out })
  }
  const events = (): Record<string, any>[] => {
    const file = path.join(dir, '.workpad', 'events.ndjson')
    return fs.existsSync(file)
      ? fs
          .readFileSync(file, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map(l => JSON.parse(l))
      : []
  }
  if (host) await timed('hosted serve', async () => (await host).ask({ op: 'serve', dir, port }))
  // with the server in the host, show finds it running, as a user's finds the one already started
  await inProcess('show', Object.keys(pages)[0] ?? '/')
  // The port it listens on, as it recorded it: the one given is only what it tries first. Free when
  // asked for, it can be taken by then (a test run beside this one drew the same), and the server
  // then takes the next free one. Read each time: a test that restarts it gets the one it has now.
  const listening = () => {
    try {
      return Number(JSON.parse(fs.readFileSync(path.join(dir, '.workpad', 'server.json'), 'utf8')).port) || port
    } catch {
      return port
    }
  }
  env.WORKPAD_PORT = String(listening())
  return {
    dir,
    env,
    url: name => `http://localhost:${listening()}/${name}`,
    cli,
    call: (...args) => call(args, { cwd: dir, env }),
    cliWith: (extra, ...args) => commandOutput(args, dir, { ...env, ...extra }),
    cliAll: (commands, extra = {}) => commandsOutput(commands, dir, { ...env, ...extra }),
    run: (args, { input, env: extra = {} } = {}) => command(args, dir, { ...env, ...extra }, input),
    spawn: (...args: string[]) => spawnWith({}, ...args),
    spawnWith,
    events,
    logged: output => loggedIn(events(), output),
    loggedAll(outputs) {
      const all = events()
      return outputs.map(o => loggedIn(all, o))
    },
    page,
    async handle(type) {
      const ids = await until(`an answer of ${type}`, () => {
        const found = events()
          .filter(e => e.type === type && e.from !== 'cli')
          .map(e => e.id as string)
        return found.length ? found : null
      })
      cli('handled', ...ids)
    },
    close: () => timed('close', close),
  }
  /** Stop what is left, at once and without waiting: the test process is ending (see leftOpen). */
  function killNow() {
    unwatch()
    for (const c of children) if (c.pid && c.exitCode === null && c.signalCode === null) signal(c.pid, 'SIGKILL')
    const pid = serverPid(dir)
    // a server in the host ends with the host
    if (pid && pid !== process.pid) signal(pid, 'SIGKILL', true)
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(state, { recursive: true, force: true })
  }
  // idempotent: the test's own close() and the sweep of what it left may both run
  function close(): Promise<void> {
    return (closing ??= stop().finally(() => leftOpen.delete(left)))
  }
  async function stop() {
    unwatch()
    // each waited for: a server among them (a `workpad serve` of the test's) still writing to the
    // folder could make it again after it is removed
    await stopChildren(children)
    // the terminal's host, if a test started one
    if (fs.existsSync(path.join(dir, '.workpad', 'terminal')))
      try {
        cli('terminal', 'stop')
      } catch {
        /* gone already */
      }
    const pid = serverPid(dir)
    // the host's: only this project's server stops, the host goes on serving the others
    const h = host && (await host.catch(() => null))
    if (h && pid === h.pid)
      await h.ask({ op: 'close', dir }).catch(() => {
        /* the host ended: its servers with it */
      })
    else if (pid) {
      // its group too: a server `workpad show` started leads one of its own
      signal(pid, 'SIGTERM', true)
      await stopProcess(pid)
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    fs.rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

/** A project a test made and hasn't closed: how to stop it (see leftOpen). */
interface Left {
  close(): Promise<void>
  /** at once, without waiting: the process is ending */
  kill(): void
}

/**
 * The projects a test made and hasn't closed yet. A test that fails (or times out) before the line
 * that registers its close(), or whose project() itself failed, would leave its server running: for
 * a project of its own (`ownServer`) a process that lives until the test process ends, which in a
 * lane of many files (scripts/browser-pool.ts, --test-isolation=none) is minutes later. So each
 * test starts by closing what the ones before it left, and the process's end kills what is left
 * (also on SIGTERM and SIGINT, which run no exit handler by themselves). The test's own teardown
 * (t.after) runs after its afterEach hooks, so nothing is closed at the end of the test itself.
 */
const leftOpen = new Set<Left>()

function signal(pid: number, sig: NodeJS.Signals, group = false) {
  // a detached server leads a group of its own: its terminal host and the like go with it
  for (const target of group ? [-pid, pid] : [pid])
    try {
      process.kill(target, sig)
    } catch {
      /* gone already, or not a group leader */
    }
}

if (process.env.NODE_TEST_CONTEXT || process.execArgv.includes('--test')) {
  beforeEach(async () => {
    await Promise.all([...leftOpen].map(p => p.close()))
  })
  after(async () => {
    await Promise.all([...leftOpen].map(p => p.close()))
  })
  const sweep = () => {
    for (const p of leftOpen) p.kill()
    leftOpen.clear()
  }
  process.on('exit', sweep)
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const)
    process.on(sig, () => {
      sweep()
      process.exit(128 + { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }[sig])
    })
}

/**
 * Skip the WebKit tests (node:test's `skip`, with why): `WORKPAD_SKIP_WEBKIT` set.
 *
 * Added because of sandboxing: once agents ran the suite inside a sandbox wrapper (Agent Safehouse,
 * on macOS's sandbox-exec), every WebKit test timed out. WebKit runs its pages in processes it
 * sandboxes itself, handing each extensions to system services, and macOS allows neither inside
 * another sandbox: its log says "Could not create a '…' sandbox extension", the page closes at
 * once, and the test waits out its timeout. No rule in the outer sandbox fixes that. Chromium has a
 * switch for it (`--no-sandbox`, which Playwright passes), WebKit has none. So an agent in a sandbox
 * sets this and the WebKit tests show as skipped; run them outside one.
 */
export const SKIP_WEBKIT: string | false = process.env.WORKPAD_SKIP_WEBKIT
  ? 'WORKPAD_SKIP_WEBKIT is set: WebKit cannot run inside a sandbox'
  : false

/**
 * The Chromium a test file's tests share: launched by the first that asks, closed after the last.
 * A launch takes a second or more under load, a context a few milliseconds; each test's own
 * context (browser()) keeps its cookies, storage and tabs from the next test's.
 *
 * Run by the browser test pool (scripts/browser-pool.ts), the files share one Chromium: the pool's,
 * at WORKPAD_CHROMIUM (a Playwright browser server's endpoint), connected to instead of launched. A
 * launch and close cost most of a second of CPU, as much as a small file's tests. Closing the
 * connection closes the contexts this file made, and the Chromium goes on for the other files.
 */
const POOL_CHROMIUM = process.env.WORKPAD_CHROMIUM
let shared: Promise<Browser> | undefined
const sharedChromium = (): Promise<Browser> =>
  (shared ??= timed('chromium launch', () =>
    // the pool's gone (crashed): one of the file's own, so the files after it still run
    POOL_CHROMIUM ? chromium.connect(POOL_CHROMIUM).catch(() => chromium.launch()) : chromium.launch(),
  ).then(b => {
    // crashed, closed or cut off: the next test launches (or connects to) another
    b.on('disconnected', () => (shared = undefined))
    return b
  }))
// under node --test only (a file's process of its own, or the runner's with --test-isolation=none):
// anywhere else (a script that draws pages, say) the process's exit closes it
if (process.env.NODE_TEST_CONTEXT || process.execArgv.includes('--test'))
  after(async () => {
    if (shared) await (await shared).close()
  })

/**
 * A test's handle on the file's shared Chromium, used as a Browser of its own: the contexts and
 * pages it opens (newContext, newPage) are the test's, and its close() closes them all, not the
 * Chromium the next test goes on with.
 */
export async function chromiumForTest(): Promise<Browser> {
  const b = await sharedChromium()
  const own: BrowserContext[] = []
  const opened = async (options?: BrowserContextOptions) => {
    const c = await b.newContext(options)
    own.push(c)
    // its pages say when they changed, for until() and becomes() to read again (CHANGES)
    await c.exposeBinding('__wpChanged', () => changed())
    await c.addInitScript(CHANGES)
    return c
  }
  return new Proxy(b, {
    get(target, prop) {
      if (prop === 'close') return () => Promise.all(own.map(c => c.close().catch(() => {}))).then(() => {})
      if (prop === 'newContext') return opened
      // as Browser.newPage: a page in a context of its own
      if (prop === 'newPage') return async (options?: BrowserContextOptions) => (await opened(options)).newPage()
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * A browser page that records console errors, in a context of its own in the file's shared
 * Chromium; `browser` is the test's handle on it (chromiumForTest): its close() ends the test's
 * contexts, and the Chromium stays for the next test.
 */
export async function browser(
  options?: BrowserContextOptions,
): Promise<{ browser: Browser; page: Page; errors: string[]; newPage(): Promise<Page> }> {
  const handle = await chromiumForTest()
  // one context for all pages: they share cookies (the project's token), like windows of one browser
  const context = await timed('browser context', () => handle.newContext(options))
  const errors: string[] = []
  const newPage = async () => {
    const page = await context.newPage()
    page.on('console', m => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', e => errors.push(String(e)))
    return page
  }
  return { browser: handle, page: await newPage(), errors, newPage }
}

/**
 * How long a process a test starts (a channel, a wait) may take to answer first: under a full
 * pool's start, eight files starting their servers and Chromiums at once, a node process loading the
 * command line took over 5 s. Only for the start: what it does once up keeps until()'s limits, so
 * a slow push still fails as soon as before.
 */
export const START = 20000

/**
 * Wait until `check` returns something truthy, and return it; throw after `timeout` ms. Read again
 * on each change that may have made it so (a page's, the log's, a command's output: changed()), and
 * every 100 ms besides.
 */
export function until<T>(what: string, check: () => T | Promise<T>, timeout = 5000): Promise<NonNullable<T>> {
  return waitUntil(what, check, timeout, true)
}

/** until(); `onChange` false: read every round only, never sooner (onTheClock's pace). */
async function waitUntil<T>(
  what: string,
  check: () => T | Promise<T>,
  timeout: number,
  onChange: boolean,
): Promise<NonNullable<T>> {
  const end = Date.now() + timeout
  for (;;) {
    // listening from before the read: a change during it reads again at once
    const change = onChange ? nextChange() : roundOnly()
    const start = performance.now()
    let value: T
    try {
      value = await check()
    } catch (error) {
      change.stop()
      throw error
    }
    if (value) {
      change.stop()
      return value
    }
    if (Date.now() > end) {
      change.stop()
      throw new Error(`timed out waiting for: ${what}`)
    }
    await nextRound(change, start, end)
  }
}

/**
 * Assert that what the page shows becomes `expected`: read it again (on each change, as until())
 * until it equals it (deeply), and fail after `timeout` ms with the last value read. The way a test checks the page
 * after anything happened, as the page may still be changing: a render a round trip later, a frame
 * loading again, an element swapped. `read` is a locator (its text) or a function reading the page;
 * a read that throws (its element or frame gone for a moment) counts as not yet. `expected` may be
 * a function too, read each time, for a value the page shows elsewhere (two edges that meet).
 */
export async function becomes<T>(
  read: Locator | (() => T | Promise<T>),
  expected: T | (() => T | Promise<T>),
  message?: string,
  timeout = 5000,
): Promise<void> {
  const get = typeof read === 'function' ? read : () => read.textContent() as Promise<T>
  const want = typeof expected === 'function' ? (expected as () => T | Promise<T>) : () => expected
  const end = Date.now() + timeout
  let last: { value?: T; want?: T; error?: unknown } = {}
  for (;;) {
    const change = nextChange()
    const start = performance.now()
    try {
      last = { value: await get(), want: await want() }
      if (isDeepStrictEqual(last.value, last.want)) {
        change.stop()
        return
      }
    } catch (error) {
      last = { error }
    }
    if (Date.now() > end) {
      change.stop()
      break
    }
    await nextRound(change, start, end)
  }
  if ('error' in last) throw last.error
  if (message) assert.deepStrictEqual(last.value, last.want, message)
  else assert.deepStrictEqual(last.value, last.want)
}

/**
 * How long a test watches for something that must not happen (the page scrolling, a toast showing,
 * a push coming) before it says it didn't: a few frames and a round trip to the server. Such a wait
 * can't wait for its condition, as there is nothing to see; whatever a test can see happen it waits
 * for with until() or Playwright's waits instead.
 */
export const STILL = 300

/**
 * Watch for `ms` for something that must not happen (see STILL). Longer than STILL only where what
 * must not happen has its own timing (a channel's round, a toast's delay): the caller says which.
 */
export const still = (ms = STILL): Promise<void> => new Promise(r => setTimeout(r, ms))

/**
 * Wait until `check` gives something truthy, moving the page's clock (`page.clock.install()`, before
 * it loads) on by `step` ms at each look that gives nothing: what waits on a timer of the page (a
 * send's retries, a label's few seconds) comes at once, rather than waited out, and at its real length.
 */
export function onTheClock<T>(
  page: Page,
  what: string,
  check: () => T | Promise<T>,
  { step = 1000, timeout = 20000 }: { step?: number; timeout?: number } = {},
): Promise<NonNullable<T>> {
  // at the rounds' pace, not on each change: the clock moved on makes the page change, and the
  // server's answers to what that set off come in real time
  return waitUntil(
    what,
    async () => {
      const got = await check()
      if (!got) await page.clock.fastForward(step)
      return got
    },
    timeout,
    false,
  )
}

/**
 * Wait until `read` gives the same value (as JSON) four times in a row, 50 ms apart: what moves
 * (a scroll, a layout settling) has stopped. Returns that value; throws after `timeout` ms.
 */
export async function steady<T>(what: string, read: () => T | Promise<T>, timeout = 5000): Promise<T> {
  const end = Date.now() + timeout
  let last = JSON.stringify(await read())
  for (let same = 1; same < 4;) {
    if (Date.now() > end) throw new Error(`timed out waiting to settle: ${what}`)
    await new Promise(r => setTimeout(r, 50))
    const now = JSON.stringify(await read())
    same = now === last ? same + 1 : 1
    last = now
  }
  return JSON.parse(last ?? 'null') as T
}

/** Wait for `page` to draw two more frames: what a resize or a style change sets off has run. */
export const frames = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))

/**
 * Set `el`'s scrollTop and wait for its scroll event and the frame after it: the page has handled
 * the scroll (and kept where it is) by then. Where it is already (or as far as it goes), no event
 * comes: it returns at once. `'end'`: to its end.
 */
export const scrollList = (el: Locator, top: number | 'end'): Promise<void> =>
  el.evaluate(
    (s, top) =>
      new Promise<void>(resolve => {
        const before = s.scrollTop
        s.addEventListener('scroll', () => requestAnimationFrame(() => resolve()), { once: true })
        s.scrollTop = top === 'end' ? s.scrollHeight : top
        if (s.scrollTop === before) resolve()
      }),
    top,
  )

/**
 * Whether a window (an open form's, a chat's) is folded to its bar: its fold, the details its bar is
 * the summary of (src/client/page/window.ts), closed. A chat's window is that details itself.
 */
export const folded = (win: Locator): Promise<boolean> =>
  win.evaluate(
    w =>
      !(
        w.matches('details')
          ? (w as HTMLDetailsElement)
          : w.querySelector<HTMLDetailsElement>(':scope > details.wp-fold')!
      ).open,
  )
