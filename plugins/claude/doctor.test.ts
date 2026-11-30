// `whiteboard claude doctor`'s settings check: where the server is approved or disabled, a git
// worktree's main checkout included; and the expansion of a .mcp.json command.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { approvals, expand, mainCheckout } from './doctor.ts'

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-doctor-')))
const write = (file: string, value: object) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value))
}
const marks = (lines: { mark: string }[]) => lines.map(l => l.mark)

test('approvals: approved nowhere, enabled, disabled in any scope', () => {
  const dir = tmp()
  const home = tmp()
  // nothing says: Claude Code will ask, and an Esc disables it
  let lines = approvals(dir, home)
  assert.deepEqual(marks(lines), ['fail'])
  assert.match(lines[0].text, /approved nowhere/)

  write(path.join(dir, '.claude', 'settings.local.json'), { enabledMcpjsonServers: ['whiteboard'] })
  lines = approvals(dir, home)
  assert.deepEqual(marks(lines), ['ok'])

  // the user's ~/.claude.json, under the project: disabled there wins, and says where
  write(path.join(home, '.claude.json'), { projects: { [dir]: { disabledMcpjsonServers: ['whiteboard'] } } })
  lines = approvals(dir, home)
  assert.deepEqual(marks(lines), ['fail'])
  assert.ok(lines[0].text.includes(path.join(home, '.claude.json')))

  // another project's entry says nothing of this one
  write(path.join(home, '.claude.json'), { projects: { '/elsewhere': { disabledMcpjsonServers: ['whiteboard'] } } })
  assert.deepEqual(marks(approvals(dir, home)), ['ok'])

  // a file that doesn't parse is said, not taken for empty
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{ nope')
  assert.deepEqual(marks(approvals(dir, home)), ['skip', 'ok'])
})

test('approvals: a worktree without its own settings.local.json reads the main checkout’s', () => {
  const main = tmp()
  const home = tmp()
  const git = (...args: string[]) => execFileSync('git', ['-C', main, ...args], { stdio: 'pipe' })
  git('init', '-q')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'start')
  const worktree = path.join(tmp(), 'wt')
  git('worktree', 'add', '-q', worktree)
  assert.equal(mainCheckout(worktree), main)
  assert.equal(mainCheckout(main), null, 'the main checkout is no worktree')

  // the rejection Claude Code wrote to the main checkout's file, seen from the worktree
  write(path.join(main, '.claude', 'settings.local.json'), { disabledMcpjsonServers: ['whiteboard'] })
  write(path.join(worktree, '.claude', 'settings.json'), { enabledMcpjsonServers: ['whiteboard'] })
  const lines = approvals(worktree, home)
  assert.deepEqual(marks(lines), ['fail'])
  assert.ok(lines[0].text.includes(path.join(main, '.claude', 'settings.local.json')))

  // with its own settings.local.json, the main checkout's is not the worktree's
  write(path.join(worktree, '.claude', 'settings.local.json'), {})
  assert.deepEqual(marks(approvals(worktree, home)), ['ok'])
})

test('expand: $VAR and ${VAR} as Claude Code expands a .mcp.json command', () => {
  const env = { CLAUDE_PROJECT_DIR: '/p', X: 'x' }
  assert.equal(expand('$CLAUDE_PROJECT_DIR/tools/ra', env), '/p/tools/ra')
  assert.equal(expand('${X}-$X-$MISSING.', env), 'x-x-.')
})
