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
    [['read → flag', 1]],
  )
  assert.ok(fs.readFileSync(file, 'utf8').includes('workpad:read'), 'a dry run changes nothing')
  migrateLog(file, true)
  const after = readEvents(file)
  assert.deepEqual(after[1], { ...lines[1], type: 'workpad:flag', data: { ids: ['a'], flag: 'seen' } })
  assert.deepEqual(after[0], lines[0])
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
    [['progress → task', 2]],
  )
  migrateLog(file, true)
  assert.deepEqual(readEvents(file), [{ ...lines[0], type: 'task:update' }, { ...lines[1], type: 'task:stale' }, lines[2]])
  assert.deepEqual(migrateLog(file, true), [], 'run again: nothing to do')
  fs.rmSync(dir, { recursive: true, force: true })
})
