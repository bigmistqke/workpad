/** Tests of the browser pool's dealing of files to lanes, and of the first failure it names for a flaky file. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deal, firstFailure } from './browser-pool.ts'

test('with no times known, the files spread over the lanes instead of all going to the first', () => {
  const files = ['a', 'b', 'c', 'd', 'e', 'f'].map(f => `test/browser/${f}.test.ts`)
  const lanes = deal(files, 3, {})
  assert.equal(lanes.length, 3)
  assert.deepEqual(
    lanes.map(l => l.length),
    [2, 2, 2],
  )
})

test('with times known, the slowest first, each to the lane with the least so far', () => {
  assert.deepEqual(deal(['a', 'b', 'c'], 2, { a: 10, b: 30, c: 15 }), [['b'], ['c', 'a']])
})

test('the first failure of a file: the first failing test and its message, without the stack', () => {
  const output = [
    '✔ fine (2ms)',
    '✖ broken (5ms)',
    '',
    '✖ failing tests:',
    '',
    'test at test/browser/x.test.ts:3:1',
    '✖ broken (5ms)',
    "  Error: timed out waiting for: the other page's tick",
    '      at waitUntil (file:///x/project.ts:794:13)',
    'test at test/browser/x.test.ts:9:1',
    '✖ also broken (1ms)',
  ].join('\n')
  assert.equal(firstFailure(output), "✖ broken (5ms)\n  Error: timed out waiting for: the other page's tick")
  assert.equal(firstFailure('✔ fine'), undefined)
})
