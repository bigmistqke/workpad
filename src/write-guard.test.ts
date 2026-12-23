// A write to a project's log refused when a newer workpad migrated the project than this code reaches.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { appendEvent, readEvents, rewrite } from './events.ts'
import { migrations } from './migrations.ts'
import { newest } from './steps.ts'
import { isNewerProject, knowSteps, quitWhenNewer } from './write-guard.ts'

const reach = newest(migrations)

function project() {
  const wp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-guard-'))
  const log = path.join(wp, 'events.ndjson')
  const record = (versions: Record<string, number>) => fs.writeFileSync(path.join(wp, 'versions.json'), JSON.stringify(versions))
  return { wp, log, record, close: () => fs.rmSync(wp, { recursive: true, force: true }) }
}

test('a project without a record, or at this code, is written to as before', () => {
  const p = project()
  try {
    appendEvent(p.log, { pad: '', type: 'one' })
    p.record({ workpad: reach })
    appendEvent(p.log, { pad: '', type: 'two' })
    assert.deepEqual(readEvents(p.log).map(e => e.type), ['one', 'two'])
  } finally {
    p.close()
  }
})

test('a project migrated past this code refuses appends and rewrites, saying to restart', () => {
  const p = project()
  try {
    appendEvent(p.log, { pad: '', type: 'one' })
    p.record({ workpad: reach + 1 })
    assert.throws(
      () => appendEvent(p.log, { pad: '', type: 'two' }),
      (err: Error) => {
        assert.ok(isNewerProject(err))
        assert.equal(
          err.message,
          `This project was migrated by a newer workpad (workpad ${reach + 1}; this process's code reaches workpad ${reach}): restart this process on the current workpad.`,
        )
        return true
      },
    )
    assert.throws(() => rewrite(p.log, () => null), isNewerProject)
    assert.deepEqual(readEvents(p.log).map(e => e.type), ['one'], 'nothing written')
    // the record read again once it changed
    p.record({ workpad: reach })
    appendEvent(p.log, { pad: '', type: 'three' })
    assert.deepEqual(readEvents(p.log).map(e => e.type), ['one', 'three'])
  } finally {
    p.close()
  }
})

test("a loaded plugin's steps count; an owner this process doesn't know does not", () => {
  const p = project()
  try {
    knowSteps(p.wp, [{ name: 'chat', migrations: [{ version: 1 }] }, { name: 'plain' }])
    p.record({ workpad: reach, chat: 1, other: 7 })
    appendEvent(p.log, { pad: '', type: 'one' })
    p.record({ workpad: reach, chat: 2, other: 7 })
    assert.throws(() => appendEvent(p.log, { pad: '', type: 'two' }), /\(chat 2; this process's code reaches chat 1\)/)
  } finally {
    p.close()
  }
})

test('a process that runs on quits once, with the reason, when the project turns newer', async () => {
  const p = project()
  const was = process.env.WORKPAD_TIMERS
  process.env.WORKPAD_TIMERS = 'versionsCheck=20'
  try {
    p.record({ workpad: reach })
    const reasons: string[] = []
    const quit = new Promise<void>(resolve => {
      const stop = quitWhenNewer(p.wp, reason => {
        reasons.push(reason)
        stop()
        resolve()
      })
    })
    await new Promise(r => setTimeout(r, 60))
    assert.deepEqual(reasons, [])
    p.record({ workpad: reach + 1 })
    await quit
    await new Promise(r => setTimeout(r, 60))
    assert.equal(reasons.length, 1)
    assert.match(reasons[0]!, /restart this process on the current workpad/)
  } finally {
    if (was === undefined) delete process.env.WORKPAD_TIMERS
    else process.env.WORKPAD_TIMERS = was
    p.close()
  }
})
