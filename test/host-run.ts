// Runs workpad commands in a command host (browser/command-host.ts): one process that loaded the
// command line once, where each command is a call of run() (src/cli.ts). A process of its own for
// each command took about half a second of CPU; a test file that runs dozens used most of its time
// there. The test waits for each answer synchronously, as it did for a process: commands go as
// JSON lines on one named pipe, answers come back on another. The host ends with the test process.
//
// A browser test file's servers run in the same process (hostServers(), browser/server-host.ts):
// a process of their own cost another Node start and another load of the engine for every file.
// They answer while the test waits on a command, as the host's commands run on its event loop.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// a server a command starts (a chat message is checked on one) ends with this process
import './servers.ts'

export type Ran = { stdout: string; stderr: string; status: number }

const HOST = fileURLToPath(new URL('./browser/command-host.ts', import.meta.url))

interface Host {
  requests: number
  answers: number
  child: ChildProcess
  /** its folder: the named pipes, its state folder (serving) and its log */
  dir: string
  /** what it printed, when it serves (its servers' slow requests, a plugin's errors) */
  log?: string
}
let host: Host | undefined
/** whether the host, when it starts, is set up to serve too (hostServers()) */
let serving = false

function startHost(serving: boolean): Host {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-host-'))
  const [requests, answers] = [path.join(dir, 'requests'), path.join(dir, 'answers')]
  execFileSync('mkfifo', [requests, answers])
  let env = process.env
  let log: string | undefined
  let out: number | 'inherit' | 'ignore' = 'inherit'
  if (serving) {
    // its own state folder (port claims), as each test's project has; no agent session of the runner's
    env = { ...process.env, WORKPAD_STATE: path.join(dir, 'state') }
    delete env.CLAUDE_CODE_SESSION_ID
    delete env.OPENCODE_SESSION_ID
    // what its servers print goes to a log, as a server's own goes to its server.log
    log = path.join(dir, 'host.log')
    out = fs.openSync(log, 'a')
  }
  const child = spawn(process.execPath, [HOST, requests, answers], {
    cwd: serving ? dir : undefined,
    env,
    stdio: ['ignore', serving ? out : 'ignore', out, 'ipc'],
  })
  if (typeof out === 'number') fs.closeSync(out)
  child.unref()
  // the IPC channel (the servers' requests) keeps this process alive only while it waits on an answer
  ;(child.channel as unknown as { unref?(): void } | undefined)?.unref?.()
  process.on('exit', () => {
    child.kill()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  // in the order the host opens them: each open waits for the other end
  return { requests: fs.openSync(requests, 'w'), answers: fs.openSync(answers, 'r'), child, dir, log }
}

/**
 * From now on the host process starts set up to serve a browser test file's projects as well (see
 * the top): its own state folder, a log of what its servers print. Called by the browser tests'
 * helpers as they load, so that whichever comes first, a command or a server, starts it so.
 */
export function hostServes(): void {
  serving = true
}

/**
 * The host process, started if it isn't running yet, and its log of what its servers print. The
 * servers are asked over its IPC channel (server-host.ts's Request).
 */
export function hostServers(): { child: ChildProcess; log?: string } {
  host ??= startHost(serving)
  return { child: host.child, log: host.log }
}

/** What the host printed, for an error saying it ended. */
const hostLog = () => {
  try {
    return host?.log ? `; its log:\n${fs.readFileSync(host.log, 'utf8')}` : ''
  } catch {
    return ''
  }
}

/** Run a command in this test file's command host, and wait for it, as for a process. */
export function hostRun(args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string): Ran {
  return hostAsk(`workpad ${args.join(' ')}`, { args, cwd, env, stdin: input }) as Ran
}

/**
 * Run several commands in the command host one after the other, as one request: each through run()
 * as it would alone, until one fails. What each ran printed and how it exited, up to that one.
 */
export function hostBatch(batch: string[][], cwd: string, env: NodeJS.ProcessEnv): Ran[] {
  const what = `a batch of ${batch.length}, from workpad ${batch[0]?.join(' ')}`
  return (hostAsk(what, { batch, cwd, env }) as { results: Ran[] }).results
}

/** Send the command host a request (`what`, for the error if it ends), and wait for its answer. */
function hostAsk(what: string, request: object): unknown {
  host ??= startHost(serving)
  fs.writeSync(host.requests, `${JSON.stringify(request)}\n`)
  const chunks: Buffer[] = []
  const buf = Buffer.alloc(64 * 1024)
  for (;;) {
    const n = fs.readSync(host.answers, buf, 0, buf.length, null)
    if (n === 0) throw new Error(`the command host ended during ${what}${hostLog()}`)
    chunks.push(Buffer.from(buf.subarray(0, n)))
    if (buf[n - 1] === 0x0a) break
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
