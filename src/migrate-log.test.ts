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
