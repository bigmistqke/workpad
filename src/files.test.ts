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
