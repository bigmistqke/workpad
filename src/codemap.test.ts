/** Every source file has a one-line header, and CODEMAP.md is generated from them. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { problems } from '../scripts/codemap.ts'

test('every source file has a header and CODEMAP.md is up to date', () => {
  assert.deepEqual(problems(), [])
})
