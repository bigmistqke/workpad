import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findProjectDir, linkedWorktree, noProject, pageId, project as projectAt, resolveProject } from './config.ts'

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

test('-C wins over WORKPAD_PROJECT, which wins over the current folder; each finds its project upward', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-resolve-')))
  const [a, b, c] = ['a', 'b', 'c'].map(n => path.join(tmp, n)) as [string, string, string]
  for (const p of [a, b, c]) fs.mkdirSync(path.join(p, '.workpad', 'pages'), { recursive: true })
  fs.mkdirSync(path.join(b, 'src', 'deep'), { recursive: true })
  assert.deepEqual(resolveProject({ cwd: a, env: {} }), { folder: a, via: null, dir: a })
  assert.deepEqual(resolveProject({ cwd: a, env: { WORKPAD_PROJECT: c } }), {
    folder: c,
    via: 'WORKPAD_PROJECT',
    dir: c,
  })
  // relative to the current folder, and up to the nearest .workpad/
  assert.deepEqual(resolveProject({ cwd: a, env: { WORKPAD_PROJECT: c }, flag: '../b/src/deep' }), {
    folder: path.join(b, 'src', 'deep'),
    via: '-C',
    dir: b,
  })
  // an empty variable is no variable
  assert.equal(resolveProject({ cwd: a, env: { WORKPAD_PROJECT: '' } }).dir, a)
})

test('-C and WORKPAD_PROJECT: a folder that is not there is an error naming it; one outside any project finds none', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-resolve-')))
  const none = path.join(tmp, 'none')
  assert.throws(() => resolveProject({ cwd: tmp, env: {}, flag: 'none' }), {
    message: `-C none: no such folder (${none})`,
  })
  assert.throws(() => resolveProject({ cwd: tmp, env: { WORKPAD_PROJECT: none } }), {
    message: `WORKPAD_PROJECT=${none}: no such folder (${none})`,
  })
  fs.writeFileSync(path.join(tmp, 'file'), '')
  assert.throws(() => resolveProject({ cwd: tmp, env: {}, flag: 'file' }), /^Error: -C file: not a folder/)
  assert.throws(() => resolveProject({ cwd: tmp, env: {}, flag: '' }), { message: '-C needs a folder' })
  // the folder is there, the project isn't (unless the temporary folder sits in one)
  const plain = path.join(tmp, 'plain')
  fs.mkdirSync(plain)
  const found = resolveProject({ cwd: tmp, env: {}, flag: 'plain' })
  assert.equal(found.folder, plain)
  if (!findProjectDir(tmp)) assert.equal(found.dir, null)
  assert.equal(noProject(plain, '-C'), `not inside a project (no .workpad/ folder in ${plain} (from -C) or above it)`)
})

test('-C into a linked worktree follows the worktree rule: its main checkout’s board', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-resolve-')))
  const main = path.join(tmp, 'main')
  const wt = path.join(tmp, 'wt')
  fs.mkdirSync(path.join(main, '.git', 'worktrees', 'wt'), { recursive: true })
  fs.writeFileSync(path.join(main, '.git', 'worktrees', 'wt', 'commondir'), '../..\n')
  fs.mkdirSync(path.join(main, '.workpad', 'pages'), { recursive: true })
  fs.mkdirSync(wt)
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'wt')}\n`)
  assert.equal(resolveProject({ cwd: tmp, env: {}, flag: 'wt' }).dir, main)
})

test('pageId refuses a name that climbs out of the pages folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-pageid-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  try {
    const proj = projectAt(dir)
    assert.throws(() => pageId(proj, 'a/../../x'), /\.\./)
    assert.throws(() => pageId(proj, '../outside.md', dir), /\.\./)
    assert.equal(pageId(proj, 'design/plan'), 'design/plan')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
