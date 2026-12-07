import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { CommandContext, WpEvent } from '../../src/define.ts'
import { progressAsTask } from '../../src/cli.ts'
import { appendEvent, handOut, handledIds, readEvents } from '../../src/events.ts'
import { answerLine } from '../../src/agents.ts'
import task, { nudgeStale } from './index.ts'
import { PLAN } from './tasks.ts'
import {
  MINUTE,
  NUDGER,
  STALE,
  UPDATE,
  isStale,
  keyOf,
  line,
  nudgesDue,
  ended,
  parseCount,
  parseMove,
  taskListsOf,
  running,
} from './state.ts'

const CLI = fileURLToPath(new URL('../../bin/workpad.ts', import.meta.url))
const T0 = Date.parse('2026-12-01T12:00:00.000Z')
const at = (min: number) => new Date(T0 + min * MINUTE).toISOString()
let seq = 0
const update = (min: number, data: Record<string, unknown>, by = 'agent-1', page = 'goldens'): WpEvent => ({
  id: `e${++seq}`,
  ts: at(min),
  page,
  type: UPDATE,
  action: null,
  data,
  from: 'cli',
  by,
})

test('task: a count is n/total, separators allowed; anything else is none', () => {
  assert.deepEqual(parseCount('287/1413'), { n: 287, total: 1413 })
  assert.deepEqual(parseCount('287 / 1,413'), { n: 287, total: 1413 })
  assert.equal(parseCount('287'), null)
  assert.equal(parseCount('1/0'), null)
  assert.equal(parseCount('captures 3/4 done'), null)
})

test('task: the arguments: a count and a note, done and failed their own; n = total is done', () => {
  assert.deepEqual(parseMove(['287/1413', 'captures 3 and 4']), {
    n: 287,
    total: 1413,
    note: 'captures 3 and 4',
    state: 'running',
  })
  assert.deepEqual(parseMove(['building the stack']), {
    n: null,
    total: null,
    note: 'building the stack',
    state: 'running',
  })
  assert.equal(parseMove(['1413/1413', 'all checked']).state, 'done')
  assert.deepEqual(ended('done', ['all 287 checked']), {
    n: null,
    total: null,
    note: 'all 287 checked',
    state: 'done',
  })
  assert.equal(ended('failed', ['Docker ran out of disk']).state, 'failed')
  // an end is its own command, not a move's word
  assert.throws(() => parseMove(['done', 'all 287 checked']), /workpad task done/)
  assert.throws(() => parseMove(['5/3', 'x']), /past its total/)
  assert.throws(() => parseMove([]), /say how far/)
})

test('task: each is its latest update; one moved after it ended runs again', () => {
  const events = [
    update(0, { id: 'probe', n: 0, total: 100, note: 'start', state: 'running' }),
    update(5, { id: 'probe', n: 50, total: 100, note: 'half', state: 'running' }),
    update(6, { id: 'other', n: null, total: null, note: 'build', state: 'running' }, 'agent-2'),
    update(10, { id: 'probe', n: 100, total: 100, note: 'all', state: 'done' }),
    // the reader's (no `from`) are never a task list
    { ...update(11, { id: 'probe', state: 'failed' }), from: undefined },
  ]
  const all = taskListsOf(events)
  const probe = all.get(keyOf('goldens', 'probe'))!
  assert.equal(probe.state, 'done')
  assert.equal(probe.note, 'all')
  assert.equal(probe.started, at(0))
  assert.deepEqual(
    running(events).map(p => p.id),
    ['other'],
  )
  const again = taskListsOf([...events, update(20, { id: 'probe', n: 1, total: 10, note: 'again', state: 'running' })])
  assert.equal(again.get(keyOf('goldens', 'probe'))!.started, at(20))
})

test('task: stale after 15 min without an update; never once ended; an old ETA is ignored', () => {
  const p = taskListsOf([update(0, { id: 'p', n: 1, total: 10, note: 'x', state: 'running', eta: 300 })]).get(
    keyOf('goldens', 'p'),
  )!
  assert.equal(isStale(p, T0 + 6 * MINUTE), false, 'past what was its ETA')
  assert.match(line(p, T0 + 6 * MINUTE), /^p 1 \/ 10 · x · 6 min ago$/)
  const q = taskListsOf([update(0, { id: 'q', n: null, total: null, note: 'x', state: 'running' })]).get(
    keyOf('goldens', 'q'),
  )!
  assert.equal(isStale(q, T0 + 14 * MINUTE), false)
  assert.equal(isStale(q, T0 + 15 * MINUTE), true)
  assert.match(line(q, T0 + 25 * MINUTE), /no update for 25 min/)
  const done = taskListsOf([update(0, { id: 'd', state: 'done', note: '' })]).get(keyOf('goldens', 'd'))!
  assert.equal(isStale(done, T0 + 60 * MINUTE), false)
})

test('task: a stale task list is nudged once, then at most every 15 min while it stays stale', () => {
  const events: WpEvent[] = [
    update(0, { id: 'probe', n: 287, total: 1413, note: 'captures 3 and 4', state: 'running' }),
  ]
  assert.deepEqual(nudgesDue(events, T0 + 10 * MINUTE), [])
  const due = nudgesDue(events, T0 + 15 * MINUTE)
  assert.equal(due.length, 1)
  assert.equal(due[0]!.data.to, 'agent-1')
  assert.equal(
    due[0]!.data.nudge,
    'probe has had no update for 15 min (287 / 1,413, captures 3 and 4) → workpad task log goldens probe …, or task done/failed',
  )
  const nudged = [
    ...events,
    {
      id: 'n1',
      ts: at(15),
      page: 'goldens',
      type: STALE,
      action: null,
      data: due[0]!.data,
      from: 'cli' as const,
      by: NUDGER,
    },
  ]
  assert.deepEqual(nudgesDue(nudged, T0 + 29 * MINUTE), [])
  assert.equal(nudgesDue(nudged, T0 + 30 * MINUTE).length, 1)
  // moved since: not stale, and once stale again it is nudged at once
  const moved = [...nudged, update(20, { id: 'probe', n: 300, total: 1413, note: '', state: 'running' })]
  assert.deepEqual(nudgesDue(moved, T0 + 30 * MINUTE), [])
  assert.equal(nudgesDue(moved, T0 + 35 * MINUTE).length, 1)
  // the times are the caller's
  assert.equal(nudgesDue(events, T0 + 2 * MINUTE, { staleAfter: MINUTE }).length, 1)
})

/** A log in a folder of its own, with a page `goldens`. */
function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-task-'))
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'pages', 'goldens.md'), '# Goldens\n\nThe probe runs.\n')
  return { dir, wp, file: path.join(wp, 'events.ndjson') }
}

/** Run `workpad task <sub> …` as `agent`, its output collected. */
async function runCommand(
  p: ReturnType<typeof tempProject>,
  args: string[],
  options: Record<string, unknown> = {},
  agent = 'agent-1',
  sub = 'log',
) {
  const command = task().commands![sub]!
  const out: string[] = []
  const err: string[] = []
  const log = console.log
  const error = console.error
  console.log = (s: string) => out.push(s)
  console.error = (s: string) => err.push(s)
  try {
    await command.run({
      options,
      positionals: args,
      rest: [],
      project: { name: 'test', dir: p.dir, wp: p.wp },
      eventsFile: p.file,
      dataDir: path.join(p.wp, 'task'),
      agent,
      page: (s: string) => s,
    } as unknown as CommandContext)
  } finally {
    console.log = log
    console.error = error
  }
  return { out: out.join('\n'), err: err.join('\n') }
}

/** A plan of two steps for task list `id` on goldens, as `workpad task new` appends it. */
const plan = (p: ReturnType<typeof tempProject>, id: string, title = 'Probe') =>
  appendEvent(
    p.file,
    { page: 'goldens', type: PLAN, data: { id, text: `# ${title}\n\n:::timeline\n- [ ] Capture\n- [ ] Check\n:::\n` } },
    'cli',
    'agent-1',
  )

test('task: the command appends an update, by the agent that runs it, and leaves the page be', async () => {
  const p = tempProject()
  const before = fs.readFileSync(path.join(p.wp, 'pages', 'goldens.md'), 'utf8')
  plan(p, 'probe')
  const { out, err } = await runCommand(p, ['goldens', 'probe', '287/1413', 'captures 3 and 4'])
  // its count is the ticked steps: a count given is left out
  assert.match(err, /its count is the ticked steps, not 287\/1413/)
  const e = readEvents(p.file).at(-1)!
  assert.equal(e.type, UPDATE)
  assert.equal(e.page, 'goldens')
  assert.equal(e.from, 'cli')
  assert.equal(e.by, 'agent-1')
  assert.deepEqual(e.data, {
    id: 'probe',
    n: 0,
    total: 2,
    note: 'captures 3 and 4',
    state: 'running',
    plan: { title: 'Probe', step: 'Capture' },
  })
  assert.match(out, /^goldens: /)
  assert.equal(fs.readFileSync(path.join(p.wp, 'pages', 'goldens.md'), 'utf8'), before)
  await assert.rejects(runCommand(p, ['nowhere', 'probe', 'x']), /no page nowhere/)
  await assert.rejects(runCommand(p, ['goldens', 'pro be', 'x']), /letters, digits/)
  await assert.rejects(runCommand(p, ['goldens', 'probe']), /usage/)
  // done and failed end it, a note optional
  plan(p, 'build', 'Build')
  await runCommand(p, ['goldens', 'build', 'built'], {}, 'agent-1', 'done')
  assert.equal(readEvents(p.file).at(-1)!.data!.state, 'done')
  await runCommand(p, ['goldens', 'probe'], {}, 'agent-1', 'failed')
  assert.equal(readEvents(p.file).at(-1)!.data!.state, 'failed')
})

test('task: moving, ending or failing a task list without a plan exits 1 and writes nothing', async () => {
  const p = tempProject()
  const cases: [string, string[]][] = [
    ['log', ['goldens', 'probe', 'starting']],
    ['log', ['goldens', 'probe', '1/2', 'starting']],
    ['done', ['goldens', 'probe', 'built']],
    ['failed', ['goldens', 'probe', 'out of disk']],
  ]
  for (const [sub, args] of cases)
    await assert.rejects(
      runCommand(p, args, {}, 'agent-1', sub),
      /probe on goldens has no plan, and nothing was written: `workpad task new goldens probe --file -`/,
    )
  assert.equal(fs.existsSync(p.file), false, 'nothing written')
  // from the command line: exit 1
  const run = spawnSync(process.execPath, [CLI, 'task', 'log', 'goldens', 'probe', 'starting'], {
    cwd: p.dir,
    encoding: 'utf8',
    env: { ...process.env, WORKPAD_AGENT: 'agent-1' },
  })
  assert.equal(run.status, 1, run.stderr)
  assert.match(run.stderr, /has no plan/)
  assert.equal(fs.existsSync(p.file), false, 'nothing written')
})

test('task move: gone; it exits 1, writes nothing and says task log', () => {
  const p = tempProject()
  const run = spawnSync(process.execPath, [CLI, 'task', 'move', 'goldens', 'probe', 'starting'], {
    cwd: p.dir,
    encoding: 'utf8',
    env: { ...process.env, WORKPAD_AGENT: 'agent-1' },
  })
  assert.equal(run.status, 1, run.stdout)
  assert.match(run.stderr, /`task move` is now `task log`: `workpad task log <page> <id> "<line>"`/)
  assert.equal(fs.existsSync(p.file), false, 'nothing written')
})

test('task: a stale one nudges the agent that moved it once, handed out as an answer; moving it handles the nudge', async () => {
  const p = tempProject()
  plan(p, 'probe')
  await runCommand(p, ['goldens', 'probe', 'captures 3 and 4'])
  const moved = Date.parse(readEvents(p.file).at(-1)!.ts)
  // what a channel or `listen --wait` of the agent is handed, following the log
  const got: WpEvent[] = []
  const stop = new AbortController()
  const handing = handOut(p.file, { page: 'goldens', exact: true }, e => got.push(e), {
    agent: 'agent-1',
    forAgent: type => type === STALE,
    interval: 20,
    signal: stop.signal,
  })
  assert.equal(nudgeStale(p.file, moved + 10 * MINUTE).length, 0)
  assert.equal(nudgeStale(p.file, moved + 15 * MINUTE).length, 1)
  // looked at again within 15 min: nothing more
  assert.equal(nudgeStale(p.file, moved + 16 * MINUTE).length, 0)
  assert.equal(nudgeStale(p.file, moved + 29 * MINUTE).length, 0)
  await new Promise(r => setTimeout(r, 150))
  stop.abort()
  await handing
  assert.equal(got.length, 1)
  assert.equal(got[0]!.type, STALE)
  assert.equal(got[0]!.by, NUDGER)
  assert.match(answerLine(got[0]!), /^goldens: probe has had no update for 15 min/)
  // moving it answers the nudge: no listen hands it out again
  await runCommand(p, ['goldens', 'probe', 'capture 5'])
  const events = readEvents(p.file)
  assert.ok(handledIds(events).has(got[0]!.id))
})

test('task: a nudge appended to the log by hand still counts toward the 15 min', () => {
  const p = tempProject()
  appendEvent(p.file, { page: 'goldens', type: UPDATE, data: { id: 'x', state: 'running', note: '' } }, 'cli', 'a')
  const moved = Date.parse(readEvents(p.file)[0]!.ts)
  assert.equal(nudgeStale(p.file, moved + 20 * MINUTE).length, 1)
  assert.equal(nudgeStale(p.file, moved + 21 * MINUTE).length, 0)
})

test('workpad progress: gone; it exits 1 and says the task command it is now, nothing appended', () => {
  const p = tempProject()
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [CLI, 'progress', ...args], { cwd: p.dir, encoding: 'utf8', env: { ...process.env } })
  const moved = run('goldens', 'probe', '287/1413', 'captures 3 and 4')
  assert.equal(moved.status, 1, moved.stdout)
  assert.match(moved.stderr, /workpad task log goldens probe 287\/1413 "captures 3 and 4"/)
  // --eta is gone: an option it doesn't know
  const eta = spawnSync(process.execPath, [CLI, 'task', 'log', 'goldens', 'probe', 'x', '--eta', '20m'], {
    cwd: p.dir,
    encoding: 'utf8',
    env: { ...process.env },
  })
  assert.equal(eta.status, 1, eta.stdout)
  assert.match(eta.stderr, /eta/)
  const failed = run('goldens', 'disk', 'failed', 'out of disk')
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /workpad task failed goldens disk "out of disk"/)
  assert.equal(fs.existsSync(p.file), false, 'nothing appended')
  assert.equal(progressAsTask(['goldens', 'probe', 'done']), 'workpad task done goldens probe')
  assert.match(progressAsTask([]), /^workpad task log <page> <id>/)
})
