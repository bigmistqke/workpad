// The "new" marker's regressions, each a case the fuzz test (new-marker-fuzz.test.ts) found, held
// to the same checks (the probe in new-marker.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runPage, type Block } from './new-marker.ts'

const problems = (r: { problems: string[] } | null) => r?.problems ?? []

test('new marker: a changed block and a changed item get their bar in place, not sliding out to it', { timeout: 60000 }, async () => {
  const start: Block[] = [
    { k: 'p', text: 'A paragraph.' },
    { k: 'list', items: ['one', 'two'] },
  ]
  assert.deepEqual(
    problems(
      await runPage(
        [
          { op: 'edit-text', a: 0, b: 0, text: 'A changed paragraph' },
          { op: 'list-edit', a: 0, b: 1, text: 'two, changed' },
        ],
        start,
      ),
    ),
    [],
  )
})
