// A throwaway workpad project for a browser test: a temporary folder with a config and pages,
// its server started from source on a free port, and the command line to run in it.
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Writable } from 'node:stream'
import { isDeepStrictEqual } from 'node:util'
import assert from 'node:assert/strict'
import { run } from '../../src/cli.ts'
import { BUILTIN_COMMANDS } from '../../src/loader.ts'
import { after } from 'node:test'
import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from 'playwright'

const CLI = fileURLToPath(new URL('../../bin/workpad.ts', import.meta.url))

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
 * file's command host (command-host.ts): one process that loaded the command line once, where each
 * command is a call of run(). A process of its own for each took about half a second of CPU, and a
 * test runs twenty or thirty to build its page. What is about the process stays one: a wait
 * (listen, --wait, --follow, --channel), the server (serve), the terminal, and the hooks and
 * channels Claude Code and OpenCode run (claude, opencode), which read the process's standard input.
 */
const HOST = fileURLToPath(new URL('./command-host.ts', import.meta.url))
const AS_PROCESS = new Set(['serve', 'listen', 'terminal', 'claude', 'opencode'])
const WAITS = new Set(['--wait', '--follow', '--channel'])

function asProcess(args: string[], input: string | undefined): boolean {
  const i = args[0] === '-C' ? 2 : args[0]?.startsWith('-C') ? 1 : 0
  const cmd = args[i] ?? ''
  // a plugin's command reads standard input as the process's: given some, it gets a process
  if (input !== undefined && !BUILTIN_COMMANDS.has(cmd)) return true
  return AS_PROCESS.has(cmd) || args.some(a => WAITS.has(a))
}

let host: { requests: number; answers: number } | undefined
function startHost() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-host-'))
  const [requests, answers] = [path.join(dir, 'requests'), path.join(dir, 'answers')]
  execFileSync('mkfifo', [requests, answers])
  const child = spawn(process.execPath, [HOST, requests, answers], { stdio: ['ignore', 'ignore', 'inherit'] })
  child.unref()
  process.on('exit', () => {
    child.kill()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  // in the order the host opens them: each open waits for the other end
  return { requests: fs.openSync(requests, 'w'), answers: fs.openSync(answers, 'r') }
}

/** Run a command in the file's command host, and wait for it, as for a process. */
function hostRun(args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string): Ran {
  host ??= startHost()
  fs.writeSync(host.requests, `${JSON.stringify({ args, cwd, env, stdin: input })}\n`)
  const chunks: Buffer[] = []
  const buf = Buffer.alloc(64 * 1024)
  for (;;) {
    const n = fs.readSync(host.answers, buf, 0, buf.length, null)
    if (n === 0) throw new Error(`the command host ended during workpad ${args.join(' ')}`)
    chunks.push(Buffer.from(buf.subarray(0, n)))
    if (buf[n - 1] === 0x0a) break
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Ran
}

/** Run a command in the command host, or as a process where that is what it is about (see HOST). */
function command(args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string): Ran {
  if (!asProcess(args, input)) return timed(`host ${args[0]}`, () => hostRun(args, cwd, env, input))
  return timed(`process ${args[0]}`, () => {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8', input: input ?? '' })
    return { stdout: r.stdout, stderr: r.stderr, status: r.status ?? -1 }
  })
}

/** As execFileSync: its standard output, or it throws with what it printed if it failed. */
function commandOutput(args: string[], cwd: string, env: NodeJS.ProcessEnv): string {
  const r = command(args, cwd, env)
  if (r.status === 0) return r.stdout
  process.stderr.write(r.stderr)
  throw Object.assign(new Error(`Command failed: workpad ${args.join(' ')}\n${r.stderr}`), r)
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
  /** an agent acted on the reader's answers of `type`: once one is in the log, mark them all handled */
  handle(type: string): Promise<void>
  /** write a page */
  page(name: string, source: string): string
  /** stop its server and anything it started, and remove the folder */
  close(): Promise<void>
}

/**
 * A project with `config` as its config (none: the defaults) and `pages` by name, its server
 * running. `files` are other files in its folder, by path.
 */
export function project(options: Parameters<typeof makeProject>[0] = {}): Promise<Project> {
  return timed('project()', () => makeProject(options))
}

async function makeProject({
  config,
  pages = {},
  files = {},
}: { config?: string; pages?: Record<string, string>; files?: Record<string, string> } = {}): Promise<Project> {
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
  const cli = (...args: string[]) => commandOutput(args, dir, env)
  // in this process: every test makes a project, and a process for each command takes long
  const inProcess = async (...args: string[]) => {
    const r = await timed(`in-process ${args[0]}`, () => call(args, { cwd: dir, env }))
    if (r.status !== 0) throw new Error(`workpad ${args.join(' ')} exited with ${r.status}: ${r.stderr}`)
    return r
  }
  await inProcess('init')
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
    })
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
    run: (args, { input, env: extra = {} } = {}) => command(args, dir, { ...env, ...extra }, input),
    spawn: (...args: string[]) => spawnWith({}, ...args),
    spawnWith,
    events,
    logged(output) {
      const id = output.trim().split(/\s+/).at(-1)
      const event = events().find(e => e.id === id)
      if (!event) throw new Error(`no event ${id} in the log (the output was ${JSON.stringify(output)})`)
      return event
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
  async function close() {
    for (const c of children) c.kill()
    // the terminal's host, if a test started one
    if (fs.existsSync(path.join(dir, '.workpad', 'terminal')))
      try {
        cli('terminal', 'stop')
      } catch {
        /* gone already */
      }
    try {
      const { pid } = JSON.parse(fs.readFileSync(path.join(dir, '.workpad', 'server.json'), 'utf8'))
      process.kill(pid)
    } catch {
      /* gone already */
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    fs.rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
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
 */
let shared: Promise<Browser> | undefined
const sharedChromium = (): Promise<Browser> =>
  (shared ??= timed('chromium launch', () => chromium.launch()).then(b => {
    // crashed or closed: the next test launches another
    b.on('disconnected', () => (shared = undefined))
    return b
  }))
// under node --test only: anywhere else (a script that draws pages, say) the process's exit closes it
if (process.env.NODE_TEST_CONTEXT)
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

/** Wait until `check` returns something truthy (polled), and return it; throw after `timeout` ms. */
export async function until<T>(what: string, check: () => T | Promise<T>, timeout = 5000): Promise<NonNullable<T>> {
  const end = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 100))
  }
}

/**
 * Assert that what the page shows becomes `expected`: read it again (polled) until it equals it
 * (deeply), and fail after `timeout` ms with the last value read. The way a test checks the page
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
    try {
      last = { value: await get(), want: await want() }
      if (isDeepStrictEqual(last.value, last.want)) return
    } catch (error) {
      last = { error }
    }
    if (Date.now() > end) break
    await new Promise(r => setTimeout(r, 100))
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
