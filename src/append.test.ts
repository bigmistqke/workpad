// `workpad append` and `workpad edit` taking an event's data from a file or standard input, and a
// chat reply's markdown as its text, so none of it passes through the shell's quoting.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))

/** A project in a temporary folder, and the command line run in it. */
function project() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-append-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-append-home-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_AGENT: 'tester' }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  const run = (args: string[], input?: string) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env, input })
  const close = () => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(home, { recursive: true, force: true })
  }
  /** The event a command named by its id (`appended <id>`), as the log has it. */
  const logged = (stdout: string) => {
    const id = stdout.trim().split(' ').at(-1)
    const events = fs.readFileSync(path.join(dir, '.workpad', 'events.ndjson'), 'utf8').trim().split('\n')
    return events.map(l => JSON.parse(l)).find(e => e.id === id)
  }
  return { dir, run, close, logged, file: path.join(dir, '.workpad', 'pages', 'plan.md') }
}

test("workpad append: the data from a file or stdin, a chat reply's text from a file", () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, '# Plan\n')
    const text = 'It\'s `done` — "quoted", $HOME and a\nsecond line.\n'
    const json = path.join(p.dir, 'reply.json')
    fs.writeFileSync(json, JSON.stringify({ chat: 'page', text }))
    const fromFile = p.run(['append', '--page', 'plan', '--type', 'chat:message', '--file', json])
    assert.equal(fromFile.status, 0, fromFile.stderr)
    // only its id comes back: the agent just wrote the rest
    assert.match(fromFile.stdout, /^appended [\w-]+\n$/)
    assert.deepEqual(p.logged(fromFile.stdout).data, { chat: 'page', text })

    const fromStdin = p.run(
      ['append', '--page', 'plan', '--type', 'chat:message', '--file', '-'],
      JSON.stringify({ chat: 'page', text }),
    )
    assert.equal(fromStdin.status, 0, fromStdin.stderr)
    assert.deepEqual(p.logged(fromStdin.stdout).data, { chat: 'page', text })

    const md = path.join(p.dir, 'reply.md')
    fs.writeFileSync(md, text)
    const textFile = p.run([
      'append',
      '--page',
      'plan',
      '--type',
      'chat:message',
      '--data',
      '{"chat":"page"}',
      '--text-file',
      md,
    ])
    assert.equal(textFile.status, 0, textFile.stderr)
    assert.deepEqual(p.logged(textFile.stdout).data, { chat: 'page', text: text.trimEnd() })

    const textStdin = p.run(
      ['append', '--page', 'plan', '--type', 'chat:message', '--data', '{"chat":"page"}', '--text-file', '-'],
      text,
    )
    assert.equal(textStdin.status, 0, textStdin.stderr)
    const appended = p.logged(textStdin.stdout)
    assert.deepEqual(appended.data, { chat: 'page', text: text.trimEnd() })

    // edit takes it the same way
    const edited = p.run(['edit', appended.id, '--text-file', '-'], 'Reworked.\n')
    assert.equal(edited.status, 0, edited.stderr)
    assert.equal(edited.stdout, `edited ${appended.id}\n`)
    assert.deepEqual(p.logged(edited.stdout).data, { chat: 'page', text: 'Reworked.' })

    const both = p.run(['append', '--page', 'plan', '--type', 'x', '--data', '{}', '--file', json])
    assert.equal(both.status, 1)
    assert.match(both.stderr, /--data or --file, not both/)
    const bad = p.run(['append', '--page', 'plan', '--type', 'x', '--file', md])
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /must be JSON/)
  } finally {
    p.close()
  }
})
