import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hostRun } from '../../test/host-run.ts'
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
  parseDuration,
  parseMove,
  OVERDUE,
  isOverdue,
  taskListsOf,
  running,
  chatOf,
  isTaskId,
} from './state.ts'
import { isQuestionName } from '../../src/status.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'
import { padsFolder } from '../../test/fixture.ts'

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

test("task: a task list's chat is task-<id>, always a chat's name (no colon)", () => {
  assert.equal(chatOf('faster'), 'task-faster')
  for (const id of ['faster', 'a_b-1', 'X'])
    assert.ok(isTaskId(id) && isQuestionName(chatOf(id)) && !chatOf(id).includes(':'), id)
})

test('task: a duration is h, m and s, a bare number minutes', () => {
  assert.equal(parseDuration('20m'), 1200)
  assert.equal(parseDuration('90s'), 90)
  assert.equal(parseDuration('1h30m'), 5400)
  assert.equal(parseDuration('2h'), 7200)
  assert.equal(parseDuration('5'), 300)
  assert.equal(parseDuration('soon'), null)
  assert.equal(parseDuration('20m later'), null)
})

test('task: the arguments: a count and a note, done and failed their own; n = total is done', () => {
  assert.deepEqual(parseMove(['287/1413', 'captures 3 and 4'], '20m'), {
    n: 287,
    total: 1413,
    note: 'captures 3 and 4',
    state: 'running',
    eta: 1200,
  })
  assert.deepEqual(parseMove(['building the stack']), {
    n: null,
    total: null,
    note: 'building the stack',
    state: 'running',
    eta: null,
  })
  assert.equal(parseMove(['1413/1413', 'all checked']).state, 'done')
  assert.deepEqual(ended('done', ['all 287 checked']), {
    n: null,
    total: null,
    note: 'all 287 checked',
    state: 'done',
    eta: null,
  })
  assert.equal(ended('failed', ['Docker ran out of disk']).state, 'failed')
  // an end is its own command, not a move's word
  assert.throws(() => parseMove(['done', 'all 287 checked']), /workpad task done/)
  assert.throws(() => parseMove(['5/3', 'x']), /past its total/)
  assert.throws(() => parseMove(['1/3', 'x'], 'soon'), /--eta soon/)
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

test('task: an ETA holds it from going stale until then; past it, it is overdue', () => {
  const wait = taskListsOf([update(0, { id: 'w', n: null, total: null, note: 'waiting for a review', state: 'running', eta: 4 * 3600 })]).get(
    keyOf('goldens', 'w'),
  )!
  assert.equal(isStale(wait, T0 + 15 * MINUTE), false, 'before its ETA')
  assert.equal(isStale(wait, T0 + 239 * MINUTE), false)
  assert.deepEqual(nudgesDue([update(0, { id: 'w', n: null, total: null, note: 'x', state: 'running', eta: 4 * 3600 })], T0 + 60 * MINUTE), [])
  assert.equal(isOverdue(wait, T0 + 241 * MINUTE), true)
})

test('task: stale after 15 min without an update; never once ended', () => {
  const p = taskListsOf([update(0, { id: 'p', n: 1, total: 10, note: 'x', state: 'running', eta: 300 })]).get(
    keyOf('goldens', 'p'),
  )!
  assert.equal(isStale(p, T0 + 6 * MINUTE), false, 'past its ETA is not stale')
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

test('task: the ETA holds from the update that set it, until a new one or the end of the run', () => {
  const at0 = (ds: Record<string, unknown>[]) =>
    taskListsOf(ds.map((d, i) => update(i, { id: 'p', note: '', state: 'running', ...d }))).get(keyOf('goldens', 'p'))!
  const set = at0([{ eta: 300 }])
  assert.equal(set.due, T0 + 5 * MINUTE)
  // updates without one keep it, counted from the update that set it
  const kept = at0([{ eta: 300 }, {}, { n: 3, total: 10 }])
  assert.equal(kept.due, T0 + 5 * MINUTE)
  // a new one replaces it, counted from its own update
  assert.equal(at0([{ eta: 300 }, { eta: 600 }]).due, T0 + MINUTE + 10 * MINUTE)
  // an end drops it, and a run after it starts with none
  assert.equal(at0([{ eta: 300 }, { state: 'done' }]).due, null)
  assert.equal(at0([{ eta: 300 }, { state: 'done' }, {}]).due, null)
  assert.equal(at0([{}]).due, null)
  // overdue: running and past it; never without one or once ended
  assert.equal(isOverdue(set, T0 + 4 * MINUTE), false)
  assert.equal(isOverdue(set, T0 + 6 * MINUTE), true)
  assert.equal(isOverdue(at0([{}]), T0 + 60 * MINUTE), false)
  assert.equal(isOverdue(at0([{ eta: 300 }, { state: 'done' }]), T0 + 60 * MINUTE), false)
})

test('task: one nudge per running list on one clock: overdue if past its ETA, else stale, never both', () => {
  const events: WpEvent[] = [
    update(0, { id: 'probe', n: 287, total: 1413, note: 'captures 3 and 4', state: 'running', eta: 300 }),
  ]
  assert.deepEqual(nudgesDue(events, T0 + 4 * MINUTE), [])
  const due = nudgesDue(events, T0 + 6 * MINUTE)
  assert.equal(due.length, 1)
  assert.equal(due[0]!.type, OVERDUE)
  assert.equal(due[0]!.data.to, 'agent-1')
  assert.equal(
    due[0]!.data.nudge,
    'probe is past its ETA by 1 min (287 / 1,413, captures 3 and 4) → workpad task log goldens probe "…" --eta <time> for a new ETA, or task done/failed',
  )
  const nudged = [
    ...events,
    {
      id: 'n1',
      ts: at(6),
      page: 'goldens',
      type: OVERDUE,
      action: null,
      data: due[0]!.data,
      from: 'cli' as const,
      by: NUDGER,
    },
  ]
  // also stale by 15 min, but the clock is one: nothing until 15 min after the nudge, and then one, overdue
  assert.deepEqual(nudgesDue(nudged, T0 + 20 * MINUTE), [])
  const again = nudgesDue(nudged, T0 + 21 * MINUTE)
  assert.deepEqual(
    again.map(n => n.type),
    [OVERDUE],
  )
  assert.equal(nudgesDue(nudged, T0 + 8 * MINUTE, { every: MINUTE }).length, 1)
  // a stale nudge counts on the same clock
  const stale = nudgesDue([update(0, { id: 'q', state: 'running', note: '' })], T0 + 15 * MINUTE)
  assert.deepEqual(
    stale.map(n => n.type),
    [STALE],
  )
  const staleThenLate = [
    update(0, { id: 'q', state: 'running', note: '', eta: 1200 }),
    {
      id: 'n2',
      ts: at(15),
      page: 'goldens',
      type: STALE,
      action: null,
      data: { id: 'q', at: at(15) },
      from: 'cli' as const,
      by: NUDGER,
    },
  ]
  // past its ETA at 20 min, but nudged 5 min ago: not yet
  assert.deepEqual(nudgesDue(staleThenLate, T0 + 21 * MINUTE), [])
  assert.deepEqual(
    nudgesDue(staleThenLate, T0 + 30 * MINUTE).map(n => n.type),
    [OVERDUE],
  )
  // overdue, a plain line (no --eta) moves it but starts no new clock: the next nudge is 15 min after the last
  const plain = [...nudged, update(7, { id: 'probe', n: 290, total: 1413, note: 'plain', state: 'running' })]
  assert.deepEqual(nudgesDue(plain, T0 + 8 * MINUTE), [])
  assert.deepEqual(nudgesDue(plain, T0 + 20 * MINUTE), [])
  assert.deepEqual(
    nudgesDue(plain, T0 + 21 * MINUTE).map(n => n.type),
    [OVERDUE],
  )
  // moved with a new ETA: not overdue until that; the old nudge no longer counts
  const moved = [...nudged, update(10, { id: 'probe', n: 300, total: 1413, note: '', state: 'running', eta: 600 })]
  assert.deepEqual(nudgesDue(moved, T0 + 20 * MINUTE), [])
  assert.equal(nudgesDue(moved, T0 + 21 * MINUTE).length, 1)
})

/** A log in a folder of its own, with a page `goldens`. */
function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-task-'))
  const wp = path.join(dir, '.workpad')
  padsFolder(path.dirname(wp))
  fs.writeFileSync(path.join(wp, 'pads', 'goldens.md'), '# Goldens\n\nThe probe runs.\n')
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
      pad: (s: string) => s,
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
    { page: 'goldens', type: PLAN, data: { id, title, steps: ['Capture', 'Check'] } },
    'cli',
    'agent-1',
  )

test('task: the command appends an update, by the agent that runs it, and leaves the page be', async () => {
  const p = tempProject()
  const before = fs.readFileSync(path.join(p.wp, 'pads', 'goldens.md'), 'utf8')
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
    eta: null,
    plan: { title: 'Probe', step: 'Capture' },
  })
  assert.match(out, /^goldens: /)
  assert.equal(fs.readFileSync(path.join(p.wp, 'pads', 'goldens.md'), 'utf8'), before)
  await assert.rejects(runCommand(p, ['nowhere', 'probe', 'x']), /no pad nowhere/)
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
  const run = hostRun(['task', 'log', 'goldens', 'probe', 'starting'], p.dir, { ...process.env, WORKPAD_AGENT: 'agent-1' })
  assert.equal(run.status, 1, run.stderr)
  assert.match(run.stderr, /has no plan/)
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

test('task: one past its ETA nudges the agent that moved it, handed out as an answer; moving it handles the nudge', async () => {
  const p = tempProject()
  plan(p, 'probe')
  const logged = await runCommand(p, ['goldens', 'probe', 'captures 3 and 4'], { eta: '5m' })
  assert.match(logged.out, /^goldens: probe 0 \/ 2 · captures 3 and 4 · just now$/)
  assert.equal(readEvents(p.file).at(-1)!.data!.eta, 300)
  const moved = Date.parse(readEvents(p.file).at(-1)!.ts)
  const got: WpEvent[] = []
  const stop = new AbortController()
  const handing = handOut(p.file, { page: 'goldens', exact: true }, e => got.push(e), {
    agent: 'agent-1',
    forAgent: type => type === STALE || type === OVERDUE,
    interval: 20,
    signal: stop.signal,
  })
  assert.equal(nudgeStale(p.file, moved + 4 * MINUTE).length, 0)
  assert.equal(nudgeStale(p.file, moved + 6 * MINUTE).length, 1)
  assert.equal(nudgeStale(p.file, moved + 7 * MINUTE).length, 0)
  assert.equal(nudgeStale(p.file, moved + 14 * MINUTE).length, 0)
  await new Promise(r => setTimeout(r, 150))
  stop.abort()
  await handing
  assert.equal(got.length, 1)
  assert.equal(got[0]!.type, OVERDUE)
  assert.equal(got[0]!.by, NUDGER)
  assert.match(answerLine(got[0]!), /^goldens: probe is past its ETA by 1 min/)
  // moving it answers the nudge
  await runCommand(p, ['goldens', 'probe', 'capture 5'], { eta: '20m' })
  assert.ok(handledIds(readEvents(p.file)).has(got[0]!.id))
  // it moved the ETA: the event records the old one, a time, and the new one's seconds
  const moveEvent = readEvents(p.file)
    .filter(e => e.type === UPDATE)
    .at(-1)!
  assert.equal(moveEvent.data!.eta, 1200)
  assert.equal(moveEvent.data!.etaFrom, new Date(moved + 5 * 60_000).toISOString())
  // a line without --eta keeps it: nothing set, nothing moved
  await runCommand(p, ['goldens', 'probe', 'capture 6'])
  const kept = readEvents(p.file)
    .filter(e => e.type === UPDATE)
    .at(-1)!
  assert.equal(kept.data!.eta, null)
  assert.equal('etaFrom' in kept.data!, false)
  assert.equal(taskListsOf(readEvents(p.file)).get(keyOf('goldens', 'probe'))!.due, Date.parse(moveEvent.ts) + 1200_000)
  // a bad ETA writes nothing
  const before = readEvents(p.file).length
  await assert.rejects(runCommand(p, ['goldens', 'probe', 'x'], { eta: 'soon' }), /--eta soon/)
  assert.equal(readEvents(p.file).length, before)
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
    hostRun(['progress', ...args], p.dir, { ...process.env })
  const moved = run('goldens', 'probe', '287/1413', 'captures 3 and 4')
  assert.equal(moved.status, 1, moved.stdout)
  assert.match(moved.stderr, /workpad task log goldens probe 287\/1413 "captures 3 and 4"/)
  const failed = run('goldens', 'disk', 'failed', 'out of disk')
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /workpad task failed goldens disk "out of disk"/)
  assert.equal(fs.existsSync(p.file), false, 'nothing appended')
  assert.equal(progressAsTask(['goldens', 'probe', 'done']), 'workpad task done goldens probe')
  assert.match(progressAsTask([]), /^workpad task log <pad> <id>/)
})

test('task block: an island with its id and page, by default the page it is on; a plugin block places one with ctx.task', async () => {
  const plugin = task()
  const block = plugin.blocks!.task!
  const blocks: Record<string, any> = {
    task: block,
    // a plugin's own block, placing a task list of another page, and one of its own page
    jobtasks: { html: async (ctx: any) => (await ctx.task('goldens', 'faster')) + (await ctx.task('mine')) + (await ctx.task(null, 'also')) },
  }
  const resolve = (name: string) =>
    blocks[name]
      ? ({ name, code: false, fences: false, alerts: false, attrs: blocks[name].attrs ?? null, props: blocks[name].props ?? null, html: blocks[name].html, open: null, client: blocks[name].client ?? null, style: null, source: name } as any)
      : null
  const context = new Map(Object.entries(plugin.context!))
  const { islands, problems } = await renderMarkdown('::task{id=here}\n\n::task{id=x page=other}\n\n::jobtasks\n', {
    page: 'job',
    file: '',
    resolve,
    context,
  })
  assert.deepEqual(problems, [])
  assert.deepEqual(
    Object.values(islands).map(i => [i.client, i.props]),
    [
      ['block.js', { id: 'here', page: 'job' }],
      ['block.js', { id: 'x', page: 'other' }],
      ['block.js', { id: 'faster', page: 'goldens' }],
      ['block.js', { id: 'mine', page: 'job' }],
      ['block.js', { id: 'also', page: 'job' }],
    ],
  )
  const bad = await renderMarkdown('::task\n\n::task{id="no spaces"}\n\n::task{id=a pages=b}\n', { page: 'job', file: '', resolve })
  assert.equal(bad.problems.length, 3, bad.problems.join('\n'))
  assert.match(bad.problems[0]!, /needs the task list's id/)
  assert.match(bad.problems[1]!, /task list id "no spaces"/)
  assert.match(bad.problems[2]!, /doesn't read `pages`/)
})
