// The "new" marker's regressions (page blocks and lists), each a case the fuzz test (new-marker-fuzz.test.ts) found, held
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

test('new marker: a paragraph changed and not seen keeps its mark when a heading moves past it', { timeout: 60000 }, async () => {
  // fuzz seed 775485, 480px wide: the move morphs the paragraph's content into an element that
  // showed it already, in a block the update counts as unchanged
  const edits = [
    { op: 'insert-block', a: 763, b: 742, text: 'alpha 7', kind: 'p' },
    { op: 'insert-block', a: 310, b: 175, text: 'lima 9', kind: 'grid' },
    { op: 'edit-text', a: 404, b: 428, text: 'echo 19', kind: 'h' },
    { op: 'move-block', a: 600, b: 300, text: 'delta 20', kind: 'h' },
  ]
  assert.deepEqual(problems(await runPage(edits, undefined, 480)), [])
})
