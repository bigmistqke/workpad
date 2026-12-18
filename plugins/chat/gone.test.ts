import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { WpEvent } from '@bigmistqke/workpad'
import { chatsDrawn, chatsGone, goneProblem } from './gone.ts'

const event = (id: string, type: string, data: Record<string, unknown> = {}, from?: 'cli'): WpEvent => ({
  id,
  ts: '',
  page: 'p',
  type,
  action: null,
  data,
  ...(from ? { from } : {}),
})

test('chatsGone: the chats with messages nothing on the page shows, each as it shows', () => {
  const msg = (id: string, chat: string, data: Record<string, unknown> = {}, from?: 'cli') =>
    event(id, 'chat:message', { chat, text: id, ...data }, from)
  const events = [
    msg('a1', 'gone'),
    msg('b1', 'shown'),
    msg('c1', 'also-gone', {}, 'cli'),
    msg('a2', 'gone', {}, 'cli'),
    msg('a3', 'gone', { replaces: 'a2' }, 'cli'),
    event('x', 'gone'),
  ]
  assert.deepEqual(
    [...chatsGone(events, new Set(['shown']))].map(([chat, messages]) => [chat, messages.map(m => m.id)]),
    [
      ['gone', ['a1', 'a3']],
      ['also-gone', ['c1']],
    ],
    'in the order of their first message, a replaced one left out',
  )
  assert.equal(chatsGone(events, new Set(['shown', 'gone', 'also-gone'])).size, 0)
})

test("chatsGone: only a document chat can be gone; one a plugin opened never is; one with no chat:new as before", () => {
  const msg = (id: string, chat: string) => event(id, 'chat:message', { chat, text: id })
  const born = (chat: string, source: string) => event(`new-${chat}`, 'chat:new', { chat, source }, 'cli')
  const events = [
    born('doc', 'document'),
    msg('d1', 'doc'),
    born('win', 'task'),
    msg('w1', 'win'),
    msg('o1', 'old'),
    born('quiet', 'document'),
  ]
  assert.deepEqual([...chatsGone(events, new Set()).keys()], ['doc', 'old'], 'no messages: nothing to list')
  assert.deepEqual([...chatsGone(events, new Set(['doc'])).keys()], ['old'])
})

test("chatsDrawn:the chats a render draws, by its islands of the chat's thread block", () => {
  const data = {
    islands: {
      1: { block: 'chat-thread', props: { chat: 'pick' } },
      2: { block: 'chat-thread', props: { chat: 'page' } },
      3: { block: 'chats-gone', props: { gone: true } },
      4: { block: 'other', props: { chat: 'not a chat' } },
    },
  }
  assert.deepEqual([...chatsDrawn(data)], ['pick', 'page'])
  assert.equal(chatsDrawn(null).size, 0, 'no render data: none drawn')
})

test('goneProblem: the chat, how many messages, and how to settle it', () => {
  assert.equal(
    goneProblem('q', 'pick', 2),
    'chat `pick` (2 messages) has no form or chat block on this page any more: restore the form, put `:::chat{name=pick}` where it belongs, or `workpad chat prune q pick` (`--gone` instead of the name: every such chat)',
  )
  assert.match(goneProblem('q', 'notes', 1), /\(1 message\)/)
})

test("chatsGone: a plugin's chat drawn only by its client (api.blocks), born with its source, is never gone", () => {
  // a note's chat: the server's render never sees it, but its birth says the plugin opened it
  const events = [
    event('b', 'chat:new', { chat: 'note-mxs7', source: 'wave' }),
    event('n', 'chat:message', { chat: 'note-mxs7', text: 'listen here', start: 0.57, end: 0.68 }),
    event('r', 'chat:message', { chat: 'note-mxs7', text: 'heard it' }, 'cli'),
  ]
  assert.equal(chatsGone(events, chatsDrawn({ islands: {} })).size, 0)
  assert.deepEqual(goneProblem('p', 'note-mxs7', 2).includes('note-mxs7'), true)
  // without its birth, as before: gone
  assert.deepEqual([...chatsGone(events.slice(1), new Set()).keys()], ['note-mxs7'])
})
