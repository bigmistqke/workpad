// Where an item that waits for the reader is: one definition for the overview's lines, the bar and ☰.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import chatPlugin from '../plugins/chat/index.ts'
import taskPlugin from '../plugins/task/index.ts'
import type { WpEvent } from './define.ts'
import { registerPlugins } from './chat-hooks.ts'
import { conversationsOf } from './conversations.ts'
import { destinationOf, destinationUrl, itemDestination } from './destination.ts'
import { firstAnchors, projectStatus } from './status.ts'

// as the config loader tells them (src/loader.ts)
registerPlugins([chatPlugin(), taskPlugin()])

const agentSays = (id: string, chat: string, text: string): WpEvent => ({
  id,
  ts: `2026-12-01T10:00:0${id.length}.000Z`,
  page: 'work',
  type: 'chat:message',
  action: null,
  data: { chat, text },
  from: 'cli',
  by: 'lead',
})

const events = [agentSays('m1', 'task-faster', 'Done with the baseline.'), agentSays('m2', 'notes', 'A note.')]

const status = projectStatus({
  pages: [{ id: 'work', file: '/p/work.md', title: 'Work', asks: [] }],
  events,
  listeners: () => [],
  forAgent: () => true,
  forReader: new Map([['chat:message', ['chat', 'text']]]),
})

test('destinationOf: a task list chat needs its window docked; any other chat needs nothing', () => {
  assert.deepEqual(destinationOf('chat:task-faster', 'task-faster'), {
    view: { dock: 'task:faster' },
    anchor: 'chat:task-faster',
  })
  assert.deepEqual(destinationOf('chat:notes', 'notes'), { view: {}, anchor: 'chat:notes' })
  assert.deepEqual(destinationOf('form:pick'), { view: {}, anchor: 'form:pick' })
})

test('destinationUrl: the page, the view it needs, the anchor', () => {
  assert.equal(
    destinationUrl('/work', destinationOf('chat:task-faster', 'task-faster')),
    '/work?dock=task:faster#chat:task-faster',
  )
  assert.equal(destinationUrl('/work', destinationOf('message:m1')), '/work#message:m1')
})

test('every unread item of a status has a destination, and the overview and the page agree on it', () => {
  const page = status.pages[0]!
  assert.equal(page.attention.length, 2)
  const lines = conversationsOf({
    base: '',
    statuses: status.pages,
    events,
    details: () => [],
  })
  for (const item of page.attention) {
    const d = itemDestination(item)
    assert.ok(d.anchor, `${item.id} has an anchor`)
    const chat = events.find(e => e.id === item.id)!.data.chat as string
    // the overview's line of the item's chat reaches it with the same view the page follows
    const line = lines.find(l => l.chat === chat)!
    assert.equal(line.unread, 1)
    assert.deepEqual(destinationOf(`chat:${chat}`, chat).view, d.view, `${chat}: the same view`)
    assert.equal(line.url, destinationUrl('/work', destinationOf(`chat:${chat}`, chat)))
  }
  assert.deepEqual(page.attention.find(i => i.id === 'm1')!.view, { dock: 'task:faster' })
  assert.equal(page.attention.find(i => i.id === 'm2')!.view, undefined)
  assert.equal(lines.find(l => l.chat === 'task-faster')!.url, '/work?dock=task:faster#chat:task-faster')
  // the overview's pill for the page goes the same way
  const first = firstAnchors(page)
  assert.equal(first.unread, 'message:m1')
  assert.deepEqual(first.views, { unread: { dock: 'task:faster' }, any: { dock: 'task:faster' } })
})

test('a chat gone from its page is dangling: not unread, not in the attention list, not a line of the overview; a plugin chat never is', () => {
  const born = (id: string, chat: string, source: string): WpEvent => ({
    id,
    ts: '2026-12-01T10:00:00.000Z',
    page: 'work',
    type: 'chat:new',
    action: null,
    data: { chat, source },
    from: 'cli',
  })
  const log = [
    born('b1', 'task-faster', 'task'),
    agentSays('m1', 'task-faster', 'Plugin chat: waits.'),
    agentSays('m2', 'notes', 'A chat on the page: waits.'),
    agentSays('m3', 'removed', 'A chat whose block is gone.'),
    agentSays('m4', 'pick', 'A form chat: waits.'),
    agentSays('m5', 'page', 'The page chat: waits.'),
  ]
  const s = projectStatus({
    pages: [{ id: 'work', file: '/p/work.md', title: 'Work', asks: ['pick'], chats: ['notes', 'pick'] }],
    events: log,
    listeners: () => [],
    forAgent: () => true,
    forReader: new Map([['chat:message', ['chat', 'text']]]),
  })
  const page = s.pages[0]!
  assert.deepEqual(page.dangling, ['removed'])
  assert.deepEqual(page.unread.map(e => e.id).sort(), ['m1', 'm2', 'm4', 'm5'])
  assert.deepEqual(page.attention.map(i => i.id).sort(), ['form:pick', 'm1', 'm2', 'm4', 'm5'])
  const lines = conversationsOf({ base: '', statuses: s.pages, events: log, details: () => [] })
  assert.deepEqual(lines.map(l => l.chat).sort(), ['notes', 'page', 'pick', 'task-faster'])
  // a page whose chats are not known (no config) has none dangling
  const unknown = projectStatus({
    pages: [{ id: 'work', file: '/p/work.md', title: 'Work', asks: [] }],
    events: log,
    listeners: () => [],
    forAgent: () => true,
    forReader: new Map([['chat:message', ['chat', 'text']]]),
  })
  assert.equal(unknown.pages[0]!.unread.length, 5)
})
