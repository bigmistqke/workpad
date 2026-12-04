import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HUES, authorHue, authorName } from './authors.ts'

test("an agent's message is named by the agent's name, else the start of its id, else just agent", () => {
  assert.equal(authorName({ by: 'ab57c0de-1111-2222-3333-444455556666', byName: 'planner' }), 'planner')
  assert.equal(authorName({ by: 'ab57c0de-1111-2222-3333-444455556666' }), 'ab57')
  assert.equal(authorName({}), 'agent')
})

test("an agent's colour comes from its id: always the same, one of the chat's hues", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `session-${i}-${(i * 7919).toString(16)}`)
  for (const id of ids) {
    const hue = authorHue(id)
    assert.ok(Number.isInteger(hue) && hue >= 0 && hue < HUES, `${id}: ${hue}`)
    assert.equal(authorHue(id), hue)
  }
  // spread over all of them, so two agents seldom share one
  assert.equal(new Set(ids.map(authorHue)).size, HUES)
})
