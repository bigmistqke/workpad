// A write to a project's log refused when a newer workpad migrated the project than this code reaches.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { padsFolder } from '../test/fixture.ts'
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

const BIN = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))

/** A project up to date, and a long-running command spawned in it that looks at the record often. */
function running(args: string[]) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-guard-run-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-guard-home-'))
  const wp = path.join(padsFolder(dir), '..')
  fs.writeFileSync(path.join(wp, 'pads', 'plan.md'), '# Plan\n')
  fs.writeFileSync(path.join(wp, 'config.ts'), "import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n")
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_TIMERS: 'versionsCheck=50' }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  delete env.WORKPAD_AGENT
  const child = spawn(process.execPath, [BIN, ...args], { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', d => (stdout += d))
  child.stderr.on('data', d => (stderr += d))
  const ended = new Promise<number | null>(resolve => child.on('exit', code => resolve(code)))
  const bump = () => {
    const record = JSON.parse(fs.readFileSync(path.join(wp, 'versions.json'), 'utf8'))
    fs.writeFileSync(path.join(wp, 'versions.json'), JSON.stringify({ ...record, workpad: record.workpad + 1 }))
  }
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 50))
    assert.ok(ok(), `not yet; stdout: ${stdout}; stderr: ${stderr}`)
  }
  const close = () => {
    child.kill()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
  return { wp, child, ended, bump, until, close, out: () => ({ stdout, stderr }) }
}

const RESTART = /^workpad: This project was migrated by a newer workpad \(workpad \d+; this process's code reaches workpad \d+\): restart this process on the current workpad\.$/m

test('a listen ends, saying why, once the project is migrated past its code', { timeout: 20000 }, async () => {
  const r = running(['listen', '--pad', 'plan', '--agent', 'tester'])
  try {
    // it subscribed: it runs
    await r.until(() => fs.existsSync(path.join(r.wp, 'events.ndjson')))
    r.bump()
    assert.equal(await r.ended, 1)
    assert.match(r.out().stderr, RESTART)
  } finally {
    r.close()
  }
})

test("a claude channel ends, saying why on stderr and in its log, once the project is migrated past its code", { timeout: 20000 }, async () => {
  const r = running(['claude', 'channel'])
  try {
    r.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n')
    await r.until(() => r.out().stdout.includes('"id":1'))
    r.bump()
    assert.equal(await r.ended, 1)
    assert.match(r.out().stderr, RESTART)
    const log = fs.readFileSync(path.join(r.wp, 'claude', 'channel.log'), 'utf8')
    assert.match(log, /stopped: This project was migrated by a newer workpad .*restart this process on the current workpad\./)
  } finally {
    r.close()
  }
})
