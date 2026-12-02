// The "new" marker's regressions, each a case the fuzz test (new-marker-fuzz.test.ts) found, held
// to the same checks (the probe in new-marker.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runBoard, runPage, type Block } from './new-marker.ts'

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

test('new marker: an item in a card of a second column has its bar in its card, not over the first', { timeout: 60000 }, async () => {
  const start: Block[] = [
    {
      k: 'grid',
      cols: 2,
      cards: [
        { form: false, title: 'One', body: 'Body one.', list: ['one a', 'one b'] },
        { form: true, title: 'Two', body: 'Body two.', list: ['two a', 'two b'] },
      ],
    },
  ]
  // the second card's second item, then the first card's
  const edits = [
    { op: 'card-list-edit', a: 1, b: 1, text: 'two b, changed' },
    { op: 'card-list-edit', a: 0, b: 1, text: 'one b, changed' },
  ]
  assert.deepEqual(problems(await runPage(edits, start)), [])
})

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

test('new marker: an item added that a list further down also has is marked', { timeout: 60000 }, async () => {
  const start: Block[] = [
    { k: 'list', items: ['above'] },
    { k: 'p', text: 'Between.' },
    { k: 'list', items: ['shared'] },
  ]
  // "shared" into the first list: one more of it than before, though the list below, unchanged, has it
  assert.deepEqual(problems(await runPage([{ op: 'list-insert', a: 0, b: 1, text: 'shared' }], start)), [])
})

test('new marker: a marked item reused by the update for other content does not take its mark along', { timeout: 60000 }, async () => {
  const start: Block[] = [
    { k: 'grid', cols: 2, cards: [{ form: true, title: 'A', body: 'Form a.', list: ['a1', 'a2'] }] },
    { k: 'grid', cols: 2, cards: [{ form: true, title: 'B', body: 'Form b.', list: ['b1', 'b2'] }] },
  ]
  const edits = [
    // an item of form B changed: marked
    { op: 'card-list-edit', a: 1, b: 1, text: 'b2, changed' },
    // a form card put first: the forms are named by place (f1, f2, ...), so B's name is now A's and
    // the update moves B's element, mark and all, to A's place, patched into A's content
    { op: 'card-insert', a: 0, b: 0, text: 'New' },
  ]
  assert.deepEqual(problems(await runPage(edits, start)), [])
})

test('new marker: items of a list only reordered or removed mark nothing', { timeout: 60000 }, async () => {
  const start: Block[] = [
    { k: 'p', text: 'A paragraph.' },
    { k: 'list', items: ['one', 'two', 'three'] },
  ]
  const edits = [
    { op: 'list-swap', a: 0, b: 0, text: '' },
    { op: 'list-remove', a: 0, b: 2, text: '' },
  ]
  assert.deepEqual(problems(await runPage(edits, start)), [])
})
