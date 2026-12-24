// The event log and handing out, on a log in a temporary folder.
import { after, test as nodeTest } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  appendEvent,
  follow,
  forAgent,
  fromReader,
  editEvent,
  handOut,
  receive,
  handle,
  receivedIds,
  handledIds,
  prune,
  read,
  matches,
  readEvents,
  hearing,
  SUBSCRIBE,
} from './events.ts'
import type { WpEvent } from './define.ts'

const FAST = { interval: 5 }

// a lost event leaves a hand-out waiting for ever: fail instead
const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { timeout: 2000 }, fn)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** A fresh log file in a folder of its own, removed once the tests are done. */
const folders: string[] = []
after(() => {
  for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true })
})
function tempLog(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-events-'))
  folders.push(dir)
  return path.join(dir, 'events.ndjson')
}

/** What the reader sends (a form submit) and what an agent writes (through the command line). */
const reader = (log: string, page: string, type = 'pick') => appendEvent(log, { pad: page, type, data: {} })
const agent = (log: string, page: string, type = 'chat:message') => appendEvent(log, { pad: page, type, data: {} }, 'cli')

/** Hand out without following, collecting what is handed. */
async function backlog(log: string, filter = {}, options = {}) {
  const got: WpEvent[] = []
  await handOut(log, filter, e => got.push(e), { follow: false, ...options })
  return got
}

/** What identity `as` is handed now: each id, and whether it is handed again. */
async function collect(log: string, agent: string) {
  const got: [string, boolean][] = []
  await handOut(log, {}, (e, again) => got.push([e.id, again]), { follow: false, agent })
  return got
}

// ---- primitives ----------------------------------------------------------------------------------

test('read: a missing log is empty', () => {
  assert.deepEqual(read(tempLog()), { events: [], end: 0, text: '' })
})

test('read leaves out a line without a pad, as an old workpad writes it, and a filter by pad still works', () => {
  const file = tempLog()
  const good = { id: 'a', ts: '2026-12-24T00:00:00.000Z', pad: 'plan', type: 'chat:message', data: {} }
  const old = { id: 'b', ts: '2026-12-24T00:00:01.000Z', page: 'plan', type: 'task:overdue', data: {} }
  fs.writeFileSync(file, `${JSON.stringify(good)}\n${JSON.stringify(old)}\n`)
  const { events } = read(file)
  assert.deepEqual(events.map(e => e.id), ['a'])
  assert.deepEqual(events.filter(e => matches(e, { page: 'plan' })).map(e => e.id), ['a'])
})

test('read ends after the last whole line, leaving out one still being written', () => {
  const log = tempLog()
  const a = reader(log, 'p')
  fs.appendFileSync(log, '{"id":"half')
  const { events, end } = read(log)
  assert.deepEqual(
    events.map(e => e.id),
    [a.id],
  )
  assert.equal(end, fs.readFileSync(log, 'utf8').indexOf('\n') + 1)
})

test('readEvents keeps what it parsed: the lines appended since, a line finished, a log written anew, each as read would give it', () => {
  const log = tempLog()
  const ids = () => readEvents(log).map(e => e.id)
  const same = () => assert.deepEqual(readEvents(log), read(log).events)
  assert.deepEqual(ids(), [])
  const a = reader(log, 'p')
  assert.deepEqual(ids(), [a.id])
  // a list of its own each time, the events shared: what a caller does to its list stays its own
  const first = readEvents(log)
  first.pop()
  assert.deepEqual(ids(), [a.id])
  const b = reader(log, 'p')
  // a line still being written, then finished
  fs.appendFileSync(log, '{"id":"half","ts":"2026-01-01T00:00:00.000Z","pad":"p","type":"x",')
  assert.deepEqual(ids(), [a.id, b.id])
  fs.appendFileSync(log, '"action":null,"data":{}}\n')
  assert.deepEqual(ids(), [a.id, b.id, 'half'])
  same()
  // a move appended: the earlier events follow the page to its new id, as read gives them
  appendEvent(log, { pad: 'q', type: 'workpad:moved', data: { from: 'p' } }, 'cli')
  same()
  assert.deepEqual(new Set(readEvents(log).map(e => e.pad)), new Set(['q']))
  // pruned (a new file in its place), edited in place to the same length, written anew longer: read whole again
  prune(log, 'q', e => e.id === 'half')
  same()
  const text = fs.readFileSync(log, 'utf8')
  fs.writeFileSync(log, text.replace(a.id, a.id.replace(/.$/, c => (c === '0' ? '1' : '0'))))
  same()
  fs.writeFileSync(log, 'x'.repeat(10) + '\n' + text + text)
  same()
})

test('follow gets new events in order, and a line written in two parts once, whole', async () => {
  const log = tempLog()
  reader(log, 'p')
  const got: string[] = []
  const stop = follow(log, read(log).end, e => got.push(e.id), FAST)
  const b = reader(log, 'p')
  fs.appendFileSync(log, '{"id":"c","ts":"","pad":"p","type":"x","action":null,')
  await sleep(30)
  fs.appendFileSync(log, '"data":{}}\n')
  await sleep(30)
  stop()
  reader(log, 'p')
  await sleep(30)
  assert.deepEqual(got, [b.id, 'c'])
})

test("fromReader: what the command line wrote is not the reader's", () => {
  const log = tempLog()
  assert.equal(fromReader(reader(log, 'p')), true)
  assert.equal(fromReader(agent(log, 'p')), false)
})

test("receivedIds counts only the command line's marks", () => {
  const log = tempLog()
  const e = reader(log, 'p')
  // a browser could append an event of this type; it must not count
  appendEvent(log, { pad: 'p', type: 'workpad:received', data: { event: e.id } })
  assert.equal(receivedIds(readEvents(log)).has(e.id), false)
  receive(log, e)
  assert.equal(receivedIds(readEvents(log)).has(e.id), true)
})

// ---- handing out ---------------------------------------------------------------------------------

test('hands out the backlog, and marks it taken; again, marked so, until it is handled', async () => {
  const log = tempLog()
  const a = reader(log, 'p')
  const b = reader(log, 'p')
  const seen = async () => {
    const got: string[] = []
    await handOut(log, {}, (e, again) => got.push(`${e.id}${again ? ' again' : ''}`), { follow: false })
    return got
  }
  assert.deepEqual(await seen(), [a.id, b.id])
  assert.ok(receivedIds(readEvents(log)).has(a.id))
  assert.deepEqual(await seen(), [`${a.id} again`, `${b.id} again`], 'taken, not handled: handed out again')
  handle(log, a)
  assert.deepEqual(await seen(), [`${b.id} again`], 'acknowledged: no longer')
})

test('handled: acknowledged, or the agent replied after it, in its chat (for a form in a message, the one it is in; for a comment, the chat born about it) or to it', () => {
  const log = tempLog()
  const at = (data: Record<string, unknown>, type = 'chat:message', from?: 'cli') =>
    appendEvent(log, { pad: 'p', type, data }, from)
  const form = at({ choice: 'A' }, 'pick')
  const question = at({ chat: 'talk', text: '?' })
  const comment = at({ text: 'odd' }, 'comments:new')
  // the comment's thread: a chat born about it (written by the reader's page)
  at({ chat: `comment-${comment.id}`, source: 'comments', about: comment.id }, 'chat:new')
  const inThread = at({ chat: `comment-${comment.id}`, text: 'and' })
  const other = at({ chat: 'elsewhere', text: '?' })
  // a form in a message in the chat `talk`: that chat is its chat
  const inMessage = at({ x: 'Sure' }, 'talk/more')
  // the agent received them; after that it replies in the form's chat, in the same chat, in the thread
  for (const e of [form, question, comment, inThread, other, inMessage]) receive(log, e)
  at({ chat: 'pick', text: 'on it' }, 'chat:message', 'cli')
  at({ chat: 'talk', text: 'yes' }, 'chat:message', 'cli')
  at({ chat: `comment-${comment.id}`, text: 'fixed' }, 'chat:message', 'cli')
  const done = handledIds(readEvents(log))
  assert.deepEqual(
    [form, question, comment, inThread, other, inMessage].map(e => done.has(e.id)),
    [true, true, true, true, false, true],
  )
  // a reply before the answer doesn't handle it
  const early = tempLog()
  appendEvent(early, { pad: 'p', type: 'chat:message', data: { chat: 'x', text: 'hi' } }, 'cli')
  const after = appendEvent(early, { pad: 'p', type: 'chat:message', data: { chat: 'x', text: '?' } })
  assert.equal(handledIds(readEvents(early)).has(after.id), false)
})

test('a batch: all there is at once; with nothing there, the first to come', async () => {
  const log = tempLog()
  const a = reader(log, 'p')
  const b = reader(log, 'p')
  const got: string[] = []
  assert.equal(await handOut(log, {}, e => got.push(e.id), { batch: true, ...FAST }), 2)
  assert.deepEqual(got, [a.id, b.id])
  handle(log, a)
  handle(log, b)
  const next: string[] = []
  const done = handOut(log, {}, e => next.push(e.id), { batch: true, ...FAST })
  const c = reader(log, 'p')
  assert.equal(await done, 1)
  assert.deepEqual(next, [c.id])
})

test('an agent is handed the reader’s events and other agents’, never its own, nor an unsigned one', async () => {
  const log = tempLog()
  const unsigned = agent(log, 'p')
  const mine = appendEvent(log, { pad: 'p', type: 'chat:message', data: {} }, 'cli', 'a')
  const theirs = appendEvent(log, { pad: 'p', type: 'chat:message', data: {} }, 'cli', 'b')
  const answer = reader(log, 'p')
  const got = (await backlog(log, {}, { agent: 'a', forAgent: forAgent(new Set(['chat:message'])) })).map(e => e.id)
  assert.deepEqual(got, [theirs.id, answer.id])
  void unsigned
  void mine
})

test('its own is also what it wrote under another id: named by WORKPAD_AGENT in its session, or a session it had before', async () => {
  const log = tempLog()
  const chat = forAgent(new Set(['chat:message']))
  const say = (by: string, session: string | null = null) =>
    appendEvent(log, { pad: 'p', type: 'chat:message', data: { chat: 'c', text: 'on it' } }, 'cli', by, session)
  // WORKPAD_AGENT=coord in session s1: both ids written down
  const named = say('coord', 's1')
  assert.equal(named.by, 'coord')
  assert.equal(named.session, 's1')
  assert.equal(say('s1', 's1').session, undefined, 'the session only when it is another id')
  const before = say('s0') // the conversation before a resume or a clear
  const theirs = say('worker')
  // nothing marked received, so each asks afresh
  const ids = async (options: object) => (await backlog(log, {}, { forAgent: chat, mark: false, ...options })).map(e => e.id)
  assert.deepEqual(await ids({ agent: 's1' }), [before.id, theirs.id], 'a channel that knows it by its session')
  // `workpad listen` with WORKPAD_AGENT=coord in session s1: its session is an alias
  assert.deepEqual(await ids({ agent: 'coord', aliases: new Set(['s1']) }), [before.id, theirs.id], 'a listen by its WORKPAD_AGENT')
  assert.deepEqual(await ids({ agent: 's1', aliases: new Set(['s0']) }), [theirs.id], 'nor what it wrote as s0')
})

test('another agent’s message is handed out once; the reader’s answer again until it is handled', async () => {
  const log = tempLog()
  const chat = forAgent(new Set(['chat:message']))
  const theirs = appendEvent(log, { pad: 'p', type: 'chat:message', data: { chat: 'c', text: 'done' } }, 'cli', 'worker')
  const answer = reader(log, 'p')
  const got = async (options: object = {}) =>
    (await backlog(log, {}, { agent: 'lead', forAgent: chat, ...options })).map(e => e.id)
  assert.deepEqual(await got(), [theirs.id, answer.id])
  // a restart (a channel, a listen started again): the message it had stays had
  assert.deepEqual(await got(), [answer.id], 'the answer again, the message not')
  // received under the session it had before: had too
  assert.deepEqual(await got({ agent: 'lead2', aliases: new Set(['lead']) }), [answer.id])
  // another agent that never had it gets it
  assert.deepEqual(await got({ agent: 'other' }), [theirs.id, answer.id])
})

test('a reply settles what it answers: no listen hands it out again', async () => {
  const log = tempLog()
  const chat = forAgent(new Set(['chat:message', 'comments:new']))
  const said = (type: string, data: Record<string, unknown>) => appendEvent(log, { pad: 'p', type, data })
  const reply = (type: string, data: Record<string, unknown>) => appendEvent(log, { pad: 'p', type, data }, 'cli', 'a')
  const inChat = said('chat:message', { chat: 'c', text: 'go?' })
  const comment = said('comments:new', { text: 'odd' })
  const form = said('pick', { choice: 'A' })
  const ids = async () => (await backlog(log, {}, { agent: 'a', forAgent: chat })).map(e => e.id)
  assert.deepEqual(await ids(), [inChat.id, comment.id, form.id])
  reply('chat:message', { chat: 'c', text: 'going' }) // in its chat, naming nothing
  reply('chat:message', { chat: 'notes', replyTo: comment.id, text: 'fixed' }) // to it, by id
  reply('chat:message', { chat: 'other', replyTo: form.id, text: 'on it' }) // by id, from another chat
  assert.deepEqual(await ids(), [], 'all three handled')
  const forB = await backlog(log, {}, { agent: 'b', forAgent: chat })
  assert.deepEqual(forB.filter(fromReader), [], 'for any agent: only the replies come to b')
})

test('every listener gets every event; "again" is what that identity received before', async () => {
  const log = tempLog()
  const answer = reader(log, 'p')
  const first = await collect(log, 'a')
  assert.deepEqual(first, [[answer.id, false]])
  assert.deepEqual(await collect(log, 'b'), [[answer.id, false]], 'b gets it too, though a received it')
  assert.deepEqual(await collect(log, 'a'), [[answer.id, true]], 'a again: it received it and did not handle it')
  handle(log, answer, 'b')
  assert.deepEqual(await collect(log, 'a'), [], 'handled by anyone: no one is handed it again')
  const marks = readEvents(log).filter(e => e.type === 'workpad:received')
  assert.deepEqual(
    marks.map(m => m.by),
    ['a', 'b', 'a'],
    'each received mark says by whom',
  )
})

test("prune removes a page's events, and a follow goes on after it without passing anything on twice", async () => {
  const log = tempLog()
  reader(log, 'keep')
  reader(log, 'gone')
  agent(log, 'gone')
  reader(log, 'keep/below')
  const got: string[] = []
  const stop = follow(log, read(log).end, e => got.push(`${e.pad}:${e.type}`), FAST)
  reader(log, 'keep', 'before')
  await sleep(30)
  assert.equal(prune(log, 'gone'), 2)
  assert.deepEqual(
    readEvents(log).map(e => e.pad),
    ['keep', 'keep/below', 'keep'],
    'only exactly that page, not one that starts like it',
  )
  reader(log, 'keep', 'after')
  await sleep(40)
  stop()
  assert.deepEqual(got, ['keep:before', 'keep:after'], 'each new one once, before and after the rewrite')
  assert.equal(prune(log, 'gone'), 0, 'nothing left of it')
})

test("editEvent: an agent's event changes in place, its id and time kept; the reader's stays as sent", () => {
  const log = tempLog()
  const mine = appendEvent(log, { pad: 'p', type: 'chat:message', data: { chat: 'c', text: 'draft' } }, 'cli')
  const theirs = reader(log, 'p')
  const edited = editEvent(log, mine.id, { text: 'formatted' })
  assert.deepEqual(edited, { ...mine, data: { chat: 'c', text: 'formatted' } })
  assert.deepEqual(
    readEvents(log).map(e => e.id),
    [mine.id, theirs.id],
    'the same events, in the same order',
  )
  assert.throws(() => editEvent(log, theirs.id, { text: 'x' }), /the reader's/)
  assert.throws(() => editEvent(log, 'nope', {}), /no event nope/)
})

test("prune with a filter: one type of a page's events, or one event; the rest stays", () => {
  const log = tempLog()
  reader(log, 'p', 'pick')
  agent(log, 'p', 'chat:message')
  agent(log, 'p', 'chat:message')
  const one = reader(log, 'p', 'other')
  assert.equal(
    prune(log, 'p', e => e.type === 'chat:message'),
    2,
  )
  assert.deepEqual(
    readEvents(log).map(e => e.type),
    ['pick', 'other'],
  )
  assert.equal(
    prune(log, 'p', e => e.id === one.id),
    1,
  )
  assert.deepEqual(
    readEvents(log).map(e => e.type),
    ['pick'],
  )
})

test('a channel catching up skips the past someone received, never the reader’s; what it never had comes', async () => {
  const log = tempLog()
  const chat = forAgent(new Set(['chat:message']))
  const said = (by: string) => appendEvent(log, { pad: 'p', type: 'chat:message', data: {} }, 'cli', by)
  const old = said('b') // other agents' talk from before, received by one of them
  receive(log, old, 'c')
  const unread = said('b') // from before, received by nobody
  const answer = reader(log, 'p') // the reader's, received, not handled
  receive(log, answer, 'c')
  const sub = appendEvent(log, { pad: '', type: SUBSCRIBE, data: { channel: true } }, 'cli', 'a')
  const fresh = said('b')
  const since = hearing(readEvents(log)).since('a', 'p')
  assert.equal(since, sub.id)
  const got = (await backlog(log, {}, { agent: 'a', forAgent: chat, skipReceivedBefore: since! })).map(e => e.id)
  assert.deepEqual(got, [unread.id, answer.id, fresh.id])
  // without it (listen --wait), the past comes too
  const all = (await backlog(log, {}, { agent: 'z', forAgent: chat })).map(e => e.id)
  assert.ok(all.includes(old.id))
})

test('a channel hearing a page from its confirm on skips the backlog before it, the reader’s too; catching up hands it later', async () => {
  const log = tempLog()
  const chat = forAgent(new Set(['chat:message']))
  const old = reader(log, 'p', 'chat:message') // another session received it and left it
  receive(log, old, 'a')
  const waiting = reader(log, 'p') // received by nobody
  const mine = reader(log, 'p') // this agent had it before (a session before a resume), not handled
  receive(log, mine, 'b')
  const role = appendEvent(log, { pad: '', type: 'workpad:role', data: { role: null, values: {} } }, 'cli', 'b')
  const fresh = reader(log, 'p')
  const got = await backlog(log, {}, { agent: 'b', forAgent: chat, skipBefore: role.id })
  assert.deepEqual(got.map(e => e.id), [mine.id, fresh.id], 'what came after, and what it had')
  // the page taken up: the past it hasn't had, and nothing after
  const caught = await backlog(log, {}, { agent: 'b', forAgent: chat, upTo: role.id, follow: true })
  assert.deepEqual(caught.map(e => e.id), [old.id, waiting.id])
})

test('the pads no one follows: only the reader’s answers, and none another agent received', async () => {
  const log = tempLog()
  const chat = forAgent(new Set(['chat:message']))
  appendEvent(log, { pad: 'p', type: 'chat:message', data: {} }, 'cli', 'owner') // the page's agent talking
  const taken = reader(log, 'p') // its session received it, between turns
  receive(log, taken, 'owner')
  const mine = reader(log, 'p') // the coordinator had it before, and didn't handle it
  receive(log, mine, 'lead')
  const waiting = reader(log, 'p') // reached nobody
  const got: [string, boolean][] = []
  await handOut(log, {}, (e, again) => got.push([e.id, again]), {
    follow: false,
    agent: 'lead',
    forAgent: chat,
    readerOnly: true,
    notReceivedByOthers: true,
  })
  assert.deepEqual(got, [
    [mine.id, true],
    [waiting.id, false],
  ])
})

test('Hearing.since: a subscription through the channel, on the page, above it or on every page; none when the page is also the agent’s otherwise', () => {
  const log = tempLog()
  const sub = (page: string, data: Record<string, unknown> = {}) => appendEvent(log, { pad: page, type: SUBSCRIBE, data }, 'cli', 'a')
  assert.equal(hearing(readEvents(log)).since('a', 'design/x'), null, 'not subscribed')
  const above = sub('design', { channel: true })
  assert.equal(hearing(readEvents(log)).since('a', 'design/x'), above.id)
  assert.equal(hearing(readEvents(log)).since('a', 'designer'), null, 'design does not cover designer')
  sub('design/x')
  assert.equal(hearing(readEvents(log)).since('a', 'design/x'), null, 'made or listened on by name: all of it')
  assert.equal(hearing(readEvents(log)).since('b', 'design'), null, 'another agent')
})

test('a quiet chat message is handed to no agent, not even to a listen that asks for chat messages by name', async () => {
  const log = tempLog()
  const chat = forAgent(new Set(['chat:message']))
  const say = (text: string, quiet?: boolean, from?: 'cli') =>
    appendEvent(log, { pad: 'p', type: 'chat:message', data: { chat: 'c', text, ...(quiet ? { quiet } : {}) } }, from, from && 'worker')
  say('Read src/a.ts', true, 'cli')
  const theirs = say('done', false, 'cli')
  say('a status line of the reader’s side', true)
  const asked = say('why?')
  const ids = async (filter = {}) => (await backlog(log, filter, { agent: 'lead', forAgent: chat, mark: false })).map(e => e.id)
  assert.deepEqual(await ids(), [theirs.id, asked.id])
  assert.deepEqual(await ids({ type: 'chat:message' }), [theirs.id, asked.id])
  // following: one that comes later is passed over too
  const got: string[] = []
  const done = handOut(log, {}, e => got.push(e.id), { agent: 'lead', forAgent: chat, mark: false, count: 3, ...FAST })
  await sleep(20)
  say('Edited src/a.ts', true, 'cli')
  const next = say('and now?')
  assert.equal(await done, 3)
  assert.deepEqual(got, [theirs.id, asked.id, next.id])
})

test('appendEvent refuses a page id with `..`, as a request that is wrong (400)', () => {
  const file = tempLog()
  for (const page of ['../x', 'a/../../x', '..', 'a\\..\\x'])
    assert.throws(
      () => appendEvent(file, { pad: page, type: 'pick' }),
      (err: Error & { status?: number }) => err.status === 400 && /\.\./.test(err.message),
    )
  assert.equal(readEvents(file).length, 0)
  // a name with dots in it is a name
  assert.equal(appendEvent(file, { pad: 'a..b/c.d', type: 'pick' }).pad, 'a..b/c.d')
})
