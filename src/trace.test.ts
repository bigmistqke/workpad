// The scroll trace's log (src/trace.ts): what the server keeps of a tab's moves, and how
// `workpad trace` prints it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { appendTrace, formatTrace, parseDuration, readTrace, traceFile, trimTrace, type TraceLine } from './trace.ts'
import { run } from './cli.ts'
import type { ScrollRecord } from './client/trace.ts'

const NOW = Date.parse('2026-12-23T10:00:00Z')

const record = (over: Partial<ScrollRecord> = {}): ScrollRecord => ({
  t: NOW,
  trigger: 'wp-server-change',
  triggerT: NOW - 20,
  ms: 20,
  frame: 1,
  who: 'place.keep',
  why: 'place moved 118px',
  scroller: 'window',
  from: 2140,
  to: 2258,
  height: [5200, 5318],
  claimed: true,
  ...over,
})

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-trace-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pads'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.workpad', 'pads', 'notes.md'), '# Notes\n')
  return dir
}

test('trimming keeps the last ten minutes', () => {
  const lines = [record({ t: NOW - 11 * 60_000 }), record({ t: NOW - 9 * 60_000 }), record({ t: NOW })]
  const kept = trimTrace(lines.map(l => JSON.stringify(l)).join('\n') + '\n', NOW)
  assert.deepEqual(
    kept.trim().split('\n').map(l => JSON.parse(l).t),
    [NOW - 9 * 60_000, NOW],
  )
})

test('trimming a log over its size keeps the newest half of it', () => {
  const lines = Array.from({ length: 100 }, (_, i) => JSON.stringify(record({ t: NOW - 100 + i })))
  const size = lines.join('\n').length + 1
  const kept = trimTrace(lines.join('\n') + '\n', NOW, 60_000, size - 1).trim().split('\n')
  assert.ok(kept.length <= 50 && kept.length >= 45, `${kept.length} lines kept`)
  assert.equal(JSON.parse(kept.at(-1)!).t, NOW - 1, 'the newest stays')
  // and a cut-off line goes
  assert.equal(trimTrace('{"t":', NOW), '')
})

test('a batch is appended per pad, with its tab and browser; a body without records is refused', () => {
  const dir = project()
  const wp = path.join(dir, '.workpad')
  assert.equal(appendTrace(wp, { pad: 'notes', tab: 'ab12', ua: UA, records: [record(), { not: 'one' }] }, NOW), 1)
  assert.equal(appendTrace(wp, { pad: 'a/b', tab: 'cd34', ua: UA, records: [record()] }, NOW), 1)
  const lines = readTrace(wp, 'notes')
  assert.equal(lines.length, 1)
  assert.equal(lines[0]!.tab, 'ab12')
  assert.equal(lines[0]!.ua, UA)
  assert.ok(fs.existsSync(traceFile(wp, 'a/b')), 'a pad in a folder has a file of its own')
  assert.equal(fs.readFileSync(path.join(wp, 'trace', '.gitignore'), 'utf8').includes('*'), true)
  assert.throws(() => appendTrace(wp, { pad: 'notes' }, NOW), /records/)
})

test('durations', () => {
  assert.equal(parseDuration('500ms'), 500)
  assert.equal(parseDuration('30s'), 30_000)
  assert.equal(parseDuration('5m'), 300_000)
  assert.equal(parseDuration('2h'), 7_200_000)
  assert.equal(parseDuration('10'), 10_000)
  assert.equal(parseDuration('soon'), null)
})

test('the printout: tabs, moves under their trigger, unclaimed ones marked', () => {
  const at = (r: Partial<ScrollRecord>, tab = 'ab12'): TraceLine => ({ ...record(r), tab, ua: UA })
  const text = formatTrace([
    at({ place: { el: 'form#deploy > p:nth-child(3)', text: 'Deploy it', top: [430, 312] } }),
    at({ t: NOW + 16, ms: 36, frame: 2, who: 'browser', why: 'no code claimed it', from: 2258, to: 2250, claimed: false }),
    at({ t: NOW + 500, trigger: 'message added chat:pad ol.wp-chat-list', triggerT: NOW + 490, ms: 10, frame: 0, who: 'chat.keepPage', why: 'its end moved 40px', from: 2250, to: 2290 }),
  ])
  assert.equal(
    text,
    [
      `tab ab12: Safari 18.2, Mac  (${UA})`,
      '',
      '09:59:59.980  wp-server-change',
      '    +20ms f1       place.keep       place moved 118px  window 2140 → 2258 (+118)  height 5200 → 5318  place form#deploy > p:nth-child(3) "Deploy it" top 430 → 312',
      '  ! +36ms f2       browser          no code claimed it  window 2258 → 2250 (-8)  height 5200 → 5318',
      '',
      '10:00:00.490  message added chat:pad ol.wp-chat-list',
      '    +10ms f0       chat.keepPage    its end moved 40px  window 2250 → 2290 (+40)  height 5200 → 5318',
      '',
      '3 moves, 1 unclaimed by code (marked !) larger than 1px',
    ].join('\n'),
  )
  assert.equal(formatTrace([]), 'no scroll moves recorded')
})

test('workpad trace prints a pad\'s log, --since and --json', async () => {
  const dir = project()
  const wp = path.join(dir, '.workpad')
  const now = Date.now()
  appendTrace(wp, { pad: 'notes', tab: 'ab12', ua: UA, records: [record({ t: now - 120_000 }), record({ t: now, who: 'follow' })] }, now)
  const cli = async (args: string[]) => {
    const out = new PassThrough()
    const err = new PassThrough()
    let text = ''
    out.on('data', d => (text += d))
    const code = await run(args, { cwd: dir, env: { ...process.env, WORKPAD_PROJECT: '' }, stdout: out, stderr: err })
    return { code, text }
  }
  const all = await cli(['trace', 'notes'])
  assert.equal(all.code, 0)
  assert.match(all.text, /place\.keep/)
  assert.match(all.text, /follow/)
  const recent = await cli(['trace', 'notes', '--since', '1m'])
  assert.doesNotMatch(recent.text, /place\.keep/)
  assert.match(recent.text, /follow/)
  const json = await cli(['trace', 'notes', '--json'])
  assert.deepEqual(json.text.trim().split('\n').map(l => JSON.parse(l).who), ['place.keep', 'follow'])
})
