// `whiteboard agent unsubscribe`: an agent that is gone (a relay that stopped) taken off its pages,
// by id or name, from one page or all; `agent list` says who is subscribed and not listening.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { project } from './project.ts'

test('agent unsubscribe: off one page, then off all; agent list says who is subscribed and not listening', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { a: '# A\n', b: '# B\n' } })
  t.after(() => proj.close())
  const relay = { WHITEBOARD_AGENT: 'relay-1', CLAUDE_CODE_SESSION_ID: '' }
  // a relay subscribes to two pages (a listen by name does), names itself, and is gone
  proj.run(['listen', '--wait', '--page', 'a', '--page', 'b', '--timeout', '1'], { env: relay })
  proj.cliWith(relay, 'agent', 'name', 'fb-relay')
  const list = proj.cliWith({ WHITEBOARD_AGENT: 'lead' }, 'agent', 'list')
  assert.match(list, /fb-relay \(relay-1\)\n {2}subscribed: a, b\n {2}not listening now \(gone\? `whiteboard agent unsubscribe relay-1`/)
  const listed = () => proj.cliWith({ WHITEBOARD_AGENT: 'lead' }, 'agent', 'list')

  // by its name, off one page
  assert.equal(proj.cliWith({ WHITEBOARD_AGENT: 'lead' }, 'agent', 'unsubscribe', 'fb-relay', '--page', 'a').trim(), 'fb-relay is off a')
  assert.match(listed(), /fb-relay \(relay-1\)\n {2}subscribed: b\n/)
  // a page it isn't on is refused, saying which it is on
  const wrong = proj.run(['agent', 'unsubscribe', 'relay-1', '--page', 'a'], { env: { WHITEBOARD_AGENT: 'lead' } })
  assert.equal(wrong.status, 1)
  assert.match(wrong.stderr, /isn't subscribed to a: its pages are b/)
  // by its id, off all that are left
  assert.equal(proj.cliWith({ WHITEBOARD_AGENT: 'lead' }, 'agent', 'unsubscribe', 'relay-1').trim(), 'relay-1 is off b')
  assert.doesNotMatch(listed(), /subscribed: .*\n {2}not listening now \(gone\? `whiteboard agent unsubscribe relay-1`/)
  assert.match(listed(), /fb-relay \(relay-1\)\n(?! {2}subscribed)/)
  assert.equal(proj.run(['agent', 'unsubscribe', 'relay-1'], { env: { WHITEBOARD_AGENT: 'lead' } }).status, 1, 'nothing left')
})
