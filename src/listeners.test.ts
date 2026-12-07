import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRegistry, listenerOf } from './listeners.ts'

const on = (page: string, agent: string | null = null, type: string | null = null) => ({ page, type, agent })

test('registry: holds listeners until removed, and lists those covering a page', () => {
  const r = createRegistry()
  const off = r.add(on('plan'))
  r.add(on('notes/a', null, 'pick'))
  r.add(on('', 'lead'))
  assert.deepEqual(r.list('plan'), [on('plan'), on('', 'lead')], 'one on every page covers it too')
  assert.deepEqual(r.list('notes/a/b'), [on('notes/a', null, 'pick'), on('', 'lead')])
  assert.equal(r.list().length, 3)
  off()
  assert.deepEqual(r.list('plan'), [on('', 'lead')])
})

test('registry: any number on one page, also the same identity twice', () => {
  const r = createRegistry()
  r.add(on('plan', 'a'))
  r.add(on('plan', 'b'))
  r.add(on('plan', 'a'))
  assert.deepEqual(
    r.list('plan').map(l => l.agent),
    ['a', 'b', 'a'],
  )
})

test('registry: tells whoever follows it of each change, until they stop', () => {
  const r = createRegistry()
  let changes = 0
  const stop = r.onChange(() => changes++)
  const off = r.add(on('plan'))
  off()
  off()
  assert.equal(changes, 2, 'an add and a remove; removing twice is one change')
  stop()
  r.add(on('plan'))
  assert.equal(changes, 2)
})

test('the listener a /api/workpad/listen request asks for', () => {
  assert.deepEqual(listenerOf(new URLSearchParams('page=plan&type=pick&agent=lead')), on('plan', 'lead', 'pick'))
  assert.deepEqual(listenerOf(new URLSearchParams('')), on(''), 'no page: every page, an unnamed process')
})
