import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { WpEvent } from './define.ts'
import { chatMessages, chatsByName, extraData, unreadIn } from './chat-model.ts'

const ev = (id: string, type: string, data: Record<string, unknown>, extra: Partial<WpEvent> = {}): WpEvent => ({
  id,
  ts: '2026-12-01T10:00:00.000Z',
  page: 'p',
  type,
  action: null,
  data,
  ...extra,
})
const msg = (id: string, chat: string, text: string, data: Record<string, unknown> = {}, extra: Partial<WpEvent> = {}) =>
  ev(id, 'chat:message', { chat, text, ...data }, extra)
const agent = { from: 'cli' as const, by: 'agent-1' }

test('chatMessages: in order, a replaced message left out, who wrote each', () => {
  const events = [
    msg('a', 'talk', 'hi'),
    msg('b', 'talk', 'helo', {}, agent),
    msg('c', 'talk', 'hello', { replaces: 'b' }, agent),
    msg('x', 'other', 'not here'),
  ]
  const got = chatMessages(events, 'talk')
  assert.deepEqual(
    got.map(m => [m.id, m.from, m.text]),
    [
      ['a', 'reader', 'hi'],
      ['c', 'agent', 'hello'],
    ],
  )
  assert.equal(got[1]!.by, 'agent-1')
  assert.equal(got[0]!.by, undefined, "the reader's has no author id")
  assert.equal(got[0]!.at?.toISOString(), '2026-12-01T10:00:00.000Z')
})

test("chatMessages: a chat born about the reader's event opens with it, first", () => {
  const events = [
    ev('c1', 'comments:new', { quote: 'Plan', text: 'why?' }),
    msg('m1', 'comment-c1', 'because', {}, agent),
    ev('n1', 'chat:new', { chat: 'comment-c1', source: 'comments', about: 'c1' }, { from: 'cli' }),
  ]
  const got = chatMessages(events, 'comment-c1')
  assert.deepEqual(
    got.map(m => [m.id, m.from, m.text, !!m.opening]),
    [
      ['c1', 'reader', 'why?', true],
      ['m1', 'agent', 'because', false],
    ],
  )
  assert.deepEqual(got[0]!.data, {}, "the opening's data is its own event's, not the chat's")
})

test("chatMessages: an agent's event is no opening; a quiet message is flagged; a sending one has no time", () => {
  const events = [
    ev('c1', 'comments:new', { text: 'mine?' }, { from: 'cli' }),
    ev('n1', 'chat:new', { chat: 't', source: 'x', about: 'c1' }),
    msg('q', 't', 'Read a file', { quiet: true }, agent),
    msg('s', 't', 'on its way', {}, { sending: true }),
  ]
  const got = chatMessages(events, 't')
  assert.deepEqual(
    got.map(m => [m.id, m.quiet, m.sending, m.at === undefined]),
    [
      ['q', true, false, false],
      ['s', false, true, true],
    ],
  )
})

test("chatMessages: a message's own data is kept, the chat's fields left out", () => {
  const events = [msg('n', 'note-1', 'listen here', { wave: 'consonants', start: 0.57, end: 0.68, quiet: false, replyTo: 'z' })]
  assert.deepEqual(chatMessages(events, 'note-1')[0]!.data, { wave: 'consonants', start: 0.57, end: 0.68 })
  assert.deepEqual(extraData({ chat: 'a', text: 'b', answer: true, file: 'dry' }), { file: 'dry' })
})

test('chatsByName: every chat in one pass, each as chatMessages has it, in the order they came', () => {
  const events = [
    msg('a', 'one', 'first'),
    ev('c1', 'comments:new', { text: 'why?' }),
    ev('n1', 'chat:new', { chat: 'comment-c1', source: 'comments', about: 'c1' }),
    msg('b', 'two', 'second', {}, agent),
    msg('c', 'one', 'third', { replaces: 'a' }),
    msg('d', 'comment-c1', 'reply', {}, agent),
    ev('n2', 'chat:new', { chat: 'empty', source: 'document' }),
  ]
  const all = chatsByName(events)
  assert.deepEqual([...all.keys()], ['one', 'comment-c1', 'two'])
  for (const [name, messages] of all) assert.deepEqual(messages, chatMessages(events, name), name)
  assert.equal(chatMessages(events, 'empty').length, 0)
})

test("unreadIn: the chat's messages that wait for the reader, in the chat's order", () => {
  const events = [msg('a', 't', '1', {}, agent), msg('b', 't', '2', {}, agent), msg('c', 't', '3', {}, agent)]
  const messages = chatMessages(events, 't')
  assert.deepEqual(
    unreadIn(messages, [{ id: 'c' }, { id: 'a' }, { id: 'elsewhere' }]).map(m => m.id),
    ['a', 'c'],
  )
  assert.deepEqual(unreadIn(messages, []), [])
})
