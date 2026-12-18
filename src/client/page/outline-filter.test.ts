import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kept, keptKinds, readFilter, readKinds, showing, type FilterLine } from './outline-filter.ts'

type Named = FilterLine & { name: string }

const LINES: Named[] = [
  { name: 'Plan', kind: 'heading', level: 2 },
  { name: 'pick', kind: 'form', needs: true },
  { name: 'Details', kind: 'heading', level: 3 },
  { name: 'notes', kind: 'chat', needs: false },
  { name: '“a passage”', kind: 'chat', needs: true, comment: true },
  { name: 'Quiet', kind: 'heading', level: 2 },
  { name: 'done', kind: 'form', needs: false },
  { name: 'End', kind: 'heading', level: 2 },
  { name: 'page', kind: 'chat', needs: false, page: true },
  { name: 'gone chat', kind: 'chat', needs: true, dangling: true },
  { name: '“gone passage”', kind: 'chat', needs: false, comment: true, dangling: true },
]
const BOTH = { chats: true, comments: true }
const names = (which: Parameters<typeof kept>[1], kinds = BOTH) => kept(LINES, which, kinds).map(l => l.name)

test('All: every heading and what is on the page, nothing that dangles', () => {
  assert.deepEqual(names('all'), ['Plan', 'pick', 'Details', 'notes', '“a passage”', 'Quiet', 'done', 'End', 'page'])
})

test('Forms: the questions and their headings', () => {
  assert.deepEqual(names('forms'), ['Plan', 'pick', 'Quiet', 'done'])
})

test('Chats: chats and comments, the page’s chat under no heading; its toggles hide a kind', () => {
  assert.deepEqual(names('chats'), ['Plan', 'Details', 'notes', '“a passage”', 'page'])
  assert.deepEqual(names('chats', { chats: false, comments: true }), ['Plan', 'Details', '“a passage”'])
  assert.deepEqual(names('chats', { chats: true, comments: false }), ['Plan', 'Details', 'notes', 'page'])
  assert.deepEqual(names('chats', { chats: false, comments: false }), [])
})

test('Needs You: what waits, a dangling one too, under no heading', () => {
  assert.deepEqual(names('needs'), ['Plan', 'pick', 'Details', '“a passage”', 'gone chat'])
})

test('Dangling: only what is no longer on the page', () => {
  assert.deepEqual(names('dangling'), ['gone chat', '“gone passage”'])
  // the toggles are Chats' only
  assert.deepEqual(names('dangling', { chats: false, comments: false }), ['gone chat', '“gone passage”'])
})

test('the filter kept in the browser: an old or unknown value is the default; Dangling with nothing dangling too', () => {
  assert.equal(readFilter(null), 'needs')
  assert.equal(readFilter('talk'), 'needs', 'Questions & chats, kept by an older version')
  assert.equal(readFilter('forms'), 'forms')
  assert.equal(readFilter('dangling'), 'dangling')
  assert.equal(showing('dangling', false), 'needs')
  assert.equal(showing('dangling', true), 'dangling')
  assert.equal(showing('chats', false), 'chats')
})

test('Chats’ toggles kept as the kinds switched off', () => {
  assert.deepEqual(readKinds(null), BOTH)
  assert.deepEqual(readKinds('comments'), { chats: true, comments: false })
  assert.deepEqual(readKinds('chats comments'), { chats: false, comments: false })
  assert.equal(keptKinds(BOTH), null)
  assert.equal(keptKinds({ chats: false, comments: true }), 'chats')
  assert.equal(keptKinds({ chats: false, comments: false }), 'chats comments')
})
