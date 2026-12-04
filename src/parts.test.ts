import { test } from 'node:test'
import assert from 'node:assert/strict'
import { partOfPath, splitPart } from './parts.ts'

test("a path's part: what follows the last /~, the rest its page", () => {
  assert.deepEqual(splitPart('design/round-table/~the-pieces'), { page: 'design/round-table', part: 'the-pieces' })
  assert.deepEqual(splitPart('rt/ab57/~chat:page'), { page: 'rt/ab57', part: 'chat:page' })
  assert.deepEqual(splitPart('x/~form:pick/'), { page: 'x', part: 'form:pick' })
  // the overview's own: a page of no name (it has no parts, the server says so)
  assert.deepEqual(splitPart('~chat:page'), { page: '', part: 'chat:page' })
})

test('no part: a page, a ~ inside a name, the project files and workpad paths', () => {
  assert.equal(splitPart('design/round-table'), null)
  assert.equal(splitPart('notes~old'), null)
  assert.equal(splitPart('a/~b/c'), null)
  assert.equal(splitPart('-/docs/~draft.md'), null)
  assert.equal(splitPart('-/~x'), null)
  assert.equal(splitPart('_/~x'), null)
  assert.equal(splitPart('api/~x'), null)
})

test('the part a browser address names, decoded', () => {
  assert.equal(partOfPath('/design/x/~form:pick'), 'form:pick')
  assert.equal(partOfPath('/rg/develop/x/~chat%3Apage'), 'chat:page')
  assert.equal(partOfPath('/design/x'), null)
})
