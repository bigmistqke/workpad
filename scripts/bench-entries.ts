/**
 * Measures what the root's server costs at rest with many projects; not part of the test suites.
 *
 * What the root's server costs at rest with many projects: not part of the test suites.
 *
 *   node scripts/bench-entries.ts [--seconds 60] [--native] [--repos 12] [--jobs 72]
 *
 * Makes a throwaway machine shaped like a server that follows ~180 checkouts (worktrees of a dozen
 * repositories, and job folders), ~130 of them projects with a `.workpad/` of pages, page folders,
 * an archive, assets, a plugin's folder and a log. Starts the root's server in this process as
 * `workpad serve` outside a project does (start, from the build), opens the overview once (which loads every project,
 * as an open board does), then counts over the idle seconds: the file system calls made (folder
 * listings, stats; those made looking for projects apart), the file watches open, and the CPU time
 * the process used.
 *
 * The watches are counted as Linux makes them, where the root's server runs in a container: there
 * a recursive fs.watch is Node's own walk (internal/fs/recursive_watch), a watch on every folder
 * and every file below, and the server watches the projects' files folder by folder
 * (WORKPAD_WATCH=folders). So a recursive watch here goes through that walk too; `--native` keeps
 * this platform's own. The walk is internal to Node: the script runs itself with --expose-internals.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({
  options: {
    seconds: { type: 'string', default: '60' },
    native: { type: 'boolean', default: false },
    repos: { type: 'string', default: '12' },
    jobs: { type: 'string', default: '72' },
  },
})
const native = args.native!

if (!native && !process.execArgv.includes('--expose-internals')) {
  const run = spawnSync(process.execPath, ['--expose-internals', ...process.execArgv, ...process.argv.slice(1)], {
    stdio: 'inherit',
  })
  process.exit(run.status ?? 1)
}

const seconds = Number(args.seconds)
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-bench-')))
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }))

// ---- the machine: repositories with worktrees, and job folders ----------------------------------
const REPOS = Number(args.repos)
const WORKTREES = 8 // per repository: 96
const JOBS = Number(args.jobs)
const PAGE = '# A page\n\nSome text.\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n'

/** A project's `.workpad/`: ~30 files and folders, as a project in use has. */
function workpad(dir: string) {
  const wp = path.join(dir, '.workpad')
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(wp, rel)), { recursive: true })
    fs.writeFileSync(path.join(wp, rel), text)
  }
  for (let i = 0; i < 5; i++) put(`pads/page-${i}.md`, PAGE)
  for (const f of ['plans', 'notes']) for (let i = 0; i < 2; i++) put(`pads/${f}/page-${i}.md`, PAGE)
  for (let i = 0; i < 8; i++) put(`archive/old-${i}-2026-12-01.md`, PAGE)
  put('assets/style.css', 'body {}\n')
  put('terminal/session.log', 'x\n')
  put('events.ndjson', '')
  put('token', 'x\n')
}

/** A checkout: a few files and folders of its own; a project when `wp`. */
function checkout(dir: string, wp: boolean) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'README.md'), '# x\n')
  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export {}\n')
  if (wp) workpad(dir)
}

let folders = 0
let projects = 0
const make = (dir: string, wp: boolean) => {
  checkout(dir, wp)
  folders++
  if (wp) projects++
}
for (let r = 0; r < REPOS; r++) {
  const repo = path.join(root, 'rg', `repo-${r}`)
  make(repo, true)
  // 2 of every 3 worktrees a project
  for (let w = 0; w < WORKTREES; w++) make(path.join(repo, 'worktrees', `wt-${w}`), (r * WORKTREES + w) % 3 !== 2)
}
for (let j = 0; j < JOBS; j++) make(path.join(root, 'jobs', `2026-12-${String(j).padStart(2, '0')}-job`), j % 3 !== 2)

const free = await new Promise<number>(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const port = (s.address() as net.AddressInfo).port
    s.close(() => resolve(port))
  })
})
const machine = path.join(root, 'machine')
fs.mkdirSync(machine)
fs.writeFileSync(
  path.join(machine, 'config.json'),
  JSON.stringify({
    port: free,
    entries: {
      rg: { include: [`${root}/rg/*`, `${root}/rg/*/worktrees/*`, `${root}/jobs/*`], files: false },
    },
  }),
)
process.env.WORKPAD_HOME = machine
process.env.WORKPAD_STATE = path.join(machine, 'state')
if (!native) process.env.WORKPAD_WATCH = 'folders'

// ---- counting ------------------------------------------------------------------------------------
const calls = new Map<string, number>()
// the calls made looking for projects: inside a glob of the entries, or a project's .workpad/ looked for
const rescanCalls = new Map<string, number>()
let globbing = 0
const count = (name: string, first: unknown) => {
  calls.set(name, (calls.get(name) ?? 0) + 1)
  if (globbing || (typeof first === 'string' && first.endsWith('/.workpad') && name.startsWith('stat')))
    rescanCalls.set(name, (rescanCalls.get(name) ?? 0) + 1)
}
const wrap = (target: any, names: string[], prefix = '') => {
  for (const name of names) {
    const original = target[name]
    target[name] = function (this: unknown, ...a: unknown[]) {
      count(prefix + name, a[0])
      return original.apply(this, a)
    }
  }
}
wrap(fs, [
  'readdirSync',
  'readdir',
  'statSync',
  'stat',
  'lstatSync',
  'lstat',
  'opendirSync',
  'readFileSync',
  'existsSync',
])
wrap(fs.promises, ['readdir', 'stat', 'lstat', 'readFile'], 'promises.')
const globSync = fs.globSync
;(fs as any).globSync = function (...a: Parameters<typeof fs.globSync>) {
  count('globSync', a[0])
  globbing++
  try {
    return globSync.apply(fs, a)
  } finally {
    globbing--
  }
}

// the watches open: each fs.watch made, until it is closed
let watches = 0
let watchesMade = 0
const watch = fs.watch
const linuxWatcher = native
  ? null
  : (createRequire(import.meta.url)('internal/fs/recursive_watch').FSWatcher as new (o: object) => fs.FSWatcher)
const kStart = native ? null : createRequire(import.meta.url)('internal/fs/watchers').kFSWatchStart
;(fs as any).watch = function (file: fs.PathLike, options?: any, listener?: any) {
  if (typeof options === 'function') [listener, options] = [options, {}]
  options = typeof options === 'string' ? { encoding: options } : { ...options }
  if (linuxWatcher && options.recursive) {
    // as Linux does it: the walk, whose own watches come through here
    const w = new linuxWatcher(options)
    ;(w as any)[kStart](file)
    if (listener) w.on('change', listener)
    return w
  }
  const w = (watch as Function).call(fs, file, options, listener) as fs.FSWatcher
  watches++
  watchesMade++
  const close = w.close
  let open = true
  w.close = function () {
    if (open) {
      open = false
      watches--
    }
    return close.call(this)
  }
  return w
}

// ---- the server --------------------------------------------------------------------------------
// the build, as an installed package runs it (`npm run build` first): from source, each project
// would also watch the engine's own files (ENGINE_WATCHED in server.ts). Loaded once fs is wrapped,
// so what it calls is counted
const built = (file: string) => {
  const url = new URL(`../dist/src/${file}`, import.meta.url)
  if (!fs.existsSync(url)) throw new Error(`no ${url.pathname}: run npm run build first`)
  return import(url.href)
}
const { start: startServer } = await built('serve.js')
const { machineDir, stateDir } = await built('entries.js')
console.log(
  `${folders} folders the includes match, ${projects} of them projects; ${native ? `${process.platform}'s own watches` : 'watches as on Linux'}`,
)
const port = await startServer({ dir: machineDir(), state: stateDir() })
const origin = `http://127.0.0.1:${port}`
// the overview loads every project's config, and so its watches
for (const p of ['/', '/api/wp/index']) {
  const res = await fetch(origin + p)
  await res.arrayBuffer()
  if (!res.ok) throw new Error(`${p}: ${res.status}`)
}
await new Promise(r => setTimeout(r, 3000))

const reset = () => {
  calls.clear()
  rescanCalls.clear()
}
reset()
const cpu = process.cpuUsage()
const start = performance.now()
await new Promise(r => setTimeout(r, seconds * 1000))
const used = process.cpuUsage(cpu)
const elapsed = (performance.now() - start) / 1000

const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
const listings = (m: Map<string, number>) =>
  [...m].filter(([k]) => /readdir|opendir/.test(k)).reduce((a, [, n]) => a + n, 0)
const stats = (m: Map<string, number>) => [...m].filter(([k]) => /stat/.test(k)).reduce((a, [, n]) => a + n, 0)
console.log(`\nover ${elapsed.toFixed(0)} s idle:`)
console.log(
  `  watches open            ${watches} (${(watches / projects).toFixed(1)} a project; ${watchesMade} made in all)`,
)
console.log(
  `  CPU time                ${((used.user + used.system) / 1000).toFixed(0)} ms (user ${(used.user / 1000).toFixed(0)}, system ${(used.system / 1000).toFixed(0)})`,
)
console.log(`  fs calls                ${sum(calls)}: ${listings(calls)} folder listings, ${stats(calls)} stats`)
console.log(
  `  of them looking for projects  ${sum(rescanCalls)}: ${listings(rescanCalls)} folder listings, ${stats(rescanCalls)} stats; ${calls.get('globSync') ?? 0} globs`,
)
console.log('  by call                ', Object.fromEntries([...calls].toSorted((a, b) => b[1] - a[1])))
process.exit(0)
