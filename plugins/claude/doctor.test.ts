// `workpad claude doctor`'s settings check: where the server is approved or disabled, a git
// worktree's main checkout included; read from the folder Claude Code runs in when the pages are
// another's; and the expansion of a .mcp.json command.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { approvals, channelChecks, expand, mainCheckout } from './doctor.ts'
import { claudeFolder } from './session.ts'

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-doctor-')))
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

  write(path.join(dir, '.claude', 'settings.local.json'), { enabledMcpjsonServers: ['workpad'] })
  lines = approvals(dir, home)
  assert.deepEqual(marks(lines), ['ok'])

  // the user's ~/.claude.json, under the project: disabled there wins, and says where
  write(path.join(home, '.claude.json'), { projects: { [dir]: { disabledMcpjsonServers: ['workpad'] } } })
  lines = approvals(dir, home)
  assert.deepEqual(marks(lines), ['fail'])
  assert.ok(lines[0].text.includes(path.join(home, '.claude.json')))

  // another project's entry says nothing of this one
  write(path.join(home, '.claude.json'), { projects: { '/elsewhere': { disabledMcpjsonServers: ['workpad'] } } })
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
  write(path.join(main, '.claude', 'settings.local.json'), { disabledMcpjsonServers: ['workpad'] })
  write(path.join(worktree, '.claude', 'settings.json'), { enabledMcpjsonServers: ['workpad'] })
  const lines = approvals(worktree, home)
  assert.deepEqual(marks(lines), ['fail'])
  assert.ok(lines[0].text.includes(path.join(main, '.claude', 'settings.local.json')))

  // with its own settings.local.json, the main checkout's is not the worktree's
  write(path.join(worktree, '.claude', 'settings.local.json'), {})
  assert.deepEqual(marks(approvals(worktree, home)), ['ok'])
})

test('a session whose pages are another folder’s: .mcp.json and the approval are read where Claude runs', async () => {
  // the pages in a job's folder, Claude Code in a worktree (CLAUDE_PROJECT_DIR) that has the channel and approves it
  const pages = tmp()
  fs.mkdirSync(path.join(pages, '.workpad', 'pages'), { recursive: true })
  const claude = tmp()
  const home = tmp()
  // a channel that answers initialize, run as Claude Code runs it: in its folder, ${CLAUDE_PROJECT_DIR:-.} expanded
  fs.writeFileSync(
    path.join(claude, 'channel.mjs'),
    `process.stdin.once('data', () => console.log(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'workpad' } } })))`,
  )
  write(path.join(claude, '.mcp.json'), { mcpServers: { workpad: { command: process.execPath, args: ['${CLAUDE_PROJECT_DIR:-.}/channel.mjs'] } } })
  write(path.join(claude, '.claude', 'settings.json'), { enabledMcpjsonServers: ['workpad'] })

  const folder = claudeFolder(pages, { CLAUDE_PROJECT_DIR: claude })
  assert.equal(folder.dir, claude)
  const lines = await channelChecks(pages, folder, home)
  assert.deepEqual(marks(lines), ['skip', 'ok', 'ok'], JSON.stringify(lines, null, 2))
  assert.equal(lines[0].text.startsWith(`pages: ${pages}; Claude's project: ${claude}`), true, lines[0].text)
  assert.ok(lines[1].text.includes(path.join(claude, '.mcp.json')))
  assert.ok(lines[2].text.includes(path.join(claude, '.claude', 'settings.json')))

  // without them there, each fix points at Claude's folder, not the pages'
  fs.rmSync(path.join(claude, '.mcp.json'))
  fs.rmSync(path.join(claude, '.claude'), { recursive: true })
  const failing = await channelChecks(pages, folder, home)
  assert.deepEqual(marks(failing), ['skip', 'fail', 'fail'])
  assert.equal(failing[1].fix, `workpad claude install --claude-dir ${claude}`)
  assert.ok(failing[2].fix?.includes(path.join(claude, '.claude', 'settings.local.json')))
  assert.ok(!failing.some(l => `${l.text} ${l.fix}`.includes(`${pages}/`)), 'no file of the pages’ folder is named')
})

test('expand: $VAR, ${VAR} and ${VAR:-default} as Claude Code expands a .mcp.json command', () => {
  const env = { CLAUDE_PROJECT_DIR: '/p', X: 'x' }
  assert.equal(expand('$CLAUDE_PROJECT_DIR/tools/ra', env), '/p/tools/ra')
  assert.equal(expand('${X}-$X-$MISSING.', env), 'x-x-.')
  // the default, when the variable is unset or empty
  assert.equal(expand('${CLAUDE_PROJECT_DIR:-.}/tools/ra/bin/ra', env), '/p/tools/ra/bin/ra')
  assert.equal(expand('${MISSING:-.}/tools/ra', env), './tools/ra')
  assert.equal(expand('${EMPTY:-fallback}', { EMPTY: '' }), 'fallback')
  assert.equal(expand('${MISSING:-}x', env), 'x')
})
