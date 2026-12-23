/**
 * Keeps an ssh tunnel to another machine's workpad server for the root's server's overview.
 *
 * An ssh remote's tunnel (see entries.ts): the root's server keeps `localhost:<port>` forwarded to
 * another machine's workpad server, so the browser opens that board's pages there and the overview
 * reads its index through it.
 *
 *   1. read where the remote's server is: its record, over ssh (`~/.local/state/workpad/server.json`
 *      for its root's server, `<folder>/.workpad/server.json` for one project's), as the remote's
 *      own command line finds it;
 *   2. `ssh -N -L 127.0.0.1:<port>:<its host>:<its port> <machine>`, kept running: started again
 *      when it ends (a wait that doubles, to a minute), and at once after the machine slept.
 *
 * Over the same ssh the root's server reads the remote projects' tokens (readTokens), which it relays
 * a channel's pages and an agent's replies with (remote-relay.ts).
 *
 * The forward listens on 127.0.0.1 only. ssh's processes are this one's children: each is ended on
 * close() and when this process exits, and its pid is kept in the state folder, so one left by a
 * server that was killed is ended at the next start (endLeftovers).
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { folderWord } from './remote.ts'
import { sshRemote, type SshRemote } from './entries.ts'
import { timer } from './timers.ts'

/** Where a tunnel stands: being made, open (the remote's server answers through it), or not (ssh's error). */
export type TunnelState = { state: 'connecting' } | { state: 'up' } | { state: 'down'; error: string }

export interface Tunnel {
  state(): TunnelState
  /** end it, and its ssh with it */
  close(): void
}

export interface TunnelOptions {
  /** the state folder, where its pid is kept (`tunnels/<name>.json`) */
  state: string
  /** told each time its state changes */
  onState?: (state: TunnelState) => void
  /** the environment ssh runs in (tests put a stand-in ssh on its PATH) */
  env?: NodeJS.ProcessEnv
}

/** The ssh processes running, ended when this process exits. */
const children = new Set<ChildProcess>()
let endsOnExit = false
function track(child: ChildProcess) {
  children.add(child)
  child.once('exit', () => children.delete(child))
  if (endsOnExit) return
  endsOnExit = true
  process.on('exit', () => {
    for (const c of children) c.kill('SIGTERM')
  })
}

/** The options every ssh of a tunnel takes: no prompt anyone could answer, and a machine that is off fails in seconds. */
const BATCH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10']

const pidsDir = (state: string) => path.join(state, 'tunnels')
const pidFile = (state: string, name: string) => path.join(pidsDir(state), `${name}.json`)

/**
 * End the tunnels a server left running when it was killed, by the pids kept in the state folder:
 * only a process that is still that ssh (its command line has the forward), not one that has its pid
 * since.
 */
export function endLeftovers(state: string) {
  let names: string[]
  try {
    names = fs.readdirSync(pidsDir(state))
  } catch {
    return
  }
  for (const name of names) {
    const file = path.join(pidsDir(state), name)
    try {
      const { pid, forward } = JSON.parse(fs.readFileSync(file, 'utf8'))
      const command = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' })
      if (forward && command.includes(`-L ${forward}`)) process.kill(pid, 'SIGTERM')
    } catch {
      /* gone already, or no ps: nothing to end */
    }
    fs.rmSync(file, { force: true })
  }
}

/**
 * Where the remote's server is, as the machine there reaches it: its record's URL's host (a server
 * in a container, `https://workpad.local`) at that URL's port when it names one, else at the port it
 * listens on; 127.0.0.1 without a URL.
 */
export function forwardTo(record: { port?: unknown; url?: unknown }): { host: string; port: number } | null {
  const port = Number(record.port)
  if (typeof record.url === 'string' && URL.canParse(record.url)) {
    const url = new URL(record.url)
    const at = Number(url.port) || port
    return at ? { host: url.hostname, port: at } : null
  }
  return port ? { host: '127.0.0.1', port } : null
}

/** ssh's last words: the last line of what it said on standard error. */
const lastLine = (text: string) =>
  text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .at(-1) ?? ''

/** A word quoted for sh, whatever it holds. */
const shWord = (word: string) => `'${word.replace(/'/g, `'\\''`)}'`

/**
 * The tokens of the remote's projects (`<folder>/.workpad/token`), read over one ssh: by folder,
 * null for a folder without one (a workpad older than its tokens). The script goes on ssh's standard
 * input to `sh -s`, so the remote user's own shell (fish, zsh) only runs `sh`. Never logged: what
 * goes wrong says which machine, not what was read.
 */
export function readTokens(host: string, dirs: string[], env: NodeJS.ProcessEnv = process.env): Promise<Map<string, string | null>> {
  return new Promise((resolve, reject) => {
    if (!dirs.length) return resolve(new Map())
    const child = spawn('ssh', [...BATCH, host, 'sh -s'], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    track(child)
    let out = ''
    let err = ''
    child.stdout!.setEncoding('utf8').on('data', d => (out += d))
    child.stderr!.setEncoding('utf8').on('data', d => (err = (err + d).slice(-4000)))
    child.on('error', e => reject(new Error(`ssh: ${e.message}`)))
    child.on('close', code => {
      if (code !== 0) return reject(new Error(lastLine(err) || `ssh ${host} failed (${code})`))
      const tokens = new Map<string, string | null>()
      for (const line of out.split('\n')) {
        const tab = line.indexOf('\t')
        if (tab < 0) continue
        tokens.set(line.slice(0, tab), line.slice(tab + 1).trim() || null)
      }
      resolve(tokens)
    })
    child.stdin!.on('error', () => {})
    child.stdin!.end(
      `for d in ${dirs.map(shWord).join(' ')}; do t=$(cat "$d/.workpad/token" 2>/dev/null); printf '%s\\t%s\\n' "$d" "$t"; done\n`,
    )
  })
}

/** Open an ssh remote's tunnel, named by its remote, and keep it open until close(). */
export function openTunnel(name: string, entry: SshRemote, { state, onState, env = process.env }: TunnelOptions): Tunnel {
  const remote = sshRemote(entry)
  const recordFile = remote.path === null ? '~/.local/state/workpad/server.json' : `${folderWord(remote.path)}/.workpad/server.json`
  let current: TunnelState = { state: 'connecting' }
  let closed = false
  let child: ChildProcess | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let wait = timer('tunnelRetry', env)
  // when the current start's tunnel came up: one that stays up tunnelSteady sets the wait back,
  // one that drops before doubles it like a failed start (one that connects and drops in seconds
  // would otherwise start again every second)
  let upAt: number | null = null
  // each start, so what an earlier one does when it ends is no longer this one's
  let run = 0

  const set = (next: TunnelState) => {
    if (closed || JSON.stringify(next) === JSON.stringify(current)) return
    current = next
    onState?.(next)
  }

  /** Start again after the wait, the wait doubled for the next time. */
  const later = () => {
    if (closed) return
    clearTimeout(retry)
    retry = setTimeout(start, wait)
    retry.unref()
    wait = Math.min(wait * 2, 60_000)
  }

  const ssh = (args: string[]) => {
    const c = spawn('ssh', args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    track(c)
    let err = ''
    c.stderr!.setEncoding('utf8').on('data', d => (err = (err + d).slice(-4000)))
    return { child: c, stderr: () => err }
  }

  /** The remote's record, read over ssh; an error that says what is wrong. */
  const readRecord = (mine: number) =>
    new Promise<{ host: string; port: number }>((resolve, reject) => {
      const read = ssh([...BATCH, remote.host, `cat ${recordFile}`])
      child = read.child
      let out = ''
      read.child.stdout!.setEncoding('utf8').on('data', d => (out += d))
      read.child.on('error', err => reject(new Error(`ssh: ${err.message}`)))
      read.child.on('close', code => {
        if (mine !== run) return reject(new Error('stopped'))
        // 255 is ssh's own failure; anything else is the remote's cat
        if (code === 255) return reject(new Error(lastLine(read.stderr()) || `ssh ${remote.host} failed`))
        if (code !== 0) return reject(new Error(`no workpad server runs on ${remote.host}: there is no ${recordFile}`))
        try {
          const to = forwardTo(JSON.parse(out))
          if (to) return resolve(to)
        } catch {}
        reject(new Error(`${recordFile} on ${remote.host} names no server`))
      })
    })

  /** Ask the remote's server through the tunnel until it answers: then it is up. */
  const untilUp = async (mine: number) => {
    while (mine === run && !closed) {
      try {
        const res = await fetch(`http://127.0.0.1:${entry.localPort}/api/wp/health`, { signal: AbortSignal.timeout(2000) })
        if (res.ok && mine === run) {
          upAt = performance.now()
          return set({ state: 'up' })
        }
      } catch {}
      await new Promise(r => setTimeout(r, 250))
    }
  }

  async function start() {
    if (closed) return
    const mine = ++run
    upAt = null
    stop()
    if (current.state !== 'down') set({ state: 'connecting' })
    let to: { host: string; port: number }
    try {
      to = await readRecord(mine)
    } catch (err) {
      if (mine !== run) return
      set({ state: 'down', error: (err as Error).message })
      return later()
    }
    if (mine !== run || closed) return
    const forward = `127.0.0.1:${entry.localPort}:${to.host}:${to.port}`
    const tunnel = ssh([
      '-N',
      ...BATCH,
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'ServerAliveInterval=15',
      '-o',
      'ServerAliveCountMax=3',
      '-L',
      forward,
      remote.host,
    ])
    child = tunnel.child
    try {
      fs.mkdirSync(pidsDir(state), { recursive: true })
      fs.writeFileSync(pidFile(state, name), JSON.stringify({ pid: tunnel.child.pid, forward }) + '\n')
    } catch {}
    // ssh that can't be started at all (none on the PATH) says so here, before it closes
    let failed: string | null = null
    tunnel.child.on('error', err => (failed = `ssh: ${err.message}`))
    tunnel.child.on('close', code => {
      if (mine !== run) return
      fs.rmSync(pidFile(state, name), { force: true })
      child = null
      if (upAt !== null && performance.now() - upAt >= timer('tunnelSteady', env)) wait = timer('tunnelRetry', env)
      set({
        state: 'down',
        error: failed ?? (lastLine(tunnel.stderr()) || `ssh to ${remote.host} ended (${code ?? 'killed'})`),
      })
      later()
    })
    void untilUp(mine)
  }

  /** End the ssh of the current start, if one runs. */
  function stop() {
    child?.kill('SIGTERM')
    child = null
  }

  // the machine slept (a laptop's lid): the wall clock went on, the monotonic one did not. A tunnel
  // that was open before is most likely dead and ServerAlive would take 45 s to say so: start again now
  let wall = Date.now()
  let mono = performance.now()
  const wake = setInterval(() => {
    const slept = Date.now() - wall - (performance.now() - mono)
    wall = Date.now()
    mono = performance.now()
    if (slept > 10_000) {
      wait = timer('tunnelRetry', env)
      void start()
    }
  }, 5000)
  wake.unref()

  void start()
  return {
    state: () => current,
    close() {
      if (closed) return
      closed = true
      run++
      clearTimeout(retry)
      clearInterval(wake)
      stop()
      fs.rmSync(pidFile(state, name), { force: true })
    },
  }
}
