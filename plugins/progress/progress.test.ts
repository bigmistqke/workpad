import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CommandContext, WpEvent } from '../../src/define.ts'
import { appendEvent, handOut, handledIds, readEvents } from '../../src/events.ts'
import { answerLine } from '../../src/agents.ts'
import progress, { nudgeStale } from './index.ts'
import {
  MINUTE,
  NUDGER,
  STALE,
  UPDATE,
  isStale,
  keyOf,
  line,
  markedOn,
  nudgesDue,
  parseArgs,
  parseCount,
  parseDuration,
  progressOf,
  running,
  timeLeft,
} from './state.ts'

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

test('progress: a count is n/total, separators allowed; anything else is none', () => {
  assert.deepEqual(parseCount('287/1413'), { n: 287, total: 1413 })
  assert.deepEqual(parseCount('287 / 1,413'), { n: 287, total: 1413 })
  assert.equal(parseCount('287'), null)
  assert.equal(parseCount('1/0'), null)
  assert.equal(parseCount('captures 3/4 done'), null)
})

test('progress: a duration is h, m and s, a bare number minutes', () => {
  assert.equal(parseDuration('20m'), 1200)
  assert.equal(parseDuration('90s'), 90)
  assert.equal(parseDuration('1h30m'), 5400)
  assert.equal(parseDuration('2h'), 7200)
  assert.equal(parseDuration('5'), 300)
  assert.equal(parseDuration('soon'), null)
  assert.equal(parseDuration('20m later'), null)
})

test('progress: the arguments: a count, a note, done and failed; n = total is done', () => {
  assert.deepEqual(parseArgs(['287/1413', 'captures 3 and 4'], '20m'), {
    n: 287,
    total: 1413,
    note: 'captures 3 and 4',
    state: 'running',
    eta: 1200,
  })
  assert.deepEqual(parseArgs(['building the stack']), {
    n: null,
    total: null,
    note: 'building the stack',
    state: 'running',
    eta: null,
  })
  assert.equal(parseArgs(['1413/1413', 'all checked']).state, 'done')
  assert.deepEqual(parseArgs(['done', 'all 287 checked']), {
    n: null,
    total: null,
    note: 'all 287 checked',
    state: 'done',
    eta: null,
  })
  assert.equal(parseArgs(['failed', 'Docker ran out of disk']).state, 'failed')
  assert.throws(() => parseArgs(['5/3', 'x']), /past its total/)
  assert.throws(() => parseArgs(['1/3', 'x'], 'soon'), /--eta soon/)
  assert.throws(() => parseArgs([]), /say how far/)
})

test('progress: each is its latest update; one moved after it ended runs again', () => {
  const events = [
    update(0, { id: 'probe', n: 0, total: 100, note: 'start', state: 'running' }),
    update(5, { id: 'probe', n: 50, total: 100, note: 'half', state: 'running' }),
    update(6, { id: 'other', n: null, total: null, note: 'build', state: 'running' }, 'agent-2'),
    update(10, { id: 'probe', n: 100, total: 100, note: 'all', state: 'done' }),
    // the reader's (no `from`) are never a progress
    { ...update(11, { id: 'probe', state: 'failed' }), from: undefined },
  ]
  const all = progressOf(events)
  const probe = all.get(keyOf('goldens', 'probe'))!
  assert.equal(probe.state, 'done')
  assert.equal(probe.note, 'all')
  assert.equal(probe.started, at(0))
  assert.deepEqual(
    running(events).map(p => p.id),
    ['other'],
  )
  const again = progressOf([...events, update(20, { id: 'probe', n: 1, total: 10, note: 'again', state: 'running' })])
  assert.equal(again.get(keyOf('goldens', 'probe'))!.started, at(20))
})

test('progress: time left from the ETA, else from the rate so far', () => {
  const withEta = progressOf([update(0, { id: 'p', n: 10, total: 100, note: '', state: 'running', eta: 1200 })]).get(
    keyOf('goldens', 'p'),
  )!
  assert.equal(timeLeft(withEta, T0 + 5 * MINUTE), 15 * MINUTE)
  const byRate = progressOf([
    update(0, { id: 'p', n: 0, total: 100, note: '', state: 'running' }),
    update(10, { id: 'p', n: 50, total: 100, note: '', state: 'running' }),
  ]).get(keyOf('goldens', 'p'))!
  assert.equal(timeLeft(byRate, T0 + 10 * MINUTE), 10 * MINUTE)
  assert.match(line(byRate, T0 + 12 * MINUTE), /^p 50 \/ 100 · ~8 min left · 2 min ago$/)
})

test('progress: stale past its ETA, or 15 min without an update; never once ended', () => {
  const p = progressOf([update(0, { id: 'p', n: 1, total: 10, note: 'x', state: 'running', eta: 300 })]).get(
    keyOf('goldens', 'p'),
  )!
  assert.equal(isStale(p, T0 + 4 * MINUTE), false)
  assert.equal(isStale(p, T0 + 6 * MINUTE), true)
  const q = progressOf([update(0, { id: 'q', n: null, total: null, note: 'x', state: 'running' })]).get(
    keyOf('goldens', 'q'),
  )!
  assert.equal(isStale(q, T0 + 14 * MINUTE), false)
  assert.equal(isStale(q, T0 + 15 * MINUTE), true)
  assert.match(line(q, T0 + 25 * MINUTE), /no update for 25 min/)
  const done = progressOf([update(0, { id: 'd', state: 'done', note: '' })]).get(keyOf('goldens', 'd'))!
  assert.equal(isStale(done, T0 + 60 * MINUTE), false)
})

test('progress: a stale progress is nudged once, then at most every 15 min while it stays stale', () => {
  const events: WpEvent[] = [
    update(0, { id: 'probe', n: 287, total: 1413, note: 'captures 3 and 4', state: 'running' }),
  ]
  assert.deepEqual(nudgesDue(events, T0 + 10 * MINUTE), [])
  const due = nudgesDue(events, T0 + 15 * MINUTE)
  assert.equal(due.length, 1)
  assert.equal(due[0]!.data.to, 'agent-1')
  assert.equal(
    due[0]!.data.nudge,
    'probe has had no update for 15 min (287 / 1,413, captures 3 and 4) → workpad progress goldens probe …, or done/failed',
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-progress-'))
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'pages', 'goldens.md'), '# Goldens\n\nThe probe :progress{id=probe}\n')
  return { dir, wp, file: path.join(wp, 'events.ndjson') }
}

/** Run `workpad progress …` as `agent`, its output collected. */
async function runCommand(
  p: ReturnType<typeof tempProject>,
  args: string[],
  options: Record<string, unknown> = {},
  agent = 'agent-1',
) {
  const command = progress().commands!['']!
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
      dataDir: path.join(p.wp, 'progress'),
      agent,
      page: (s: string) => s,
    } as unknown as CommandContext)
  } finally {
    console.log = log
    console.error = error
  }
  return { out: out.join('\n'), err: err.join('\n') }
}

test('progress: the command appends an update, by the agent that runs it, and leaves the page be', async () => {
  const p = tempProject()
  const before = fs.readFileSync(path.join(p.wp, 'pages', 'goldens.md'), 'utf8')
  const { out } = await runCommand(p, ['goldens', 'probe', '287/1413', 'captures 3 and 4'], { eta: '20m' })
  const [e] = readEvents(p.file)
  assert.equal(e!.type, UPDATE)
  assert.equal(e!.page, 'goldens')
  assert.equal(e!.from, 'cli')
  assert.equal(e!.by, 'agent-1')
  assert.deepEqual(e!.data, { id: 'probe', n: 287, total: 1413, note: 'captures 3 and 4', state: 'running', eta: 1200 })
  assert.match(out, /^goldens: probe 287 \/ 1,413 · captures 3 and 4 · ~20 min left · just now$/)
  assert.equal(fs.readFileSync(path.join(p.wp, 'pages', 'goldens.md'), 'utf8'), before)
  // an id the page doesn't show is said
  const other = await runCommand(p, ['goldens', 'build', 'compiling'])
  assert.match(other.err, /goldens has no :progress\{id=build\}/)
  await assert.rejects(runCommand(p, ['nowhere', 'probe', '1/2', 'x']), /no page nowhere/)
  await assert.rejects(runCommand(p, ['goldens', 'pro be', '1/2']), /letters, digits/)
  await assert.rejects(runCommand(p, ['goldens', 'probe']), /usage/)
})

test("progress: a marker in an agent's chat message on the page counts as one the page shows", async () => {
  const p = tempProject()
  const say = (text: string, extra: Record<string, unknown> = {}, page = 'goldens') =>
    appendEvent(p.file, { page, type: 'chat:message', data: { chat: 'page', text, ...extra } }, 'cli', 'agent-1')
  // the reader's message, or the agent's on another page, is no marker of this page
  appendEvent(p.file, { page: 'goldens', type: 'chat:message', data: { chat: 'page', text: ':progress{id=build}' } })
  say('Building :progress{id=build}', {}, 'other')
  assert.match((await runCommand(p, ['goldens', 'build', 'compiling'])).err, /goldens has no :progress\{id=build\}/)
  const first = say('Building the stack :progress{id=build}')
  assert.equal((await runCommand(p, ['goldens', 'build', 'compiling'])).err, '')
  // a correction without it takes the marker away
  say('Building the stack', { replaces: first.id })
  assert.match((await runCommand(p, ['goldens', 'build', 'compiling'])).err, /goldens has no :progress\{id=build\}/)
})

test('progress: markedOn looks in the source, then in the agent’s messages', () => {
  const msg = (id: string, text: string, data: Record<string, unknown> = {}): WpEvent => ({
    id,
    ts: at(0),
    page: 'goldens',
    type: 'chat:message',
    action: null,
    data: { chat: 'page', text, ...data },
    from: 'cli',
    by: 'agent-1',
  })
  assert.equal(markedOn('The probe :progress{id=probe}', [], 'goldens', 'probe'), true)
  assert.equal(markedOn('The probe :progress{id=probe-2}', [], 'goldens', 'probe'), false)
  assert.equal(markedOn(null, [msg('m1', 'now :progress{id="probe"}')], 'goldens', 'probe'), true)
  assert.equal(markedOn('', [msg('m1', 'now :progress{id=probe}')], 'other', 'probe'), false)
  assert.equal(
    markedOn('', [msg('m1', 'now :progress{id=probe}'), msg('m2', 'now', { replaces: 'm1' })], 'goldens', 'probe'),
    false,
  )
})

test('progress: a stale one nudges the agent that moved it once, handed out as an answer; moving it handles the nudge', async () => {
  const p = tempProject()
  await runCommand(p, ['goldens', 'probe', '287/1413', 'captures 3 and 4'])
  const moved = Date.parse(readEvents(p.file)[0]!.ts)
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
  assert.match(answerLine(got[0]!), /^goldens: probe has had no update for 15 min \(287 \/ 1,413, captures 3 and 4\)/)
  // moving it answers the nudge: no listen hands it out again
  await runCommand(p, ['goldens', 'probe', '300/1413', 'capture 5'])
  const events = readEvents(p.file)
  assert.ok(handledIds(events).has(got[0]!.id))
})

test('progress: a nudge appended to the log by hand still counts toward the 15 min', () => {
  const p = tempProject()
  appendEvent(p.file, { page: 'goldens', type: UPDATE, data: { id: 'x', state: 'running', note: '' } }, 'cli', 'a')
  const moved = Date.parse(readEvents(p.file)[0]!.ts)
  assert.equal(nudgeStale(p.file, moved + 20 * MINUTE).length, 1)
  assert.equal(nudgeStale(p.file, moved + 21 * MINUTE).length, 0)
})
