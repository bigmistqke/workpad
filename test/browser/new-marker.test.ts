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

// a grid's cards are items, as a list's are: what changed in a grid is marked, not the grid
const GRID: Block[] = [
  { k: 'p', text: 'A paragraph.' },
  {
    k: 'grid',
    cols: 3,
    cards: [
      { form: false, title: 'One', body: 'Body one.', list: ['one a', 'one b'] },
      { form: true, title: 'Two', body: 'Body two.', list: [] },
      { form: false, title: 'Three', body: 'Body three.', list: [] },
    ],
  },
]

test('new marker: cards of a grid only reordered mark nothing', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-swap', a: 0, b: 0, text: '' }], GRID)), [])
})

test('new marker: a card put into a grid is marked, not the grid', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-insert', a: 0, b: 1, text: 'Inserted' }], GRID)), [])
})

test('new marker: text edited in a card marks that card, not the grid', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-body', a: 2, b: 0, text: 'Edited body' }], GRID)), [])
})

test('new marker: a form card renamed marks that card, not the grid', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-title', a: 1, b: 0, text: 'Renamed' }], GRID)), [])
})

test('new marker: a card taken out of a grid marks nothing', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-remove', a: 0, b: 1, text: '' }], GRID)), [])
})

test('new marker: an item edited in a card marks the item, not the card', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-list-edit', a: 0, b: 0, text: 'one a, changed' }], GRID)), [])
})

// a new grid's cards each get their bar on their own edge; a new list keeps one bar beside it
test('new marker: a new grid of cards marks each card, not the grid', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'insert-block', a: 0, b: 0, text: 'New', kind: 'grid' }], GRID)), [])
})

test('new marker: a new grid like one further down marks its own cards, not that grid', { timeout: 60000 }, async () => {
  // a grid of three cards above the forms' grid of three: both an empty grid of three columns
  // without their cards; the forms are renamed besides
  const edits = [{ op: 'insert-block', a: 653, b: 381, text: 'New', kind: 'grid' }]
  assert.deepEqual(problems(await runPage(edits, undefined, 900)), [])
})

test('new marker: a new list is marked as a whole', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'insert-block', a: 0, b: 2, text: 'New', kind: 'list' }], GRID)), [])
})

// form cards are named by their place on the page (f1, f2, ...): a form put in, taken out or moved
// renames the forms after it, which the reader does not see
test('new marker: a form card put into one grid marks it alone, not the renamed forms of the next', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-insert', a: 0, b: 0, text: 'Inserted' }])), [])
})

test('new marker: a form card taken out marks nothing, though the forms after it are renamed', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-remove', a: 1, b: 0, text: '' }])), [])
})

test('new marker: a new form card stays marked when a form put in above takes its element', { timeout: 60000 }, async () => {
  const edits = [
    // a form card first in the forms' grid: f1, marked
    { op: 'card-insert', a: 1, b: 0, text: 'Delta' },
    // then one first in the grid above, before the first is seen: it is f1 now, and the update
    // patches the element of form:f1, marked, into it; Delta, f2, goes into another
    { op: 'card-insert', a: 0, b: 0, text: 'Bravo' },
  ]
  // a phone's width: the forms' grid below the fold, so Delta is not seen in between
  assert.deepEqual(problems(await runPage(edits, undefined, 480)), [])
})

test('new marker: a form put into the grid above does not turn the forms grid into a quiet island', { timeout: 60000 }, async () => {
  // the fuzz test's seed 820289, 480px: a form card first in the first grid renames the forms
  // below, and the update patched the page's island (a chat's) into the forms' grid, which kept its
  // island attributes: quiet, its forms gone and unjudged; a paragraph copied above brought them
  // back, as news
  const edits = [
    { op: 'card-insert', a: 772, b: 558, text: 'bravo 5', kind: 'list' },
    { op: 'block-dup', a: 997, b: 707, text: 'lima 11', kind: 'h' },
  ]
  assert.deepEqual(problems(await runPage(edits, undefined, 480)), [])
})

test('new marker: a marked copy of a card edited leaves its seen original unmarked', { timeout: 60000 }, async () => {
  // the fuzz test's seed 16, 480px: the grid of cards copied (its cards marked), then the copy's
  // "Card two" edited: the mark goes with the edit, and the original, seen, stays unmarked
  const edits = [
    { op: 'card-dup', a: 144, b: 752, text: 'echo 1', kind: 'p' },
    { op: 'insert-block', a: 937, b: 513, text: 'bravo 2', kind: 'grid' },
    { op: 'card-insert', a: 549, b: 664, text: 'tango 8', kind: 'p' },
    { op: 'remove-block', a: 291, b: 496, text: 'delta 12', kind: 'list' },
    { op: 'block-dup', a: 207, b: 177, text: 'echo 13', kind: 'h' },
    { op: 'card-body', a: 401, b: 445, text: 'zulu 14', kind: 'list' },
  ]
  assert.deepEqual(problems(await runPage(edits, undefined, 480)), [])
})

test('new marker: a mark that follows its content counts a copy seen, its mark fading, as seen', { timeout: 60000 }, async () => {
  // the fuzz test's seed 31, 900px: copies of "Card one", some marked and unseen, one seen with its
  // mark fading; then an update replaces the marked copies' elements: one mark goes back on a copy
  const edits = [
    { op: 'card-title', a: 835, b: 749, text: 'alpha 1', kind: 'p' },
    { op: 'list-edit', a: 75, b: 931, text: 'tango 2', kind: 'list' },
    { op: 'list-remove', a: 730, b: 572, text: 'echo 3', kind: 'list' },
    { op: 'insert-block', a: 713, b: 760, text: 'tango 4', kind: 'p' },
    { op: 'card-list-edit', a: 833, b: 772, text: 'tango 5', kind: 'grid' },
    { op: 'card-dup', a: 634, b: 34, text: 'bravo 6', kind: 'h' },
    { op: 'card-title', a: 278, b: 277, text: 'oscar 7', kind: 'list' },
    { op: 'block-dup', a: 818, b: 833, text: 'tango 8', kind: 'p' },
    { op: 'list-edit', a: 373, b: 68, text: 'tango 9', kind: 'h' },
    { op: 'list-swap', a: 45, b: 449, text: 'tango 10', kind: 'grid' },
    { op: 'card-dup', a: 817, b: 538, text: 'echo 11', kind: 'h' },
    { op: 'block-dup', a: 724, b: 962, text: 'tango 12', kind: 'p' },
    { op: 'card-list-insert', a: 408, b: 870, text: 'tango 13', kind: 'grid' },
  ]
  assert.deepEqual(problems(await runPage(edits, undefined, 900)), [])
})

test('new marker: a card copied is the new one, not a card like it with another list', { timeout: 60000 }, async () => {
  const edits = [
    // Form two twice, its list edited in the first; then that one copied above itself
    { op: 'card-dup', a: 1, b: 1, text: '' },
    { op: 'card-list-edit', a: 2, b: 1, text: 'edited' },
    { op: 'card-dup', a: 1, b: 1, text: '' },
  ]
  // three cards titled Form two, before two: the new one is a copy of the edited one, though by
  // what they show outside their lists the third, which kept its list, could be it
  assert.deepEqual(problems(await runPage(edits)), [])
})

test('new marker: two form cards swapped mark nothing', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'card-swap', a: 1, b: 0, text: '' }])), [])
})

test('new marker: a grid of forms copied above marks the copy, not the original', { timeout: 60000 }, async () => {
  assert.deepEqual(problems(await runPage([{ op: 'block-dup', a: 5, b: 0, text: '' }])), [])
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
