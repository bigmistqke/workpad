// `workpad -C <host>:<path>` and WORKPAD_PROJECT=<host>:<path>: the command runs on another
// machine's board by that machine's workpad over ssh. A stand-in ssh on PATH ignores the host and
// runs the command it was given with `sh -c` in a home folder of the test's, where a project
// stands for the remote's; a stand-in workpad there runs this checkout's.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hostRun } from '../test/host-run.ts'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-remote-')))
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }))
const bin = path.join(tmp, 'bin')
const home = path.join(tmp, 'home')
/** where the test runs its commands: no project */
const here = path.join(tmp, 'here')
/** a line for each time ssh ran: its host */
const sshLog = path.join(tmp, 'ssh.log')
const pages = path.join(home, 'proj', '.workpad', 'pages')
for (const dir of [bin, pages, here]) fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(pages, 'plan.md'), '# Plan\n')
fs.writeFileSync(
  path.join(bin, 'ssh'),
  `#!/bin/sh
# the options, then the host, then the command as one string
while [ "$1" = -o ]; do shift 2; done
echo "$1" >> ${JSON.stringify(sshLog)}
shift
cd "$HOME" && exec sh -c "$1"
`,
)
// by its full path: a login shell's PATH (/etc/profile) may find another node first
fs.writeFileSync(
  path.join(bin, 'workpad'),
  `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI)} "$@"\n`,
)
fs.chmodSync(path.join(bin, 'ssh'), 0o755)
fs.chmodSync(path.join(bin, 'workpad'), 0o755)

const env: NodeJS.ProcessEnv = {
  ...process.env,
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  HOME: home,
  SHELL: '/bin/sh',
  WORKPAD_HOME: path.join(tmp, 'machine'),
  WORKPAD_AGENT: 'tester',
}
delete env.WORKPAD_PROJECT
delete env.CLAUDE_CODE_SESSION_ID
delete env.OPENCODE_SESSION_ID

const run = (args: string[], input?: string, more: NodeJS.ProcessEnv = {}) =>
  hostRun(args, here, { ...env, ...more }, input)

/** The remote's last event in its log. */
const lastEvent = () =>
  JSON.parse(
    fs
      .readFileSync(path.join(home, 'proj', '.workpad', 'events.ndjson'), 'utf8')
      .trim()
      .split('\n')
      .at(-1)!,
  )

test('a command runs on the remote board, with its output and exit code; its arguments arrive as given', () => {
  const ok = run(['-C', 'mini:proj', 'get', 'plan'])
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(ok.stdout, '# Plan\n')
  const missing = run(['-C', 'mini:~/proj', 'get', 'nope'])
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /no page nope/)
  // a -C after the command too, and quotes, spaces and $ in an argument reach it unchanged
  const data = { text: `it's "quoted", $HOME and a\nsecond line` }
  const appended = run([
    'append',
    '--page',
    'plan',
    '--type',
    'note',
    '--data',
    JSON.stringify(data),
    '-C',
    'mini:proj',
  ])
  assert.equal(appended.status, 0, appended.stderr)
  assert.deepEqual(lastEvent().data, data)
})

test('standard input passes through to the remote command', () => {
  // a process of its own: its standard input is the remote's as it is
  const r = spawnSync(
    process.execPath,
    [CLI, '-C', 'mini:proj', 'append', '--page', 'plan', '--type', 'note', '--file', '-'],
    { cwd: here, env, input: '{"from":"stdin"}', encoding: 'utf8' },
  )
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(lastEvent().data, { from: 'stdin' })
})

test('a file of this machine named with --file goes to the remote as its standard input', () => {
  fs.writeFileSync(path.join(here, 'data.json'), '{"from":"a local file"}')
  const r = run(['-C', 'mini:proj', 'append', '--page', 'plan', '--type', 'note', '--file', 'data.json'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(lastEvent().data, { from: 'a local file' })
  // one standard input: not two files, nor a file and -
  fs.writeFileSync(path.join(here, 'reply.md'), 'hello')
  const two = run([
    '-C',
    'mini:proj',
    'append',
    '--page',
    'plan',
    '--type',
    'note',
    '--file',
    'data.json',
    '--text-file=reply.md',
  ])
  assert.equal(two.status, 1)
  assert.match(two.stderr, /--file data\.json and --text-file reply\.md: only one file/)
  const taken = run([
    '-C',
    'mini:proj',
    'append',
    '--page',
    'plan',
    '--type',
    'note',
    '--file',
    '-',
    '--text-file',
    'reply.md',
  ])
  assert.equal(taken.status, 1)
  assert.match(taken.stderr, /--text-file reply\.md: .* which --file - takes already/)
})

test('WORKPAD_PROJECT=host:path runs the command there', () => {
  const r = run(['get', 'plan'], undefined, { WORKPAD_PROJECT: 'mini:~/proj' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '# Plan\n')
})

test('a local folder with a colon in its name is still local', () => {
  const local = path.join(here, 'local:board')
  fs.mkdirSync(path.join(local, '.workpad', 'pages'), { recursive: true })
  fs.writeFileSync(path.join(local, '.workpad', 'pages', 'here.md'), '# Here\n')
  fs.rmSync(sshLog, { force: true })
  const r = run(['-C', 'local:board', 'get', 'here'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '# Here\n')
  assert.equal(fs.existsSync(sshLog), false, 'ssh did not run')
})
