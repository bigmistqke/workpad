import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { WpEvent } from './define.ts'
import { thread } from './thread.ts'
import { registerPlugins } from './chat-hooks.ts'

registerPlugins([
  { name: 'notes', chats: { context: m => (typeof m.data.start === 'number' ? { say: `on ${m.data.start}–${m.data.end} s` } : null) } },
])

const ev = (
  id: string,
  type: string,
  data: Record<string, unknown>,
  from?: 'cli',
  ts = '2026-11-26T14:30:00Z',
): WpEvent => ({
  id,
  ts,
  page: 'decisions',
  type,
  action: null,
  data,
  ...(from ? { from } : {}),
})

const PAGE = `# Decisions

## Which logger

Where should the shared logger live?

:::form{name=logger}
:radio[In @rg/node]{name=where value=node}
:radio[Its own package]{name=where value=own}
:::
`

test('thread: an answer with its form under its heading, the choice marked, and its chat in order', () => {
  const events = [
    ev('m1', 'chat:message', { chat: 'logger', text: 'which one is smaller?' }, undefined, '2026-11-26T14:20:00Z'),
    ev('m2', 'chat:message', { chat: 'logger', text: 'the node package is smaller' }, 'cli', '2026-11-26T14:21:00Z'),
    ev('a1', 'logger', { where: 'node' }),
    ev('other', 'chat:message', { chat: 'elsewhere', text: 'not this' }),
  ]
  const out = thread('a1', events, PAGE)
  assert.match(out, /^page decisions/)
  assert.match(out, /form logger, under "Which logger":/)
  assert.match(out, /value=node\}   ← chosen/)
  assert.doesNotMatch(out, /value=own\}   ← chosen/)
  assert.match(out, /answer:\n  2026-11-26 14:30 \(this one\): where: "node"/)
  assert.ok(out.indexOf('which one is smaller?') < out.indexOf('the node package is smaller'), 'the chat in order')
  assert.doesNotMatch(out, /not this/)
})

test("thread: a chat message finds its form's thread; a form gone says so", () => {
  const events = [ev('m1', 'chat:message', { chat: 'logger', text: 'hm' }), ev('a1', 'logger', { where: 'own' })]
  assert.match(thread('m1', events, PAGE), /reader 2026-11-26 14:30 \(this one\):\n    hm/)
  assert.match(thread('a1', events, '# Gone\n'), /form logger: no longer on the page/)
  assert.throws(() => thread('nope', events, PAGE), /no event nope/)
})

test("thread: a form in the agent's chat message, as written there, with its chat", () => {
  const events = [
    ev(
      'm1',
      'chat:message',
      { chat: 'talk', text: 'Which?\n\n:::form{name=way}\n:radio[A]{name=x value=a}\n:radio[B]{name=x value=b}\n:::' },
      'cli',
    ),
    ev('a1', 'talk/way', { x: 'b' }),
  ]
  const out = thread('a1', events, '# P\n\n:::chat{name=talk}\n:::\n')
  assert.match(out, /form talk\/way, in a message of the chat talk:/)
  assert.match(out, /value=b\}   ← chosen/)
  assert.match(out, /chat talk:\n  agent/)
})

test('thread: a quiet message in the chat says so in its header', () => {
  const events = [
    ev('m1', 'chat:message', { chat: 'logger', text: 'which one?' }, undefined, '2026-11-26T14:20:00Z'),
    ev('m2', 'chat:message', { chat: 'logger', text: 'Read package.json', quiet: true }, 'cli', '2026-11-26T14:21:00Z'),
    ev('m3', 'chat:message', { chat: 'logger', text: 'the node one' }, 'cli', '2026-11-26T14:22:00Z'),
  ]
  const out = thread('m1', events, PAGE)
  assert.match(out, /agent 2026-11-26 14:21 \(quiet\):\n    Read package\.json/)
  assert.match(out, /agent 2026-11-26 14:22:\n    the node one/)
})

test("thread: a message's context under its header, as its chat's plugin says; else its other data", () => {
  const events = [
    ev('b', 'chat:new', { chat: 'note-1', source: 'notes' }, 'cli'),
    ev('n', 'chat:message', { chat: 'note-1', text: 'listen here', start: 0.57, end: 0.68 }),
    ev('x', 'chat:message', { chat: 'loose', text: 'and this', start: 1, end: 2 }),
  ]
  assert.match(thread('n', events, '# P\n'), /reader 2026-11-26 14:30 \(this one\):\n    about: on 0\.57–0\.68 s\n    listen here/)
  // a chat no plugin opened: its data, so nothing is lost on the way to the agent
  assert.match(thread('x', events, '# P\n'), /\(this one\):\n    data: \{"start":1,"end":2\}\n    and this/)
})
