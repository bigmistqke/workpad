// The "new" marker's regressions (on the overview), each a case the fuzz test (new-marker-fuzz.test.ts) found, held
// to the same checks (the probe in new-marker.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runBoard } from './new-marker.ts'

const problems = (r: { problems: string[] } | null) => r?.problems ?? []

test('new marker: on the overview, a card added has its bar in its column, not over the columns before', { timeout: 60000 }, async () => {
  // a page added to project two: a card in Active, the second column; in the project view, in two's
  const edits = [{ op: 'add', project: 1, page: 0, text: 'Added' }]
  assert.deepEqual(problems(await runBoard(edits)), [])
  assert.deepEqual(problems(await runBoard(edits, 'project')), [])
})

test('new marker: on the overview, a card only moving to another column marks nothing', { timeout: 60000 }, async () => {
  // page one/a, changed just now, aged: from Active to Quiet; then removed
  const edits = [
    { op: 'age', project: 0, page: 0, text: '' },
    { op: 'remove', project: 0, page: 0, text: '' },
  ]
  assert.deepEqual(problems(await runBoard(edits)), [])
  assert.deepEqual(problems(await runBoard(edits, 'project')), [])
})

// a page's card shows when it was updated: older by itself as time passes (here its file made
// older), which is nothing new; written again, it is
test('new marker: on the overview, a page that only aged is not marked', { timeout: 60000 }, async () => {
  const edits = [{ op: 'age', project: 0, page: 0, text: '' }]
  assert.deepEqual(problems(await runBoard(edits)), [])
  assert.deepEqual(problems(await runBoard(edits, 'project')), [])
})

test('new marker: on the overview, a page written again is marked', { timeout: 60000 }, async () => {
  const edits = [{ op: 'touch', project: 0, page: 1, text: '' }]
  assert.deepEqual(problems(await runBoard(edits)), [])
  assert.deepEqual(problems(await runBoard(edits, 'project')), [])
})
