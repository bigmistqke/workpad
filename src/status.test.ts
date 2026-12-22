// Where a question stands: the one definition the server and the page share.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NOT_RECEIVED_AFTER,
  passedOver,
  awaiting,
  formOfChat,
  deliveryOf,
  reaches,
  settleNested,
  settleOf,
  handledIds,
  RECEIVED,
  heard,
  projectStatus,
  questionState,
  refusal,
  replyTo,
  statusLines,
  unreadMessages,
  isQuiet,
  subscriptions,
  attentionOf,
  answersFor,
  chatsToReply,
  unseenVersions,
  firstAnchors,
} from './status.ts'
import type { AgentItem, EventAnchor, FormState, Listener, PadStatus, WpEvent } from './define.ts'
import chatPlugin from '../plugins/chat/index.ts'
import commentsPlugin from '../plugins/comments/index.ts'
import { registerPlugins } from './chat-hooks.ts'

// as the config loader tells them (src/loader.ts): where a reply to a comment goes (EventSpec.replyIn)
registerPlugins([chatPlugin(), commentsPlugin()])

/** Where the chat's and the comments' messages show, as those plugins declare it (EventSpec.anchor). */
const declaredAnchors = new Map(
  [chatPlugin(), commentsPlugin()].flatMap(p =>
    Object.entries(p.events ?? {}).flatMap(([type, spec]) => (spec?.anchor ? [[type, spec.anchor] as [string, EventAnchor]] : [])),
  ),
)
/** And a type whose message shows in what holds it (a made-up plugin's): `note:<data.on>`. */
const withNotes = new Map([...declaredAnchors, ['notes:reply', (d => `note:${d.on}`) as EventAnchor]])

const event = (id: string, type: string, from?: 'cli'): WpEvent => ({
  id,
  ts: '',
  pad: 'p',
  type,
  action: null,
  data: {},
  ...(from ? { from } : {}),
})
const wait = (type: string | null): Listener => ({ pad: 'p', type, agent: null })
const everyPage = (type: string | null): Listener => ({ pad: '', type, agent: 'lead' })

/** `workpad settle` settling `forms`, by an agent, or (not counting) as the reader might append it. */
const settle = (id: string, forms: string[], byAgent = true): WpEvent => ({
  ...event(id, 'workpad:settle', byAgent ? 'cli' : undefined),
  data: { forms },
})

/** `workpad hold` holding `forms` with a reason, and `workpad release`. */
const hold = (id: string, forms: string[], reason = 'waits for !2145', byAgent = true): WpEvent => ({
  ...event(id, 'workpad:hold', byAgent ? 'cli' : undefined),
  data: { forms, reason },
})
const release = (id: string, forms: string[]): WpEvent => ({ ...event(id, 'workpad:release', 'cli'), data: { forms } })

/** The reader's Settle and Reopen in a form's chat. */
const readerSettle = (id: string, form = 'pick'): WpEvent => ({ ...event(id, 'form:settle'), data: { form } })
const reopen = (id: string, form = 'pick'): WpEvent => ({ ...event(id, 'form:reopen'), data: { form } })

const answer = event('a1', 'pick')
const newer = event('a2', 'pick')
const reply = event('r1', 'pick', 'cli')

// [what it is, events, listeners, handled, expected]
const cases: [string, WpEvent[], Listener[], string[], string][] = [
  ['no answer, nobody listening: it waits for the reader', [], [], [], 'open'],
  ['no answer, a wait for it', [], [wait('pick')], [], 'open'],
  ['no answer, a listen on every page', [], [everyPage(null)], [], 'open'],
  ['answered, not received', [answer], [], [], 'not-received'],
  ['answered, a wait for any answer about to pick it up', [answer], [wait(null)], [], 'not-received'],
  ['answered and received', [answer], [], ['a1'], 'handled'],
  ['received, and a wait asks for it again: the agent wants a new answer', [answer], [wait('pick')], ['a1'], 'open'],
  ['received, a wait for any answer: not asked again', [answer], [wait(null)], ['a1'], 'handled'],
  ['received, a listen on every page asks for it by name: asked again', [answer], [everyPage('pick')], ['a1'], 'open'],
  ['a newer answer, not received yet', [answer, newer], [], ['a1'], 'not-received'],
  ["an agent's event of its name is no answer", [reply], [], [], 'open'],
  ["an agent's event after the answer does not hide it", [answer, reply], [], ['a1'], 'handled'],
  ['no answer, settled by an agent: answered elsewhere', [settle('c1', ['pick'])], [], [], 'settled'],
  ['settled, then a wait asks for it: still settled', [settle('c1', ['pick'])], [wait('pick')], [], 'settled'],
  ['settled, another form named: open', [settle('c1', ['other'])], [], [], 'open'],
  ['settled, then answered after all: the answer counts', [settle('c1', ['pick']), answer], [], [], 'not-received'],
  ['answered, not received, then settled: the answer stays to see to', [answer, settle('c1', ['pick'])], [], [], 'not-received'],
  ['handled, then settled: handled', [answer, settle('c1', ['pick'])], [], ['a1'], 'handled'],
  ['received and asked again, then settled: settled', [answer, settle('c1', ['pick'])], [wait('pick')], ['a1'], 'settled'],
  ["a settle the reader's page appended: not settled", [settle('c1', ['pick'], false)], [], [], 'open'],
  ['no answer, held by an agent: held', [hold('h1', ['pick'])], [], [], 'held'],
  ['held, a wait asks for it: still held', [hold('h1', ['pick'])], [wait('pick')], [], 'held'],
  ['held, another form named: open', [hold('h1', ['other'])], [], [], 'open'],
  ['held, then released: open again', [hold('h1', ['pick']), release('r1', ['pick'])], [], [], 'open'],
  ['released, then held again: held', [release('r1', ['pick']), hold('h1', ['pick'])], [], [], 'held'],
  ['held, then settled: settled', [hold('h1', ['pick']), settle('c1', ['pick'])], [], [], 'settled'],
  ['settled, then held: held', [settle('c1', ['pick']), hold('h1', ['pick'])], [], [], 'held'],
  ['settled, held, released: settled as before', [settle('c1', ['pick']), hold('h1', ['pick']), release('r1', ['pick'])], [], [], 'settled'],
  ['held, then answered after all: the answer counts', [hold('h1', ['pick']), answer], [], [], 'not-received'],
  ['held, answered, handled, asked again: open, the hold ended with the answer', [hold('h1', ['pick']), answer], [wait('pick')], ['a1'], 'open'],
  ['answered, handled, asked again, then held: held', [answer, hold('h1', ['pick'])], [wait('pick')], ['a1'], 'held'],
  ["a hold the reader's page appended: not held", [hold('h1', ['pick'], 'x', false)], [], [], 'open'],
  ['the reader settled it: settled', [readerSettle('s1')], [], [], 'settled'],
  ['the reader settled another: open', [readerSettle('s1', 'other')], [], [], 'open'],
  ['the reader settled it, then reopened it: open', [readerSettle('s1'), reopen('o1')], [], [], 'open'],
  ['reopened, then settled by an agent: settled', [readerSettle('s1'), reopen('o1'), settle('c1', ['pick'])], [], [], 'settled'],
  ['settled by an agent, reopened by the reader: open', [settle('c1', ['pick']), reopen('o1')], [], [], 'open'],
  ['the reader settled it, then answered after all: the answer counts', [readerSettle('s1'), answer], [], [], 'not-received'],
  ["the agent can't settle it as the reader: open", [{ ...readerSettle('s1'), from: 'cli' }], [], [], 'open'],
]

for (const [what, events, listeners, picked, expected] of cases) {
  test(`questionState: ${what}`, () => {
    const marks = { received: (id: string) => picked.includes(id), handled: (id: string) => picked.includes(id) }
    assert.equal(questionState('pick', events, listeners, marks).state, expected)
  })
}

test('questionState says why a question is held, and who held it when', () => {
  const marks = { received: () => false, handled: () => false }
  const h = { ...hold('h1', ['pick'], 'waits for !2145'), ts: '2026-12-01T10:00:00.000Z', by: 'lead' }
  assert.deepEqual(questionState('pick', [h], [], marks).hold, {
    reason: 'waits for !2145',
    since: '2026-12-01T10:00:00.000Z',
    by: 'lead',
  })
  assert.equal(questionState('pick', [h, release('r1', ['pick'])], [], marks).hold, null)
})

test('projectStatus: a held question is not open, unheard or awaiting; it is listed with its reason', () => {
  const s = projectStatus({
    pages: [{ id: 'p', file: '/x/p.md', title: 'P', asks: ['pick', 'other'] }],
    events: [{ ...hold('h1', ['pick'], 'waits for !2145'), ts: 't1', by: 'lead' }],
    listeners: () => [],
    forAgent: () => true,
    forReader: new Map(),
  }).pages[0]!
  assert.deepEqual(s.open, ['other'])
  assert.deepEqual(s.unheard, ['other'])
  assert.deepEqual(s.held, [{ name: 'pick', reason: 'waits for !2145', since: 't1', by: 'lead' }])
  assert.deepEqual(
    s.questions.map(q => q.state),
    ['held', 'open'],
  )
  assert.equal(awaiting(s), 1)
  // the turn-end reminders and status say nothing of it
  assert.ok(!statusLines(s, 'p.md').join('\n').includes('pick'))
})

test('projectStatus: a parked question is not open, unheard or awaiting until answered; answered, it is a question like any', () => {
  const status = (events: WpEvent[]) =>
    projectStatus({
      pages: [{ id: 'p', file: '/x/p.md', title: 'P', asks: ['later', 'other'], parked: ['later'] }],
      events,
      listeners: () => [],
      forAgent: () => true,
      forReader: new Map(),
    }).pages[0]!
  const s = status([])
  assert.deepEqual(s.open, ['other'])
  assert.deepEqual(s.unheard, ['other'])
  assert.deepEqual(
    s.questions.map(q => q.state),
    ['parked', 'open'],
  )
  assert.equal(awaiting(s), 1)
  assert.ok(!statusLines(s, 'p.md').join('\n').includes('later'))
  // pressed: its answer waits for an agent, as any form's does
  const pressed = status([event('a1', 'later')])
  assert.deepEqual(
    pressed.questions.map(q => q.state),
    ['not-received', 'open'],
  )
  assert.deepEqual(answersFor(pressed, 'not-received').map(e => e.id), ['a1'])
})

test('questionState gives the latest answer', () => {
  assert.equal(
    questionState('pick', [answer, newer, reply], [], { received: () => false, handled: () => false }).last?.id,
    'a2',
  )
})

const page = (over: Partial<PadStatus>): PadStatus => ({
  pad: 'p',
  title: 'p',
  badges: '',
  labels: [],
  file: '/x/p.md',
  subscribers: [],
  asks: [],
  questions: [],
  open: [],
  passed: [],
  held: [],
  unheard: [],
  unread: [],
  forAgent: [],
  updated: null,
  listeners: [],
  attention: [],
  ...over,
})

/** An event of the reader's as it waits for an agent (PadStatus.forAgent): `not-received` or `unhandled`. */
const waits = (e: WpEvent, state: 'not-received' | 'unhandled' = 'not-received'): AgentItem => ({
  id: e.id,
  kind: 'answer',
  state,
  type: e.type,
  anchor: `form:${e.type}`,
  since: e.ts,
})
/** A chat waiting for the agent's reply, by the reader's last message in it. */
const toReply = (chat: string, id = `last-${chat}`): AgentItem => ({ id, kind: 'reply', anchor: `chat:${chat}`, since: '' })

test('statusLines: what is open, the command once, then what an agent waits on', () => {
  const p = page({ open: ['a', 'b'], unheard: ['a'], forAgent: [waits(answer), waits(newer)] })
  assert.deepEqual(statusLines(p, 'p.md'), [
    '2 answers no agent received (pick)',
    'nobody listens for a',
    '→ workpad listen --wait --pad p.md',
    'waiting for the reader: b',
  ])
  assert.deepEqual(statusLines(p, 'p.md', { waiting: false }).at(-1), '→ workpad listen --wait --pad p.md')
})

test("replyTo: the reader's chat message or comment wants a reply where it was asked; statusLines leaves it out of `handled`", () => {
  const said = (id: string, type: string, data: Record<string, unknown>, from?: 'cli') => ({ ...event(id, type, from), data })
  const message = said('c1', 'chat:message', { chat: 'talk', text: 'why?' })
  const comment = said('m1', 'comments:new', { text: 'why?' })
  // a reply in the thread is a message in its chat, `comment-<id>`
  const inThread = said('m2', 'chat:message', { chat: 'comment-m1', text: 'well?' })
  assert.equal(
    replyTo(message),
    `a chat message wants a reply in its chat: workpad append --pad p --type chat:message --data '{"chat":"talk"}' --text-file -`,
  )
  const thread = `workpad append --pad p --type chat:message --data '{"chat":"comment-m1"}' --text-file -`
  assert.equal(replyTo(comment), `a comment wants a reply in its thread: ${thread}`)
  assert.equal(replyTo(inThread), `a chat message wants a reply in its chat: ${thread}`)
  // a form's answer, an agent's message, a thread closed: `handled` takes them
  assert.equal(replyTo(answer), null)
  assert.equal(replyTo(said('c2', 'chat:message', { chat: 'talk', text: 'hi' }, 'cli')), null)
  assert.equal(replyTo(said('r1', 'comments:resolve', { replyTo: 'm1' })), null)

  const unhandled = [answer, message, comment].map(e => waits(e, 'unhandled'))
  assert.deepEqual(statusLines(page({ forAgent: [...unhandled, toReply('talk', message.id)] }), 'p.md'), [
    `1 answer handed out and not handled → reply in its chat, or workpad handled ${answer.id}`,
    'waiting for a reply in its thread: the comment m1',
    'waiting for a reply: the chat talk',
  ])
})

test("replyTo: a plugin's event goes where its replyIn says; without one it is an answer, for `handled`", () => {
  registerPlugins([
    {
      name: 'notes',
      events: {
        'notes:new': { handOut: true, requires: ['text'], replyIn: e => `note-${String(e.data.on)}` },
        'notes:flag': { handOut: true },
        'notes:broken': {
          handOut: true,
          replyIn: () => {
            throw new Error('no')
          },
        },
      },
    },
  ])
  const said = (id: string, type: string, data: Record<string, unknown>) => ({ ...event(id, type), data })
  assert.equal(
    replyTo(said('n1', 'notes:new', { on: 'bar-4', text: 'too loud' })),
    `a comment wants a reply in its thread: workpad append --pad p --type chat:message --data '{"chat":"note-bar-4"}' --text-file -`,
  )
  assert.equal(replyTo(said('n2', 'notes:flag', {})), null)
  assert.equal(replyTo(said('n3', 'notes:broken', {})), null, 'a replyIn that fails names no chat')
  // and the comments' own, unchanged: its thread
  assert.match(replyTo(said('c1', 'comments:new', { text: 'why?' }))!, /"chat":"comment-c1"/)
  const answers = [said('n1', 'notes:new', {}), said('n2', 'notes:flag', {})].map(e => waits(e, 'unhandled'))
  assert.deepEqual(statusLines(page({ forAgent: answers }), 'p.md'), [
    '1 answer handed out and not handled → reply in its chat, or workpad handled n2',
    'waiting for a reply in its thread: the comment n1',
  ])
})

test('statusLines: nothing open says nothing', () => {
  assert.deepEqual(statusLines(page({}), 'p.md'), [])
})

test("unreadMessages: the agent's messages of a reader type, until the reader's seen flag names them or a later one replaces them", () => {
  const msg = (id: string, extra: Record<string, unknown> = {}, from: 'cli' | null = 'cli'): WpEvent => ({
    id,
    ts: '',
    pad: 'p',
    type: 'chat:message',
    action: null,
    data: extra,
    ...(from ? { from } : {}),
  })
  const read = (ids: string[], from?: 'cli'): WpEvent => ({
    id: 'r' + ids.join(),
    ts: '',
    pad: 'p',
    type: 'workpad:flag',
    action: null,
    data: { ids, flag: 'seen' },
    ...(from ? { from } : {}),
  })
  const isMessage = new Map([['chat:message', []]])
  const events = [
    msg('m1'),
    msg('m2'),
    msg('mine', {}, null),
    msg('m3', { replaces: 'm2' }),
    read(['m1']),
    read(['m3'], 'cli'),
  ]
  assert.deepEqual(
    unreadMessages(events, isMessage).map(e => e.id),
    ['m3'],
    "m1 read, m2 replaced, the reader's own none; a read from the agent counts for nothing",
  )
  assert.deepEqual(
    unreadMessages([msg('m1')], new Map()),
    [],
    'not a type for the reader',
  )
  assert.deepEqual(
    unreadMessages([msg('kept', { chat: 'pick' }), msg('gone', { chat: 'removed' }), msg('none')], isMessage).map(e => e.id),
    ['kept', 'gone', 'none'],
    'unread whatever chat it is in: whether its chat is still on the page is not asked',
  )
  assert.equal(awaiting({ open: ['a'], passed: [], unread: [msg('m1')] }), 2)
  assert.equal(awaiting({ open: ['a'], passed: ['a'], unread: [msg('m1')] }), 1)
  const requiring = new Map([['chat:message', ['chat', 'text']]])
  assert.deepEqual(
    unreadMessages(
      [msg('ok', { chat: 'c', text: 'hi' }), msg('empty'), msg('no-text', { chat: 'c', text: ' ' }), msg('no-chat', { text: 'hi' })],
      requiring,
    ).map(e => e.id),
    ['ok'],
    'a message without the data its type requires shows nowhere, so it waits for nobody',
  )
})

test('heard: a listen takes the answer, also one on every page', () => {
  assert.equal(heard('pick', [wait(null)]), true)
  assert.equal(heard('pick', [wait('other')]), false)
  assert.equal(heard('pick', [everyPage(null)]), true)
})

test('projectStatus: per page from the log and who listens; picked marks and when each was last answered', () => {
  const at = (id: string, page: string, type: string, ts: string, extra: Partial<WpEvent> = {}): WpEvent => ({
    id,
    ts,
    pad: page,
    type,
    action: null,
    data: {},
    ...extra,
  })
  const events = [
    at('c1', 'plan', 'workpad:subscribe', '1', { from: 'cli', by: 's1' }),
    at('c2', 'plan', 'workpad:subscribe', '1', { from: 'cli', by: 'lead' }),
    at('c3', 'plan', 'workpad:subscribe', '1', { from: 'cli', by: 's1' }),
    at('a1', 'plan', 'pick', '2'),
    at('p1', 'plan', 'workpad:handled', '3', { from: 'cli', data: { event: 'a1' } }),
    at('a2', 'notes', 'pick', '4'),
    at('m1', 'notes', 'chat:message', '5', { from: 'cli' }),
    at('x1', 'notes', 'comments:new', '6'),
  ]
  const s = projectStatus({
    pages: [
      { id: 'plan', file: '/p/plan.md', title: 'Plan', asks: ['pick', 'other'] },
      { id: 'notes', file: '/p/notes.md', title: 'Notes', asks: ['pick'] },
    ],
    events,
    listeners: page => (page === 'plan' ? [{ pad: 'plan', type: null, agent: null }] : []),
    forAgent: type => !type.includes(':'),
    forReader: new Map([['chat:message', []]]),
  })
  const [plan, notes] = s.pages
  assert.deepEqual(
    [plan!.subscribers, plan!.questions, plan!.open, plan!.unheard, answersFor(plan!, 'not-received').length],
    [
      ['s1', 'lead'],
      [
        { name: 'pick', state: 'handled' },
        { name: 'other', state: 'open' },
      ],
      ['other'],
      [],
      0,
    ],
  )
  assert.deepEqual(
    [notes!.subscribers, notes!.open, answersFor(notes!, 'not-received').map(e => e.id), notes!.unread.map(e => e.id), awaiting(notes!)],
    [[], [], ['a2'], ['m1'], 1],
    "notes: answered, not received (comments:new isn't for an agent), one unread message",
  )
  assert.deepEqual([...s.handled], ['a1'])
  assert.equal(s.lastAnswered('notes'), '6', 'the reader’s last event, of any type')
  assert.equal(s.lastAnswered('plan'), '2', 'the agent’s pick and subscriptions do not count')
  assert.equal(s.lastAnswered('gone'), null)
})

test("handledIds: a chat's birth (chat:new, from the server) is no reply: it handles nothing", () => {
  const answer: WpEvent = { ...event('a1', 'quick'), data: { chat: 'talk', text: 'hi' } }
  const birth: WpEvent = { ...event('b1', 'chat:new', 'cli'), data: { chat: 'talk', source: 'document' } }
  assert.deepEqual([...handledIds([answer, birth])], [])
})

test('handledIds: a reply in a chat handles only the messages its writer received before it', () => {
  // seen on the mini: the reader wrote a second before the agent's message, which never saw it
  const reader: WpEvent = { ...event('mxrlf6np-08e1236ad22e', 'chat:message'), data: { chat: 'rex-access', text: "i'm not loving this name 'broker'" } }
  const by = 'rg:vincent-laptop/sandbox-jobs'
  const reply: WpEvent = { ...event('mxrlf7ns-4f5e85', 'chat:message', 'cli'), by, data: { chat: 'rex-access', text: 'done' } }
  const receipt = (id: string, who: Partial<WpEvent>): WpEvent => ({ ...event(id, RECEIVED, 'cli'), ...who, data: { event: reader.id } })
  assert.equal(handledIds([reader, reply]).has(reader.id), false, 'never received: still handed out')
  assert.equal(handledIds([reader, receipt('r1', { by }), reply]).has(reader.id), true, 'received by the writer')
  assert.equal(handledIds([reader, receipt('r1', { by: 'someone-else' }), reply]).has(reader.id), false, 'received by another agent')
  assert.equal(handledIds([reader, reply, receipt('r1', { by })]).has(reader.id), false, 'received after the reply')
  assert.equal(handledIds([reader, receipt('r1', { by: 'x', session: 's1' }), { ...reply, by: 'y', session: 's1' }]).has(reader.id), true, 'by its session')
  // a later message of the writer's, once it has it, handles it
  assert.equal(handledIds([reader, reply, receipt('r1', { by }), { ...reply, id: 'z2' }]).has(reader.id), true)
})

test("handledIds: a reply in a form's chat handles the reader's settle and reopen of it", () => {
  const replyIn = (id: string, chat: string): WpEvent => ({ ...event(id, 'chat:message', 'cli'), data: { chat, text: 'ok' } })
  const got = (id: string): WpEvent => ({ ...event(`got-${id}`, RECEIVED, 'cli'), data: { event: id } })
  const done = handledIds([readerSettle('s1'), reopen('o1'), readerSettle('s2', 'other'), got('s1'), got('o1'), got('s2'), replyIn('r1', 'pick')])
  assert.deepEqual([...done].sort(), ['o1', 's1'])
})

test('settleOf: the settle in force, with the message that settled it; an answer after it ends it', () => {
  const bySay: WpEvent = { ...settle('s1', ['pick']), data: { forms: ['pick'], message: 'm1' } }
  assert.equal(settleOf('pick', [bySay])?.data.message, 'm1')
  assert.equal(settleOf('other', [bySay]), null)
  assert.equal(settleOf('pick', [bySay, answer]), null, 'answered after it')
  assert.equal(settleOf('pick', [answer, bySay])?.id, 's1')
  assert.equal(settleOf('pick', [settle('s2', ['pick'], false)]), null, "the reader's page can't append one")
})

test('settleNested: a form in a message under a decided form asks nothing any more', () => {
  const q = (name: string, state: FormState) => ({ name, state })
  assert.deepEqual(settleNested([q('ask', 'handled'), q('ask/more', 'open'), q('ask/other', 'received')]), [
    q('ask', 'handled'),
    q('ask/more', 'settled'),
    q('ask/other', 'received'),
  ])
  assert.deepEqual(
    settleNested([q('ask', 'received'), q('ask/more', 'open'), q('talk/more', 'open')]),
    [q('ask', 'received'), q('ask/more', 'open'), q('talk/more', 'open')],
    'the outer form not decided, or a chat that is no form: still open',
  )
})

test('settleNested: a follow-up asked after the decision stays open; one asked before settles', () => {
  const answer = event('a1', 'ask')
  const before = event('m1', 'chat:message', 'cli')
  const after = event('m2', 'chat:message', 'cli')
  const log = [before, answer, after]
  const states = settleNested(
    [
      { name: 'ask', state: 'handled' as FormState, last: answer },
      { name: 'ask/early', state: 'open' as FormState, asked: 'm1' },
      { name: 'ask/late', state: 'open' as FormState, asked: 'm2' },
    ],
    log,
  ).map(q => [q.name, q.state])
  assert.deepEqual(states, [
    ['ask', 'handled'],
    ['ask/early', 'settled'],
    ['ask/late', 'open'],
  ])
})

test('projectStatus: a subscription covers the pages below it, and one on every page (`\'\'`) covers all', () => {
  const sub = (id: string, page: string, by: string): WpEvent => ({
    id,
    ts: '1',
    pad: page,
    type: 'workpad:subscribe',
    action: null,
    data: {},
    from: 'cli',
    by,
  })
  const s = projectStatus({
    pages: ['design', 'design/items', 'designer', 'notes'].map(id => ({ id, file: `/p/${id}.md`, title: id, asks: [] })),
    events: [sub('a', 'design', 'lead'), sub('b', '', 'all'), sub('c', 'notes', 'lead')],
    listeners: () => [],
    forAgent: () => true,
    forReader: new Map(),
  })
  assert.deepEqual(
    Object.fromEntries(s.pages.map(p => [p.pad, p.subscribers.toSorted()])),
    {
      design: ['all', 'lead'],
      'design/items': ['all', 'lead'],
      designer: ['all'],
      notes: ['all', 'lead'],
    },
  )
})

test('subscriptions: an unsubscribe takes an agent off one page, or off all of them; subscribing again counts', () => {
  const ev = (id: string, page: string, type: string, by: string, data: Record<string, unknown> = {}): WpEvent => ({
    id,
    ts: '1',
    pad: page,
    type,
    action: null,
    data,
    from: 'cli',
    by,
  })
  const sub = (id: string, page: string, by: string) => ev(id, page, 'workpad:subscribe', by)
  const unsub = (id: string, data: Record<string, unknown>) => ev(id, '', 'workpad:unsubscribe', 'lead', data)
  const live = (events: WpEvent[]) => subscriptions(events).map(e => `${e.by}@${e.pad}`)
  const base = [sub('1', 'a', 'relay'), sub('2', 'b', 'relay'), sub('3', 'a', 'me')]
  assert.deepEqual(live([...base, unsub('4', { agent: 'relay', pad: 'a' })]), ['relay@b', 'me@a'])
  assert.deepEqual(live([...base, unsub('4', { agent: 'relay' })]), ['me@a'])
  assert.deepEqual(live([...base, unsub('4', { agent: 'relay' }), sub('5', 'a', 'relay')]), ['me@a', 'relay@a'])
})

test('deliveryOf: where an answer went, from its marks, who listens and how long it waited', () => {
  const ts = '2026-12-01T10:00:00.000Z'
  const at = Date.parse(ts)
  const answer = (extra: Partial<WpEvent> = {}): WpEvent => ({
    id: 'a',
    ts,
    pad: 'q',
    type: 'pick',
    action: null,
    data: {},
    ...extra,
  })
  const all: Listener = { pad: '', type: null, agent: null }
  const other: Listener = { pad: '', type: 'other', agent: null }
  const said = (e: WpEvent, listeners: Listener[], now = at) => {
    const d = deliveryOf(e, listeners, now)
    return `${d.state}: ${d.text}`
  }
  assert.equal(said(answer({ sending: true }), []), 'sending: sending…')
  assert.equal(said(answer(), [all]), 'not-received: not received yet')
  assert.equal(
    said(answer(), [other]),
    'unfollowed: not received: no one follows this pad — it waits until an agent listens',
    'a listen for another form takes none of it',
  )
  // a page its agent follows: only that agent's listen brings it there
  const mine: Listener = { pad: 'q', type: null, agent: 'job' }
  const hold: Listener = { pad: 'q', type: null, agent: 'coord', unfollowed: true }
  const job = { followers: ['job'], names: new Map([['job', 'Job']]) }
  assert.equal(`${deliveryOf(answer(), [mine], at, job).state}`, 'not-received')
  assert.equal(
    deliveryOf(answer(), [all, hold], at, job).text,
    "not received: Job isn't listening — it waits until an agent listens",
    "another agent's listen or a coordinator's hold doesn't bring it to the page's agent",
  )
  assert.equal(
    deliveryOf(answer(), [], at + NOT_RECEIVED_AFTER, { followers: ['job', 'other'] }).text,
    "not received after 10 min, and job and other aren't listening",
  )
  assert.equal(said(answer({ received: true, receivedBy: 'Helper' }), []), 'received: received by Helper')
  assert.equal(said(answer({ received: true }), []), 'received: received')
  assert.equal(said(answer({ received: true, handled: true }), []), 'handled: handled')
  // waiting long enough: late, whoever listens
  assert.equal(said(answer(), [all], at + NOT_RECEIVED_AFTER - 1), 'not-received: not received yet')
  assert.equal(said(answer(), [all], at + NOT_RECEIVED_AFTER), 'late: not received after 10 min')
  assert.equal(
    said(answer(), [], at + NOT_RECEIVED_AFTER),
    'late: not received after 10 min, and no one follows this pad',
  )
  assert.equal(
    deliveryOf(answer(), [], at + 60_000, { after: 60_000 }).text,
    'not received after 1 min, and no one follows this pad',
  )
  // received late is received
  assert.equal(said(answer({ received: true }), [], at + 2 * NOT_RECEIVED_AFTER), 'received: received')
})

test("reaches: answers reach a page's agent when one that follows it listens there", () => {
  const any: Listener = { pad: '', type: null, agent: 'other' }
  const typed: Listener = { pad: 'q', type: 'pick', agent: 'job' }
  const own: Listener = { pad: 'q', type: null, agent: 'job' }
  const hold: Listener = { pad: 'q', type: null, agent: 'coord', unfollowed: true }
  // nobody follows the page: anyone listening
  assert.equal(reaches([], []), false)
  assert.equal(reaches([hold], []), true)
  assert.equal(reaches([typed], [], 'other'), false)
  // followed: only a follower's listen for every type, or for the type asked
  assert.equal(reaches([any, hold], ['job']), false)
  assert.equal(reaches([own], ['job']), true)
  assert.equal(reaches([typed], ['job']), false)
  assert.equal(reaches([typed], ['job'], 'pick'), true)
  assert.equal(reaches([{ ...own, unfollowed: true }], ['job']), false)
})

test('refusal: what an event lacks of the data its type requires, and the shape it needs', () => {
  const requires = new Map([['chat:message', ['chat', 'text']]])
  assert.equal(refusal('chat:message', { chat: 'c', text: 'hi' }, requires), null)
  assert.equal(refusal('other:thing', {}, requires), null, 'a type that requires nothing')
  assert.equal(
    refusal('chat:message', {}, requires),
    'a chat:message needs chat and text in its data, each a non-empty string; chat and text are missing or empty. Its data: {"chat":"…","text":"…"}',
  )
  assert.match(refusal('chat:message', { chat: 'c', text: '' }, requires)!, /; text is missing or empty\./)
})

test("formOfChat: a form's own chat, or one written in it (<form>/<name>); none for another chat", () => {
  const forms = ['logger', 'cache']
  assert.equal(formOfChat('logger', forms), 'logger')
  assert.equal(formOfChat('logger/speed', forms), 'logger')
  assert.equal(formOfChat('notes', forms), null)
  assert.equal(formOfChat('other/speed', forms), null)
})

const flag = (id: string, ids: string[], which = 'seen', from?: 'cli'): WpEvent => ({
  id,
  ts: id,
  pad: 'p',
  type: 'workpad:flag',
  action: null,
  data: { ids, flag: which },
  ...(from ? { from } : {}),
})

test('unseenVersions: none before the first visit, none on a page rewritten, else those not seen', () => {
  const versions = ['a@1', 'b@1', 'c@1', 'd@1']
  assert.deepEqual(unseenVersions(versions, new Set()), [], 'never seen: nothing is news')
  assert.deepEqual(unseenVersions(versions, new Set(['msg-1'])), [], 'only messages seen: the page never visited')
  assert.deepEqual(unseenVersions(versions, new Set(['a@1', 'b@1', 'c@1'])), ['d@1'])
  assert.deepEqual(unseenVersions(versions, new Set(['a@0', 'b@0', 'c@0', 'd@0'])), [], 'nothing known: another page to them')
  assert.deepEqual(unseenVersions(['a@1', 'a@1', 'b@1'], new Set(['b@1'])), ['a@1'], 'one id for two of the same')
})

test('attentionOf: open questions asking for an answer, unread messages and changed blocks asking to be seen, each where it shows', () => {
  const msg: WpEvent = {
    id: 'm1',
    ts: '2026-01-02T00:00:00.000Z',
    pad: 'p',
    type: 'chat:message',
    action: null,
    data: { chat: 'talk', text: 'hi' },
    from: 'cli',
  }
  const reply: WpEvent = {
    id: 'm2',
    ts: '2026-01-03T00:00:00.000Z',
    pad: 'p',
    type: 'notes:reply',
    action: null,
    data: { on: 'n1', text: 'yes' },
    from: 'cli',
  }
  const reopen: WpEvent = {
    id: 'o1',
    ts: '2026-01-04T00:00:00.000Z',
    pad: 'p',
    type: 'form:reopen',
    action: null,
    data: { form: 'later' },
  }
  const events = [msg, reply, reopen, flag('f1', ['intro@aaaaaa', 'plan@bbbbbb'])]
  // the chat's message by its own id; a type without an anchor (here the reply) at message:<id>
  const anchors = new Map([...declaredAnchors].filter(([type]) => type === 'chat:message'))
  const items = attentionOf(
    {
      open: ['pick', 'later'],
      unread: [msg, reply],
      versions: ['intro@aaaaaa', 'plan@bbbbbb', 'plan@cccccc'],
      mtime: Date.parse('2026-01-01'),
    },
    events,
    anchors,
  )
  assert.deepEqual(items, [
    { id: 'form:pick', kind: 'answer', anchor: 'form:pick', since: '2026-01-01T00:00:00.000Z' },
    { id: 'form:later', kind: 'answer', anchor: 'form:later', since: '2026-01-04T00:00:00.000Z' },
    { id: 'm1', kind: 'read', anchor: 'message:m1', since: msg.ts },
    { id: 'm2', kind: 'read', anchor: 'message:m2', since: reply.ts },
    { id: 'plan@cccccc', kind: 'read', anchor: 'plan', since: '2026-01-01T00:00:00.000Z' },
  ])
  // a type's anchor is given the event's own id and its data; the reply's is what holds it
  const declared = attentionOf({ open: [], unread: [msg, reply] }, events, withNotes)
  assert.deepEqual(
    declared.map(i => i.anchor),
    ['message:m1', 'note:n1'],
  )
})

test('projectStatus: each page has its attention list; flags from the agent count for nothing', () => {
  const s = projectStatus({
    pages: [{ id: 'p', file: '/p/p.md', title: 'P', asks: [], versions: ['a@1', 'b@2'], mtime: 0 }],
    events: [flag('f1', ['a@1']), flag('f2', ['b@2'], 'seen', 'cli')],
    listeners: () => [],
    forAgent: () => false,
    forReader: new Map(),
  })
  assert.deepEqual(
    s.pages[0]!.attention.map(i => i.id),
    ['b@2'],
  )
})

test('a form whose field is named chat is answered, not a chat waiting for a reply', () => {
  // the form `chat` with :radio[…]{name=chat}: its answer carries the option chosen as `chat`
  const ev = (id: string, type: string, ts: string, data: Record<string, unknown>, from?: string): WpEvent =>
    ({ id, ts, pad: 'p', type, action: null, data, ...(from ? { from } : {}) }) as WpEvent
  const status = (events: WpEvent[]) =>
    chatsToReply(
      projectStatus({
        pages: [{ id: 'p', file: '/p/p.md', title: 'P', asks: ['chat'] }],
        events,
        listeners: () => [],
        forAgent: type => !type.includes(':'),
        forReader: new Map([['chat:message', ['chat', 'text']]]),
      }).pages[0]!,
    )
  const answer = ev('a1', 'chat', '2026-12-07T18:54:43Z', { chat: 'Whoever follows the page, like any chat' })
  assert.deepEqual(status([answer]), [], 'the answer is no message')
  const asked = ev('m1', 'chat:message', '2026-12-07T18:54:41Z', { chat: 'chat', text: 'park it' })
  assert.deepEqual(status([asked, answer]), ['chat'], 'the reader’s message in the form’s chat waits')
  const reply = ev('m2', 'chat:message', '2026-12-07T18:54:53Z', { chat: 'chat', text: 'parked' }, 'cli')
  assert.deepEqual(status([asked, answer, reply]), [], 'until the agent replies there')
})

test("forAgent: a form's answer lands as an answer, the reader's chat message as an answer and its chat as a reply", () => {
  const ev = (id: string, type: string, ts: string, data: Record<string, unknown>, from?: string): WpEvent =>
    ({ id, ts, pad: 'p', type, action: null, data, ...(from ? { from } : {}) }) as WpEvent
  const received = (id: string): WpEvent => ev(`r-${id}`, 'workpad:received', '', { event: id }, 'cli')
  const status = (events: WpEvent[]) =>
    projectStatus({
      pages: [{ id: 'p', file: '/p/p.md', title: 'P', asks: ['pick'] }],
      events,
      listeners: () => [],
      forAgent: type => !type.includes(':') || type === 'chat:message',
      forReader: new Map([['chat:message', ['chat', 'text']]]),
      anchors: declaredAnchors,
    }).pages[0]!.forAgent
  const answer = ev('a1', 'pick', '2026-12-07T10:00:00Z', { choice: 'b' })
  const message = ev('m1', 'chat:message', '2026-12-07T10:01:00Z', { chat: 'talk', text: 'why?' })
  assert.deepEqual(status([answer, message, received('a1')]), [
    { id: 'a1', kind: 'answer', state: 'unhandled', type: 'pick', anchor: 'form:pick', since: answer.ts },
    { id: 'm1', kind: 'answer', state: 'not-received', type: 'chat:message', anchor: 'message:m1', since: message.ts },
    { id: 'm1', kind: 'reply', anchor: 'chat:talk', since: message.ts },
  ])
  // the agent's reply in the chat handles the message and ends the wait for a reply; `handled` the answer
  const replied = ev('m2', 'chat:message', '2026-12-07T10:02:00Z', { chat: 'talk', text: 'because' }, 'cli')
  const handled = ev('h1', 'workpad:handled', '2026-12-07T10:03:00Z', { event: 'a1' }, 'cli')
  assert.deepEqual(status([answer, message, received('a1'), received('m1'), replied, handled]), [])
})

test('a form in a chat message is passed over once the reader writes in that chat after it: out of attention, the count and the reminders, still open', () => {
  const ask = { ...event('m1', 'chat:message', 'cli'), data: { chat: 'talk', text: 'Rename it?' } }
  const wrote = (id: string, chat: string): WpEvent => ({ ...event(id, 'chat:message'), data: { chat, text: 'hm' } })
  const status = (events: WpEvent[]) =>
    projectStatus({
      pages: [{ id: 'p', file: '/p/p.md', title: 'P', asks: ['pick', 'talk/rename'], askedIn: new Map([['talk/rename', 'm1']]) }],
      events,
      listeners: () => [],
      forAgent: type => !type.includes(':'),
      forReader: new Map(),
    }).pages[0]!
  const before = status([ask])
  assert.deepEqual([before.open, before.passed, awaiting(before)], [['pick', 'talk/rename'], [], 2])
  assert.deepEqual(before.attention.map(i => i.id), ['form:pick', 'form:talk/rename'])
  for (const [why, events] of [
    ['the agent talking after it', [ask, { ...wrote('m2', 'talk'), from: 'cli' as const }]],
    ['the reader writing in another chat', [ask, wrote('m2', 'other')]],
    ['the reader writing before it', [wrote('m0', 'talk'), ask]],
  ] as const)
    assert.deepEqual(status([...events]).passed, [], why)
  const after = status([ask, wrote('m2', 'talk')])
  assert.deepEqual(after.open, ['pick', 'talk/rename'], 'it is still open: settle can name it')
  // the agent is not reminded of it either: it is no attention of the reader's, and nobody need listen
  assert.deepEqual(before.unheard, ['pick', 'talk/rename'])
  assert.deepEqual(after.unheard, ['pick'])
  assert.ok(!statusLines(after, 'p.md').join('\n').includes('talk/rename'), 'workpad status does not list it')
  assert.deepEqual([after.passed, awaiting(after)], [['talk/rename'], 1])
  assert.deepEqual(after.attention.map(i => i.id), ['form:pick'])
  assert.equal(passedOver('talk/rename', 'm1', [ask, wrote('m2', 'talk')]), true)
  assert.equal(passedOver('pick', 'm1', [ask, wrote('m2', 'talk')]), false, 'a form of the page is never passed over')
})

test('firstAnchors: the first open question in page order, else the first answer no agent received; the first unread message in log order', () => {
  const unread = [event('m1', 'chat:message', 'cli'), event('m2', 'chat:message', 'cli')]
  assert.deepEqual(firstAnchors(page({ open: ['b', 'a'], unread })), {
    question: 'form:b',
    notReceived: null,
    unread: 'message:m1',
    any: 'form:b',
  })
  // a question the reader passed over doesn't wait
  assert.equal(firstAnchors(page({ open: ['b', 'a'], passed: ['b'] })).question, 'form:a')
  // none open: the question has none, the answer no agent received has its own anchor
  assert.deepEqual(firstAnchors(page({ forAgent: [waits(answer)] })), {
    question: null,
    notReceived: 'form:pick',
    unread: null,
    any: 'form:pick',
  })
  // open questions and unreceived answers: each pill its own
  assert.deepEqual(firstAnchors(page({ open: ['a'], forAgent: [waits(answer)] })), {
    question: 'form:a',
    notReceived: 'form:pick',
    unread: null,
    any: 'form:a',
  })
  // unread only: the message
  assert.deepEqual(firstAnchors(page({ unread: [unread[1]!] })), {
    question: null,
    notReceived: null,
    unread: 'message:m2',
    any: 'message:m2',
  })
  assert.deepEqual(firstAnchors(page({})), { question: null, notReceived: null, unread: null, any: null })
})

test("firstAnchors: the first unread message's anchor is its own in the attention list, whatever its kind", () => {
  const reply: WpEvent = { ...event('x1', 'notes:reply', 'cli'), data: { on: 'n1', text: 'yes' } }
  const msg: WpEvent = { ...event('m1', 'chat:message', 'cli'), data: { chat: 'talk', text: 'hi' } }
  const attention = attentionOf({ open: [], unread: [reply, msg] }, [reply, msg], withNotes)
  // a reply its type anchors on what holds it: there, where the page shows it
  assert.deepEqual(firstAnchors(page({ unread: [reply, msg], attention })), {
    question: null,
    notReceived: null,
    unread: 'note:n1',
    any: 'note:n1',
  })
  // a chat's message: the message itself
  assert.equal(firstAnchors(page({ unread: [msg], attention })).unread, 'message:m1')
})

test('a quiet chat message (a status line, a tool call) is no news and no reply: not unread, handles nothing, leaves its chat waiting', () => {
  const ev = (id: string, type: string, ts: string, data: Record<string, unknown>, from?: string): WpEvent =>
    ({ id, ts, pad: 'p', type, action: null, data, ...(from ? { from } : {}) }) as WpEvent
  const forReader = new Map([['chat:message', ['chat', 'text']]])
  const status = (events: WpEvent[]) =>
    projectStatus({
      pages: [{ id: 'p', file: '/p/p.md', title: 'P', asks: ['pick'] }],
      events,
      listeners: () => [],
      forAgent: type => !type.includes(':') || type === 'chat:message',
      forReader,
      anchors: declaredAnchors,
    }).pages[0]!
  const asked = ev('m1', 'chat:message', '2026-12-07T10:00:00Z', { chat: 'talk', text: 'why?' })
  const tool = ev('m2', 'chat:message', '2026-12-07T10:01:00Z', { chat: 'talk', text: 'Read src/a.ts', quiet: true }, 'cli')
  assert.equal(isQuiet(tool), true)
  assert.equal(isQuiet(asked), false)
  assert.deepEqual(unreadMessages([tool], forReader), [], 'never unread')
  assert.equal(handledIds([asked, tool]).has('m1'), false, 'it answers nothing')
  const p = status([asked, tool])
  assert.deepEqual(p.unread, [])
  assert.deepEqual(chatsToReply(p), ['talk'], 'the chat still waits for a reply')
  assert.deepEqual(answersFor(p).map(a => a.id), ['m1'])
  // the reply that follows ends the wait, and is unread as any
  const reply = ev('m3', 'chat:message', '2026-12-07T10:02:00Z', { chat: 'talk', text: 'because' }, 'cli')
  const after = status([asked, tool, ev('r1', 'workpad:received', '2026-12-07T10:01:30Z', { event: 'm1' }, 'cli'), reply])
  assert.deepEqual(after.forAgent, [])
  assert.deepEqual(after.unread.map(e => e.id), ['m3'])
  // a form's answer with a field named quiet is no quiet message
  assert.equal(isQuiet(ev('a1', 'pick', '2026-12-07T10:00:00Z', { quiet: true })), false)
})
