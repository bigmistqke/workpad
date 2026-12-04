import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findProjectDir, linkedWorktree } from './config.ts'

test('a linked git worktree uses its main checkout’s board, unless its .workpad/ has pages of its own', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-worktree-')))
  const main = path.join(tmp, 'main')
  const wt = path.join(tmp, 'wt')
  // what `git worktree add` leaves: a .git file in the worktree, its folder in the main .git
  fs.mkdirSync(path.join(main, '.git', 'worktrees', 'wt'), { recursive: true })
  fs.writeFileSync(path.join(main, '.git', 'worktrees', 'wt', 'commondir'), '../..\n')
  fs.mkdirSync(path.join(main, '.workpad', 'pages'), { recursive: true })
  fs.mkdirSync(path.join(wt, 'src'), { recursive: true })
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'wt')}\n`)
  assert.deepEqual(linkedWorktree(path.join(wt, 'src')), { root: wt, main })
  assert.equal(linkedWorktree(main), null, 'a main checkout')
  // no .workpad/ in the worktree
  assert.equal(findProjectDir(path.join(wt, 'src')), main)
  // the config git checked out, no pages folder: still the main's board
  fs.mkdirSync(path.join(wt, '.workpad'))
  fs.writeFileSync(path.join(wt, '.workpad', 'config.ts'), 'export default {}\n')
  assert.equal(findProjectDir(path.join(wt, 'src')), main)
  // a pages folder of its own: its own board
  fs.mkdirSync(path.join(wt, '.workpad', 'pages'))
  assert.equal(findProjectDir(path.join(wt, 'src')), wt)
  // a main checkout without .workpad/: the worktree's own
  fs.rmSync(path.join(wt, '.workpad', 'pages'), { recursive: true })
  fs.rmSync(path.join(main, '.workpad'), { recursive: true })
  assert.equal(findProjectDir(path.join(wt, 'src')), wt)
})
