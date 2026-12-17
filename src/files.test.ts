import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileFilter } from './files.ts'

test('files: by default all but node_modules and .git, at any depth', () => {
  const f = fileFilter(true)
  assert.equal(f.shows('README.md'), true)
  assert.equal(f.shows('src/a.ts'), true)
  assert.equal(f.shows('node_modules/x/index.js'), false)
  assert.equal(f.shows('packages/app/node_modules/x/index.js'), false)
  assert.equal(f.mayHold('.git'), false)
  assert.equal(f.mayHold('packages/app'), true)
})

test('files: exclude leaves more out, a folder with what is in it', () => {
  const f = fileFilter({ exclude: ['dist', '**/*.log'] })
  assert.equal(f.shows('dist/app.js'), false)
  assert.equal(f.mayHold('dist'), false)
  assert.equal(f.shows('logs/run.log'), false)
  assert.equal(f.shows('src/a.ts'), true)
  assert.equal(f.shows('node_modules/x'), false, 'node_modules stays out')
})

test('files: left out under a folder whose name starts with a dot too', () => {
  // worktrees kept in .claude/worktrees: an install there is not a change to the project
  const f = fileFilter(true)
  assert.equal(f.shows('.claude/worktrees/x/node_modules/a.js'), false)
  assert.equal(f.shows('.claude/worktrees/x/.git/index'), false)
  assert.equal(f.shows('.claude/worktrees/x/packages/y/node_modules/z.js'), false)
  assert.equal(f.mayHold('.claude/worktrees/x/node_modules'), false)
  assert.equal(f.shows('.claude/worktrees/x/src/a.ts'), true)
  const g = fileFilter({ exclude: ['**/dist', '**/*.log'] })
  assert.equal(g.shows('.claude/worktrees/x/dist/app.js'), false)
  assert.equal(g.shows('.cache/run.log'), false)
  assert.equal(g.shows('.claude/notes.md'), true)
})

test('files: include shows only what it names; the folders on the way are walked, not shown', () => {
  const f = fileFilter({ include: ['docs/adr/**', '*.md'] })
  assert.equal(f.shows('README.md'), true)
  assert.equal(f.shows('docs/adr/0001.md'), true)
  assert.equal(f.shows('docs/guide.md'), false)
  assert.equal(f.shows('src/a.ts'), false)
  assert.equal(f.mayHold('docs'), true, 'on the way to docs/adr')
  assert.equal(f.mayHold('docs/adr'), true)
  assert.equal(f.mayHold('src'), false)
  // a glob with a wildcard folder can match anywhere
  assert.equal(fileFilter({ include: ['**/*.md'] }).mayHold('src/deep'), true)
})

test("files: a setting's key tells whether a new one changes anything", () => {
  assert.equal(fileFilter(true).key, fileFilter(undefined).key)
  assert.notEqual(fileFilter({ exclude: ['dist'] }).key, fileFilter(true).key)
})

test("files: workpad's own state is never shown, its pages are", () => {
  for (const f of [fileFilter(), fileFilter({ include: ['**'] })]) {
    assert.equal(f.shows('.workpad/token'), false)
    assert.equal(f.shows('.workpad/events.ndjson'), false)
    assert.equal(f.shows('.workpad/assets/chat/3f9a.png'), false)
    assert.equal(f.shows('sub/.workpad/token'), false)
    assert.equal(f.shows('.workpad/pages/a.png'), true)
    assert.equal(f.mayHold('.workpad'), true)
    assert.equal(f.mayHold('.workpad/claude'), false)
  }
})

test('files: credentials are never shown, at any depth, whatever the config includes', () => {
  const secrets = [
    '.env',
    '.env.local',
    'apps/web/.env.production',
    '.npmrc',
    '.pypirc',
    '.netrc',
    'certs/server.pem',
    'certs/server.key',
    'id_rsa',
    'keys/id_rsa.pub',
    '.ssh/id_ed25519',
    '.git/config',
  ]
  for (const f of [fileFilter(true), fileFilter({ include: ['**'] }), fileFilter({ include: ['.env', 'certs/**', '**/.npmrc'] })])
    for (const rel of secrets) assert.equal(f.shows(rel), false, rel)
  // names that only look alike are files like any
  const f = fileFilter(true)
  for (const rel of ['env.ts', '.envrc.example', 'src/keyboard.ts', 'docs/.environment.md', 'pem.md'])
    assert.equal(f.shows(rel), true, rel)
})
