import { test } from 'node:test'
import assert from 'node:assert/strict'
import { follows, RUN_GAP } from './runs.ts'

const t0 = Date.UTC(2026, 11, 3, 13, 14)

test('the same author again, soon after: the same run', () => {
  assert.equal(follows({ from: 'you', at: t0 }, { from: 'you', at: t0 + 30_000 }), true)
  assert.equal(follows({ from: 'you', at: t0 }, { from: 'you', at: t0 + RUN_GAP }), true)
})

test('the first message, or another author: a new run', () => {
  assert.equal(follows(undefined, { from: 'you', at: t0 }), false)
  assert.equal(follows({ from: 'agent', at: t0 }, { from: 'you', at: t0 + 1000 }), false)
})

test('more than five minutes after the one before: a new run, its time shown again', () => {
  assert.equal(follows({ from: 'you', at: t0 }, { from: 'you', at: t0 + RUN_GAP + 1 }), false)
})

test('one still being sent counts as written now', () => {
  assert.equal(follows({ from: 'you', at: t0 }, { from: 'you' }, t0 + 60_000), true)
  assert.equal(follows({ from: 'you', at: t0 }, { from: 'you' }, t0 + RUN_GAP + 60_000), false)
  assert.equal(follows({ from: 'you' }, { from: 'you' }, t0), true)
})
