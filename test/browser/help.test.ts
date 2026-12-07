// `workpad <command> --help`: every command, built in or a plugin's, says what it takes and does,
// and does nothing else. A wait asked about never hands an answer out. The commands asked about run
// in this process (Project.call): help is all they do, and some forty processes take long.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { project } from './project.ts'
import { BUILTIN_COMMANDS } from '../../src/loader.ts'

test('--help on any command prints its help and runs nothing', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::form{name=q}\n:button[Go]\n:::\n' } })
  t.after(() => proj.close())
  // an answer from the reader, waiting to be received
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id: 'a1', ts: new Date().toISOString(), page: 'p', type: 'q', action: 'Go', data: {} }) + '\n',
  )
  const help = async (...args: string[]) => {
    const r = await proj.call(...args)
    assert.equal(r.status, 0, r.stderr)
    return r.stdout
  }

  for (const name of BUILTIN_COMMANDS) {
    if (name === 'help') continue
    assert.match(await help(name, '--help'), new RegExp(`^usage: workpad ${name}\\b`), name)
  }
  assert.match(await help('listen', '--page', 'p', '-h'), /^usage: workpad listen/)
  assert.ok(!proj.events().some(e => e.type === 'workpad:handled'), 'nothing received: the answer still waits')

  // a plugin's command, and all of a plugin's commands
  assert.match(await help('chat', 'prune', '--help'), /^usage: workpad chat prune <page\|file> <chat>/)
  assert.match(await help('chat', '--help'), /workpad chat prune/)
  // as `help <command>`
  assert.match(await help('help', 'prune'), /^usage: workpad prune/)
  assert.match(await help('help', 'chat', 'prune'), /^usage: workpad chat prune/)
})

test('--version prints the version that runs, and nothing else, also outside a project', () => {
  const cli = new URL('../../bin/workpad.ts', import.meta.url).pathname
  const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  for (const flag of ['--version', '-v']) {
    const out = spawnSync(process.execPath, [cli, flag], {
      cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'wp-version-')),
      encoding: 'utf8',
    })
    assert.equal(out.status, 0)
    assert.equal(out.stdout, `${version}\n`)
  }
})
