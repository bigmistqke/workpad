// `workpad migrate` for the log: events an older workpad wrote, in the shape this one reads.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { migrateLog } from './migrate-log.ts'
import { readEvents } from './events.ts'

test('migrateLog: workpad:read becomes workpad:flag { flag: seen }, only with --write, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-log-'))
  const file = path.join(dir, 'events.ndjson')
  const lines = [
    { id: 'a', ts: '1', page: 'p', type: 'chat:message', action: null, data: { chat: 'c', text: 'hi' }, from: 'cli' },
    { id: 'b', ts: '2', page: 'p', type: 'workpad:read', action: null, data: { ids: ['a'] } },
  ]
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n')
  const dry = migrateLog(file, false)
  assert.deepEqual(
    dry.map(m => [m.migration.name, m.changes]),
    [
      ['read → flag', 1],
      ['chat:new', 1],
    ],
  )
  assert.ok(fs.readFileSync(file, 'utf8').includes('workpad:read'), 'a dry run changes nothing')
  migrateLog(file, true)
  const after = readEvents(file).filter(e => e.type !== 'chat:new')
  assert.deepEqual(after[1], { ...lines[1], type: 'workpad:flag', data: { ids: ['a'], flag: 'seen' } })
  assert.deepEqual(after[0], lines[0])
  assert.deepEqual(migrateLog(file, true), [], 'run again: nothing to do')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrateLog: a chat with messages and no chat:new gets one, source document, before its first message, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-log-'))
  const file = path.join(dir, 'events.ndjson')
  const msg = (id: string, ts: string, page: string, chat: string) => ({
    id,
    ts,
    page,
    type: 'chat:message',
    action: null,
    data: { chat, text: id },
  })
  const lines = [
    msg('a', '2026-01-01T00:00:00.000Z', 'p', 'gone-now'),
    msg('b', '2026-01-02T00:00:00.000Z', 'p', 'gone-now'),
    { id: 'n', ts: '2026-01-03T00:00:00.000Z', page: 'p', type: 'chat:new', action: null, data: { chat: 'win', source: 'task' }, from: 'cli' },
    msg('c', '2026-01-04T00:00:00.000Z', 'p', 'win'),
    msg('d', '2026-01-05T00:00:00.000Z', 'old', 'notes'),
    // the page moved: its chat on the new id is the same chat
    { id: 'm', ts: '2026-01-06T00:00:00.000Z', page: 'new', type: 'workpad:moved', action: null, data: { from: 'old' }, from: 'cli' },
    msg('e', '2026-01-07T00:00:00.000Z', 'new', 'notes'),
  ]
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n')
  assert.deepEqual(
    migrateLog(file, false).map(m => [m.migration.name, m.changes]),
    [['chat:new', 2]],
  )
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').length - 1, lines.length, 'a dry run changes nothing')
  migrateLog(file, true)
  const raw = fs
    .readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l))
  assert.deepEqual(
    raw.map(e => (e.type === 'chat:new' && e.id !== 'n' ? [e.type, e.page, e.data, e.ts, e.from] : e.id)),
    [
      ['chat:new', 'p', { chat: 'gone-now', source: 'document' }, '2026-01-01T00:00:00.000Z', 'cli'],
      'a',
      'b',
      'n',
      'c',
      ['chat:new', 'old', { chat: 'notes', source: 'document' }, '2026-01-05T00:00:00.000Z', 'cli'],
      'd',
      'm',
      'e',
    ],
  )
  assert.deepEqual(migrateLog(file, true), [], 'run again: nothing to do')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrateLog: progress:update and progress:stale become task:update and task:stale, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-log-'))
  const file = path.join(dir, 'events.ndjson')
  const data = { id: 'probe', n: 1, total: 2, note: 'x', state: 'running', eta: null }
  const lines = [
    { id: 'a', ts: '1', page: 'p', type: 'progress:update', action: null, data, from: 'cli', by: 'agent' },
    { id: 'b', ts: '2', page: 'p', type: 'progress:stale', action: null, data: { id: 'probe' }, from: 'cli', by: 'workpad' },
    { id: 'c', ts: '3', page: 'p', type: 'chat:message', action: null, data: { chat: 'c', text: 'progress:update' } },
  ]
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n')
  assert.deepEqual(
    migrateLog(file, false).map(m => [m.migration.name, m.changes]),
    [
      ['progress → task', 2],
      ['chat:new', 1],
    ],
  )
  migrateLog(file, true)
  assert.deepEqual(readEvents(file).filter(e => e.type !== 'chat:new'), [{ ...lines[0], type: 'task:update' }, { ...lines[1], type: 'task:stale' }, lines[2]])
  assert.deepEqual(migrateLog(file, true), [], 'run again: nothing to do')
  fs.rmSync(dir, { recursive: true, force: true })
})

test("migrateLog: a comment's thread becomes a chat: its birth after it, its replies messages in it, once", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-log-'))
  const file = path.join(dir, 'events.ndjson')
  const lines = [
    { id: 'c1', ts: '2026-01-01T00:00:00.000Z', page: 'p', type: 'comments:new', action: null, data: { quote: 'q', text: 'why?' } },
    { id: 'r1', ts: '2026-01-02T00:00:00.000Z', page: 'p', type: 'comments:reply', action: null, data: { replyTo: 'c1', text: 'because' }, from: 'cli', by: 'a' },
    { id: 'r2', ts: '2026-01-03T00:00:00.000Z', page: 'p', type: 'comments:reply', action: null, data: { replyTo: 'c1', text: 'ok' } },
    { id: 'x1', ts: '2026-01-04T00:00:00.000Z', page: 'p', type: 'comments:resolve', action: null, data: { replyTo: 'c1' } },
  ]
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n')
  assert.deepEqual(
    migrateLog(file, false).map(m => [m.migration.name, m.changes]),
    [['comment threads → chats', 3]],
  )
  migrateLog(file, true)
  const events = readEvents(file)
  assert.deepEqual(
    events.map(e => [e.id === 'c1' || e.id.startsWith('r') || e.id === 'x1' ? e.id : 'born', e.type, e.data]),
    [
      ['c1', 'comments:new', { quote: 'q', text: 'why?' }],
      ['born', 'chat:new', { chat: 'comment-c1', source: 'comments', about: 'c1' }],
      ['r1', 'chat:message', { chat: 'comment-c1', text: 'because' }],
      ['r2', 'chat:message', { chat: 'comment-c1', text: 'ok' }],
      ['x1', 'comments:resolve', { replyTo: 'c1' }],
    ],
  )
  // who wrote each stays: the agent's reply is still the agent's
  assert.equal(events[2]!.from, 'cli')
  assert.equal(events[2]!.by, 'a')
  assert.deepEqual(migrateLog(file, true), [], 'run again: nothing to do')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrateLog: a plan in markdown, task:plan { id, text }, becomes the plan as data, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-log-'))
  const file = path.join(dir, 'events.ndjson')
  const text = `# Faster tests

Make the browser suite faster.

:::timeline
- [ ] Baseline

  Time the whole suite on main.
- [ ] Setup in-process
  - [ ] Share the host
- [ ] The slowest 15
:::
`
  const plan = (id: string, data: Record<string, unknown>) => ({
    id,
    ts: '2026-01-01T00:00:00.000Z',
    page: 'p',
    type: 'task:plan',
    action: null,
    data,
    from: 'cli',
    by: 'agent-1',
  })
  const lines = [
    plan('m', { id: 'faster', text }),
    plan('d', { id: 'other', title: 'T', steps: ['a'] }), // already data
  ]
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n')
  assert.deepEqual(
    migrateLog(file, false).map(m => [m.migration.name, m.changes]),
    [['task:plan → data', 1]],
  )
  migrateLog(file, true)
  const events = readEvents(file)
  assert.deepEqual(events[0], {
    ...lines[0],
    data: {
      id: 'faster',
      title: 'Faster tests',
      description: 'Make the browser suite faster.',
      steps: ['Baseline', 'Setup in-process', 'Share the host', 'The slowest 15'],
    },
  })
  assert.deepEqual(events[1], lines[1])
  assert.deepEqual(migrateLog(file, true), [], 'run again: nothing to do')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrateLog: the taken and picked marks become received and handled, the rest as it was, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-log-'))
  const file = path.join(dir, 'events.ndjson')
  const lines = [
    { id: 'a', ts: '2026-01-01T00:00:00.000Z', page: 'p', type: 'q', action: 'Go', data: {} },
    { id: 'b', ts: '2026-01-01T00:00:01.000Z', page: 'p', type: 'workpad:taken', action: null, data: { event: 'a' }, from: 'cli', by: 'x' },
    { id: 'c', ts: '2026-01-01T00:00:02.000Z', page: 'p', type: 'workpad:picked', action: null, data: { event: 'a' }, from: 'cli' },
  ]
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n')
  assert.equal(readEvents(file)[1]!.type, 'workpad:taken', 'reading the log changes nothing')
  assert.deepEqual(
    migrateLog(file, false).map(m => [m.migration.name, m.changes]),
    [['taken → received', 2]],
  )
  migrateLog(file, true)
  const events = readEvents(file)
  assert.deepEqual(events[0], lines[0])
  assert.deepEqual(events[1], { ...lines[1], type: 'workpad:received' }, 'only the type changes')
  assert.deepEqual(events[2], { ...lines[2], type: 'workpad:handled' })
  assert.deepEqual(migrateLog(file, true), [], 'run again: nothing to do')
  fs.rmSync(dir, { recursive: true, force: true })
})
