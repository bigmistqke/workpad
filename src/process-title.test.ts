/** Tests what a workpad process is called in `ps`: its command first, then its project and pads. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { processTitle } from './cli.ts'

test('a title starts with the command, then the project in brackets and the pads', () => {
  assert.equal(processTitle('serve', [], [], 'workpad'), 'workpad serve [workpad]')
  assert.equal(processTitle('claude', ['channel'], [], 'workpad'), 'workpad claude channel [workpad]')
  assert.equal(
    processTitle('listen', [], ['plan', 'notes'], 'demo'),
    'workpad listen [demo] plan notes',
  )
  // options among a plugin's words are left out, and no project leaves out the brackets
  assert.equal(processTitle('claude', ['hook', '--quiet', 'stop'], []), 'workpad claude hook stop')
})

test('a long title is cut', () => {
  const title = processTitle('listen', [], Array.from({ length: 40 }, (_, i) => `pad-${i}`), 'demo')
  assert.equal(title.length, 120)
  assert.ok(title.endsWith('…'))
})

test('a running workpad command shows its title in ps', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-title-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pads'), { recursive: true })
  const bin = path.join(import.meta.dirname, '..', 'bin', 'workpad.ts')
  // a listen that waits: it runs long enough to be looked at, and is ended below
  const child = spawn(process.execPath, [bin, 'listen', '--wait', '--pad', 'plan', '--timeout', '20'], {
    cwd: dir,
    stdio: 'ignore',
    env: { ...process.env, WORKPAD_PORT: '0' },
  })
  try {
    let seen = ''
    for (let i = 0; i < 50 && !seen.startsWith('workpad listen'); i++) {
      await new Promise(r => setTimeout(r, 100))
      seen = execFileSync('ps', ['-o', 'command=', '-p', String(child.pid)], { encoding: 'utf8' }).trim()
    }
    assert.match(seen, /^workpad listen \[[^\]]+\] plan/)
  } finally {
    child.kill()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
