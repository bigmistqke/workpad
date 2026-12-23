/**
 * Runs browser test files in parallel from a pool.
 *
 * Runs browser test files from a pool of their own, the slowest first, so a long file never starts
 * last and sets the run's length by itself. The files are dealt to WORKPAD_TEST_CONCURRENCY lanes
 * up front, each lane's share about as long as the others' by the times earlier runs took (the
 * slowest first, each to the lane with the least so far), and each lane runs its files one after
 * the other in one `node --test --test-isolation=none`: a process per file cost a Node start and a
 * load of Playwright and the engine, its command host's too, about a second of CPU, as much as a
 * small file's tests. The files of a lane share its process's state: test/browser/project.ts's
 * Chromium connection and its command host, which serves each test's project on a port of its
 * own. WORKPAD_TEST_ISOLATION=process runs each file in a process of its own instead, the next
 * file going to the first lane free.
 *
 * Each file's report (scripts/pool-reporter.ts: the spec reporter's output, its time and counts)
 * is printed whole as it ends, so no two files' output interleave; what a lane's tests print
 * themselves (stdout, stderr) comes after its files, under the lane. node --test itself can't
 * do this: it sorts the files it is given by name before it starts them. Each file's time is
 * merged into scratch/test-times.json as it ends, so every full run deals the next. A file the
 * times don't know yet counts as the slowest: it may be slow. Runs that pass node --test options
 * (a --test-name-pattern, say) run part of a file, so they don't record.
 *
 * WORKPAD_TEST_RETRIES=<n> (default 2, the release sets 3; 0 turns it off): a file that failed runs
 * again on its own, one after the other, up to n times; one that passes then is flaky, not failed:
 * the run stays green, and ends with a loud warning naming it and its first failure. A lane whose
 * process exited non-zero while each of its files passed is flaky too, not run again. Each file that
 * failed in the run is written to scratch/flaky.ndjson with its `kind`: `flaky` (passed on a retry,
 * `tries` how many it took), `failed` (never passed) or `lane`, and its first failure's message.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserServer } from 'playwright'
import { ensureBundles } from './bundles.ts'
import type { FileReport } from './pool-reporter.ts'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const TIMES = path.join(root, 'scratch', 'test-times.json')
const FLAKY = path.join(root, 'scratch', 'flaky.ndjson')
const REPORTER = path.join(root, 'scripts', 'pool-reporter.ts')

/**
 * How many files at a time: WORKPAD_TEST_CONCURRENCY, else one per CPU up to 8, less the CPUs other
 * work keeps busy as the run starts, and at least 2. `busy` is in CPUs (cpuBusy). Not the load
 * average: on macOS it counts every thread waiting, not only those running, and read 9 to 26 with
 * the CPUs 90 % idle, which made the pool run 2 files at a time on an idle machine. Each file is a
 * node --test, its host process and a Chromium: a file uses about two thirds of a CPU (it mostly
 * waits on the page). Read once, at the start: the run's own work would otherwise lower it.
 */
export function concurrency(busy = 0): number {
  const set = Number(process.env.WORKPAD_TEST_CONCURRENCY)
  if (Number.isInteger(set) && set > 0) return set
  const cpus = Math.min(8, os.availableParallelism())
  return Math.max(Math.min(2, cpus), cpus - Math.round(busy))
}

/** How many CPUs are busy, from what the CPUs did over `ms`: 0 when idle, the CPU count when all are. */
export async function cpuBusy(ms = 500): Promise<number> {
  const sum = () =>
    os.cpus().reduce(
      (t, c) => {
        const all = c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq
        return { all: t.all + all, idle: t.idle + c.times.idle }
      },
      { all: 0, idle: 0 },
    )
  const a = sum()
  await new Promise(resolve => setTimeout(resolve, ms))
  const b = sum()
  const all = b.all - a.all
  return all > 0 ? (1 - (b.idle - a.idle) / all) * os.cpus().length : 0
}

/** The recorded times, in ms, by file relative to the repository (test/browser/x.test.ts). */
export function readTimes(): Record<string, number> {
  try {
    return JSON.parse(fs.readFileSync(TIMES, 'utf8'))
  } catch {
    return {}
  }
}

function recordTimes(measured: Record<string, number>) {
  const times = { ...readTimes(), ...measured }
  // a file that is gone (renamed, split) drops out
  const sorted = Object.fromEntries(
    Object.entries(times)
      .filter(([f]) => fs.existsSync(path.join(root, f)))
      .sort(([a], [b]) => a.localeCompare(b)),
  )
  fs.mkdirSync(path.dirname(TIMES), { recursive: true })
  const tmp = `${TIMES}.${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify(sorted, null, 2)}\n`)
  fs.renameSync(tmp, TIMES)
}

/** The files in the order they start: those without a time first, then the slowest first. */
export function slowestFirst(files: string[], times = readTimes()): string[] {
  const time = (f: string) => times[f] ?? Infinity
  return [...files].sort((a, b) => time(b) - time(a) || a.localeCompare(b))
}

/**
 * The files dealt to `lanes` lanes, each lane's about as long as the others' by `times`: the
 * slowest first, each to the lane with the least so far (a file without a time counts as the
 * slowest known, or as 1 ms when none is known), each lane's in the order dealt.
 */
export function deal(files: string[], lanes: number, times = readTimes()): string[][] {
  const known = files.map(f => times[f]).filter((t): t is number => t !== undefined)
  // none known (no scratch/test-times.json yet): each counts the same, so they spread over the lanes
  const unknown = Math.max(1, ...known)
  const out = Array.from({ length: Math.max(1, lanes) }, () => ({ files: [] as string[], ms: 0 }))
  for (const file of slowestFirst(files, times)) {
    const lane = out.reduce((a, b) => (b.ms < a.ms ? b : a))
    lane.files.push(file)
    lane.ms += times[file] ?? unknown
  }
  return out.map(l => l.files).filter(l => l.length)
}

interface Result {
  file: string
  ok: boolean
  ms?: number
  counts?: FileReport['counts']
  /** what its tests printed (the spec reporter's output) */
  output?: string
  /** a lane's process that exited non-zero, each of its files passed */
  lane?: boolean
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** The first failing test in a file's spec output, its name and message: the lines after "failing tests". */
export function firstFailure(output: string | undefined): string | undefined {
  if (!output) return undefined
  const at = output.indexOf('failing tests:')
  if (at < 0) return undefined
  const lines = output.slice(at).split('\n').slice(1)
  const start = lines.findIndex(l => l.trim().startsWith('✖'))
  if (start < 0) return undefined
  const out: string[] = []
  for (const line of lines.slice(start)) {
    if (out.length && (line.trim().startsWith('✖') || line.trim().startsWith('test at') || /^\s+at /.test(line))) break
    out.push(line)
    if (out.length >= 12) break
  }
  // no colour codes in the log
  return out.join('\n').replace(/\x1b\[[0-9;]*m/g, '').trimEnd() || undefined
}

/**
 * Runs the files (paths relative to the repository) slowest first, `concurrency()` at a time, with
 * `args` (node --test options) given to each. Resolves to the exit code: 0 if every file passed.
 */
export async function runBrowserTests(files: string[], args: string[] = []): Promise<number> {
  // the bundles the servers send to the browser, rebuilt when stale, before any server runs
  if (!ensureBundles()) return 1
  const order = slowestFirst(files.map(f => path.relative(root, path.resolve(root, f))))
  const record = args.length === 0
  const busy = await cpuBusy()
  const lanes = Math.min(concurrency(busy), order.length)
  const env = { ...process.env }
  env.NODE_COMPILE_CACHE ??= path.join(root, 'node_modules', '.cache', 'node-compile')
  // `@bigmistqke/workpad*` imports resolve to the sources, not to dist/ (package.json `source` exports);
  // the servers and commands the tests spawn inherit it
  env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --conditions=source`.trim()
  // the output goes through a pipe: keep its colours when it ends on a terminal
  if (process.stdout.isTTY && !('NO_COLOR' in env)) env.FORCE_COLOR ??= '1'
  // A Chromium per lane: a lane's files run in one process, which launches one and keeps it for all of
  // them (test/browser/project.ts). One Chromium for the whole pool (WORKPAD_CHROMIUM=shared) carries
  // every lane's pages through one browser process: on 24 files at 8 lanes it took 124 s against 44 s
  // per lane, and 40 % more CPU.
  let chromiumServer: BrowserServer | undefined
  if (env.WORKPAD_CHROMIUM !== 'shared') delete env.WORKPAD_CHROMIUM
  else {
    chromiumServer = await chromium.launchServer()
    env.WORKPAD_CHROMIUM = chromiumServer.wsEndpoint()
  }
  const running = new Set<ReturnType<typeof spawn>>()
  const stop = (signal: NodeJS.Signals) => {
    for (const child of running) child.kill(signal)
    // Playwright ends the Chromium it launched as this process exits
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)

  const started = Date.now()
  console.log(
    `browser tests: ${order.length} file(s), ${lanes} at a time (${busy.toFixed(1)} of ${os.cpus().length} CPUs busy), the slowest first`,
  )

  const reportsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workpad-test-reports-'))
  let spawned = 0
  /** Run `group` in one node --test, one file after the other; each file's result as it ends. */
  const runGroup = (group: string[], lane: number, timed = record): Promise<Result[]> => {
    const reports = path.join(reportsDir, `${lane}-${group.length}-${++spawned}.ndjson`)
    fs.writeFileSync(reports, '')
    const child = spawn(
      process.execPath,
      [
        '--test',
        '--test-force-exit',
        ...(group.length > 1 ? ['--test-isolation=none'] : []),
        `--test-reporter=${REPORTER}`,
        // the reports in a file of their own, apart from what the tests print (not a pipe: node
        // --test syncs its reporters' files at the end, which a pipe refuses)
        `--test-reporter-destination=${reports}`,
        ...args,
        ...group,
      ],
      { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    running.add(child)
    const output: Buffer[] = []
    child.stdout!.on('data', (b: Buffer) => output.push(b))
    child.stderr!.on('data', (b: Buffer) => output.push(b))
    const results: Result[] = []
    // read as it grows: each file is printed as it ends
    let read = 0
    let pending = ''
    const readReports = () => {
      const text = fs.readFileSync(reports)
      pending += text.subarray(read).toString('utf8')
      read = text.length
      for (let i = pending.indexOf('\n'); i >= 0; i = pending.indexOf('\n')) {
        const r = JSON.parse(pending.slice(0, i)) as FileReport
        pending = pending.slice(i + 1)
        const file = path.relative(root, r.file)
        const ok = r.counts.fail === 0 && r.counts.cancelled === 0
        process.stdout.write(`\n── ${file}: ${ok ? 'passed' : 'failed'} in ${seconds(r.ms)}\n${r.output}`)
        if (timed) recordTimes({ [file]: Math.round(r.ms) })
        results.push({ file, ok, ms: r.ms, counts: r.counts, output: r.output })
      }
    }
    const reading = setInterval(readReports, 250)
    return new Promise(resolve => {
      const done = (code: number | null, error?: Error) => {
        running.delete(child)
        clearInterval(reading)
        readReports()
        const how = error ? `did not start: ${error.message}` : `its process ended (exit ${code}) first`
        // a file that never reported: the process failed to load it, or ended in it
        for (const file of group.filter(f => !results.some(r => r.file === f))) {
          process.stdout.write(`\n── ${file}: failed, ${how}\n`)
          results.push({ file, ok: false })
        }
        const printed = Buffer.concat(output)
        const failedRun = (code !== 0 || error) && results.every(r => r.ok)
        if (printed.length || failedRun) {
          process.stdout.write(`\n── lane ${lane + 1} (${group.length} file(s))${failedRun ? `: exit ${code}` : ''}, what its tests printed:\n`)
          process.stdout.write(printed)
        }
        if (failedRun) results.push({ file: `lane ${lane + 1}`, ok: false, lane: true })
        resolve(results)
      }
      child.on('error', err => done(null, err))
      child.on('close', code => done(code))
    })
  }

  const results: Result[] = []
  if (process.env.WORKPAD_TEST_ISOLATION === 'process') {
    let next = 0
    const lane = async (n: number) => {
      while (next < order.length) results.push(...(await runGroup([order[next++]!], n)))
    }
    await Promise.all(Array.from({ length: lanes }, (_, n) => lane(n)))
  } else {
    const groups = deal(order, lanes)
    await Promise.all(groups.map(async (group, n) => results.push(...(await runGroup(group, n)))))
  }
  // a file that failed, again on its own, up to `retries` times: one that passes then is flaky.
  // Its results in the run are those of its last try; a lane that failed as a whole is not retried
  const retries = Math.max(0, Number(process.env.WORKPAD_TEST_RETRIES ?? 2) || 0)
  // kind: `flaky` passed on a retry, `failed` never passed, `lane` a lane's process that exited
  // non-zero though each of its files passed; `failure` the first failure's message
  const flaky: { file: string; kind: 'flaky' | 'failed' | 'lane'; tries: number | null; failure?: string }[] = []
  if (retries)
    for (const lane of results.filter(r => r.lane)) {
      results.splice(results.indexOf(lane), 1)
      flaky.push({ file: lane.file, kind: 'lane', tries: 0 })
    }
  if (retries)
    for (const first of results.filter(r => !r.ok && fs.existsSync(path.join(root, r.file)))) {
      let last = first
      let tries: number | null = null
      for (let n = 1; n <= retries && tries == null; n++) {
        process.stdout.write(`\n── ${first.file}: failed, try ${n} of ${retries} on its own\n`)
        const [again] = await runGroup([first.file], lanes + n - 1, false)
        if (again) last = again
        if (again?.ok) tries = n
      }
      results.splice(results.indexOf(first), 1, last)
      flaky.push({ file: first.file, kind: tries == null ? 'failed' : 'flaky', tries, failure: firstFailure(first.output) })
    }
  if (flaky.length) {
    const at = new Date().toISOString()
    fs.mkdirSync(path.dirname(FLAKY), { recursive: true })
    fs.appendFileSync(FLAKY, flaky.map(f => `${JSON.stringify({ at, ...f })}\n`).join(''))
  }
  await chromiumServer?.close()
  fs.rmSync(reportsDir, { recursive: true, force: true })

  const sum: Record<string, number> = {}
  for (const r of results) for (const [k, v] of Object.entries(r.counts ?? {})) sum[k] = (sum[k] ?? 0) + v
  const failed = results.filter(r => !r.ok)
  console.log('')
  console.log(`ℹ files ${results.length}`)
  for (const k of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) console.log(`ℹ ${k} ${sum[k] ?? 0}`)
  console.log(`ℹ duration_ms ${Date.now() - started}`)
  // a pass on a retry is no failure of the run, but a flaky test to fix or cut (DESIGN.md, "No flaky
  // tests"): said loudly, with what failed the first time
  const passedLater = flaky.filter(f => f.kind !== 'failed')
  if (passedLater.length) {
    const rule = '⚠'.repeat(60)
    console.log(`\n${rule}`)
    console.log(`⚠ FLAKY: ${passedLater.length} file(s) failed in the run and passed only on a retry. Fix or cut them (scratch/flaky.ndjson):`)
    for (const f of passedLater) {
      console.log(`\n  ${f.file}: ${f.kind === 'lane' ? 'its lane exited non-zero, every file passed' : `passed on try ${f.tries}`}`)
      if (f.failure) console.log(f.failure.replace(/^/gm, '    '))
    }
    console.log(`${rule}\n`)
  }
  if (failed.length) {
    console.log(`✖ ${failed.length} file(s) failed:`)
    for (const r of failed) console.log(`  ${r.file}`)
  }
  return failed.length ? 1 : 0
}
