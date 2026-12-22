// A board that outlives its sessions: session A leaves things waiting on a page, session B confirms
// its channel later. B hears every page from its confirm on: what A left isn't pushed to it, nor
// counted at its turn's end; the confirm says it, with how to take the page up.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CommandContext, WpEvent } from './define.ts'
import { appendEvent, forAgent, handOut, readEvents, receive, SUBSCRIBE } from './events.ts'
import { hearing, ROLE } from './roles.ts'
import { projectStatus } from './status.ts'
import { answerLine, backlogText, describe, stopReminder, talkedForms, type ChannelState } from './agents.ts'
import { registerPlugins } from './chat-hooks.ts'
import commentsPlugin from '../plugins/comments/index.ts'

// as the config loader tells them (src/loader.ts): a comment wants a reply in its thread, and the
// notes plugin says what a message in one of its chats is about
registerPlugins([
  commentsPlugin(),
  {
    name: 'notes',
    events: { 'notes:new': { handOut: true, requires: ['text'], replyIn: e => `note-${e.id}` } },
    chats: {
      // every message of a note's chat is about the note: its own event's data
      context: (note, message) => ({
        say: `on ${note.data.wave} ${note.data.start}–${note.data.end} s (${note.data.file})`,
        show: message.id === note.id ? ':wave-at' : undefined,
      }),
    },
  },
])

const folders: string[] = []
after(() => {
  for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true })
})

const handedOut = forAgent(new Set(['chat:message', 'comments:new']))

/** A project with page x ("Plan X", form pick) and its log; `ctx` as the hooks and channels see it. */
function board() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-agents-'))
  folders.push(dir)
  const log = path.join(dir, 'events.ndjson')
  const status = () =>
    projectStatus({
      pages: [
        { id: 'x', file: path.join(dir, 'x.md'), title: 'Plan X', asks: ['pick'] },
        { id: 'y', file: path.join(dir, 'y.md'), title: 'y', asks: [] },
      ],
      events: readEvents(log),
      listeners: () => [],
      forAgent: handedOut,
      forReader: new Map([['chat:message', ['chat', 'text']]]),
    }).pages
  const ctx = {
    eventsFile: log,
    project: { wp: dir },
    status: async () => status(),
    hearing: async () => hearing(readEvents(log)),
  } as unknown as CommandContext
  return { log, ctx, status }
}

/** Session A made x, the reader wrote in its chat, A received it and left; the form is unanswered. */
function sessionALeft(log: string) {
  appendEvent(log, { page: 'x', type: SUBSCRIBE, data: { own: true } }, 'cli', 'A')
  const message = appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'pick', text: 'still there?' } })
  receive(log, message, 'A')
  const comment = appendEvent(log, { page: 'x', type: 'comments:new', data: { text: 'typo', quote: 'Plan' } })
  return { message, comment }
}

/** B confirms its channel without a role: every page, from now on. */
const confirm = (log: string, agent = 'B') =>
  appendEvent(log, { page: '', type: ROLE, data: { role: null, values: {} } }, 'cli', agent)

/** What B's channel hands out on x now, as the claude channel asks for it. */
async function pushed(log: string, agent = 'B'): Promise<WpEvent[]> {
  const heard = hearing(readEvents(log))
  const fresh = heard.fresh(agent, 'x')
  const since = heard.since(agent, 'x') ?? undefined
  const got: WpEvent[] = []
  await handOut(log, { page: 'x', exact: true }, e => got.push(e), {
    follow: false,
    mark: false,
    agent,
    forAgent: handedOut,
    ...(fresh ? { skipBefore: fresh } : { skipReceivedBefore: since }),
  })
  return got
}

test('a session confirming later is pushed nothing from before on a page it did not take up', async () => {
  const { log } = board()
  sessionALeft(log)
  confirm(log)
  assert.deepEqual(await pushed(log), [])
})

test('the confirm says what waits from before, by page, with the command that takes it up', async () => {
  const { log, status } = board()
  const { comment } = sessionALeft(log)
  confirm(log)
  const now = Date.now() + 3 * 3_600_000
  const text = backlogText(status(), readEvents(log), hearing(readEvents(log)), 'B', now)
  const lines = text.split('\n')
  assert.match(lines[0]!, /^Waiting from before you confirmed: not brought to you/)
  assert.match(lines[0]!, /`workpad thread <id>` reads one/)
  assert.equal(lines.length, 2, 'only x: y has nothing waiting')
  assert.equal(
    lines[1],
    `- x "Plan X": 1 open form, 1 chat message (3 h), 1 comment (3 h) → \`workpad listen --channel --pad x\`; latest: \`workpad thread ${comment.id}\``,
  )
  // nothing waiting: nothing said
  const empty = board()
  confirm(empty.log)
  assert.equal(backlogText([], readEvents(empty.log), hearing(readEvents(empty.log)), 'B'), '')
  // A made x: none of it is from before for A
  assert.equal(backlogText(status(), readEvents(log), hearing(readEvents(log)), 'A'), '')
})

test('an answer on that page after the confirm reaches the new session', async () => {
  const { log } = board()
  sessionALeft(log)
  confirm(log)
  const answer = appendEvent(log, { page: 'x', type: 'pick', data: { choice: 'pears' } })
  assert.deepEqual((await pushed(log)).map(e => e.id), [answer.id])
})

test('taking the page up hands out what waited there: listen --pad, or the channel catching up without agents’ talk', async () => {
  const { log } = board()
  const { message, comment } = sessionALeft(log)
  // A said something in x's chat before it left, which no one received
  const talk = appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'page', text: 'done, see above' } }, 'cli', 'A')
  const role = confirm(log)
  // `workpad listen --pad x` hands out from the whole log, as any listen does
  const listened: string[] = []
  await handOut(log, { page: 'x', exact: true }, e => listened.push(e.id), { follow: false, mark: false, agent: 'B', forAgent: handedOut })
  assert.deepEqual(listened, [message.id, comment.id, talk.id])
  // the page is B's now (listen --channel --pad x): the channel catches up with the past, once
  appendEvent(log, { page: 'x', type: SUBSCRIBE, data: { channel: true } }, 'cli', 'B')
  const heard = hearing(readEvents(log))
  assert.equal(heard.fresh('B', 'x'), null)
  const caught: string[] = []
  await handOut(log, { page: 'x', exact: true }, e => caught.push(e.id), {
    mark: false,
    agent: 'B',
    forAgent: handedOut,
    upTo: role.id,
    skipReceivedBefore: heard.since('B', 'x') ?? undefined,
    catchUp: true,
  })
  // the reader's message and comment wait for B; A's talk from before is not news to bring
  assert.deepEqual(caught, [message.id, comment.id])
  // what an agent says from then on comes as it comes
  const stop = new AbortController()
  const live: string[] = []
  const following = handOut(log, { page: 'x', exact: true }, e => live.push(e.id), {
    mark: false,
    agent: 'B',
    forAgent: handedOut,
    skipReceivedBefore: heard.since('B', 'x') ?? undefined,
    catchUp: true,
    interval: 20,
    signal: stop.signal,
  })
  const later = appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'page', text: 'back again' } }, 'cli', 'A')
  for (let i = 0; i < 100 && !live.includes(later.id); i++) await new Promise(r => setTimeout(r, 20))
  stop.abort()
  await following
  assert.deepEqual(live, [message.id, comment.id, later.id])
})

test('a catch-up ends where the page was taken up: an agent’s message written after, before the hand-out read the log, comes', async () => {
  const { log } = board()
  const { message, comment } = sessionALeft(log)
  const before = appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'page', text: 'done, see above' } }, 'cli', 'A')
  confirm(log)
  appendEvent(log, { page: 'x', type: SUBSCRIBE, data: { channel: true } }, 'cli', 'B')
  // B takes x up here; A answers before B's hand-out has read the log
  const takenAt = readEvents(log).at(-1)!.id
  const after = appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'page', text: 'and one more' } }, 'cli', 'A')
  const heard = hearing(readEvents(log))
  const caught: string[] = []
  await handOut(log, { page: 'x', exact: true }, e => caught.push(e.id), {
    follow: false,
    mark: false,
    agent: 'B',
    forAgent: handedOut,
    skipReceivedBefore: heard.since('B', 'x') ?? undefined,
    catchUp: true,
    catchUpTo: takenAt,
  })
  // A's talk from before is not brought; what A said once B listened is
  assert.ok(!caught.includes(before.id), 'the talk from before')
  assert.deepEqual(caught, [message.id, comment.id, after.id])
})

test("the new session's turn-end check names only what it was handed, not what the earlier session left", async () => {
  const { log, ctx } = board()
  sessionALeft(log)
  confirm(log)
  assert.equal(await stopReminder(ctx, 'B'), null, 'nothing of x is B’s')
  // A's turn-end check still names it: x is A's page
  const forA = await stopReminder(ctx, 'A')
  assert.match(forA!.reason, /On your pad x/)
  // an answer after the confirm is B's to see to
  appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'pick', text: 'now?' } })
  const forB = await stopReminder(ctx, 'B')
  assert.match(forB!.reason, /On your pad x: 1 answer no agent received/)
  assert.doesNotMatch(forB!.reason, /comment/, 'the old comment is not B’s')
})

test('a quiet message of the agent’s is no reply: the turn-end check still asks for one in its chat', async () => {
  const { log, ctx } = board()
  appendEvent(log, { page: 'x', type: SUBSCRIBE, data: { own: true } }, 'cli', 'A')
  const message = appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'talk', text: 'why?' } })
  receive(log, message, 'A')
  appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'talk', text: 'Read src/a.ts', quiet: true } }, 'cli', 'A')
  const left = await stopReminder(ctx, 'A')
  assert.match(left!.reason, /reply in the chat talk/)
  appendEvent(log, { page: 'x', type: 'chat:message', data: { chat: 'talk', text: 'because' } }, 'cli', 'A')
  assert.doesNotMatch((await stopReminder(ctx, 'A'))?.reason ?? '', /chat talk/, 'a reply ends it')
})

test('a quiet message in a form’s chat is no talk about it: the reminder doesn’t mark the form', () => {
  const quiet = { id: 'q', ts: '2026-12-07T10:00:00Z', page: 'x', type: 'chat:message', action: null, data: { chat: 'pick', text: 'Read a.ts', quiet: true }, from: 'cli' } as WpEvent
  const said = { ...quiet, id: 's', data: { chat: 'pick', text: 'Pino it is' } } as WpEvent
  assert.deepEqual(talkedForms([quiet], 'x', ['pick'], () => true), [])
  assert.deepEqual(talkedForms([quiet, said], 'x', ['pick'], () => true), ['pick'])
})

const at = (id: string, type: string, data: Record<string, unknown>, from?: 'cli'): WpEvent => ({
  id,
  ts: '2026-01-01T00:00:00Z',
  page: 'w',
  type,
  action: null,
  data,
  ...(from ? { from } : {}),
})

test("describe: a note and every message of its chat say what the note's plugin says it is about", () => {
  const note = at('n', 'notes:new', { text: 'listen here', wave: 'consonants', start: 0.57, end: 0.68, file: 'dry' })
  const born = at('b', 'chat:new', { chat: 'note-n', source: 'notes', about: 'n' })
  const reply = at('r', 'chat:message', { chat: 'note-n', text: 'and here?' })
  const log = [note, born, reply]
  assert.equal(describe(reply, log), 'chat note-n, on consonants 0.57–0.68 s (dry): "and here?"')
  assert.equal(describe(reply, () => log), 'chat note-n, on consonants 0.57–0.68 s (dry): "and here?"')
  assert.equal(describe(note, log), 'notes:new, on consonants 0.57–0.68 s (dry): "listen here", reply in chat note-n')
  assert.match(answerLine(reply, false, log), /^w: chat note-n, on consonants 0\.57–0\.68 s \(dry\): "and here\?" \(id r;/)
})

test('describe: a chat no plugin opened about an event of its own says only its text', () => {
  const reply = at('r', 'chat:message', { chat: 'talk', text: 'hi', start: 1 })
  assert.equal(describe(reply), 'chat talk: "hi"')
  // born of the page, or of a plugin about nothing: nothing to say
  assert.equal(describe(reply, [at('b', 'chat:new', { chat: 'talk', source: 'document' }), reply]), 'chat talk: "hi"')
  // born of another plugin about a note: that plugin is asked, not this one
  const note = at('n', 'notes:new', { text: 'x', start: 0 })
  assert.equal(describe(reply, [note, at('b', 'chat:new', { chat: 'talk', source: 'comments', about: 'n' }), reply]), 'chat talk: "hi"')
})

test("describe: a plugin's event with replyIn says what it holds and the chat to reply in", () => {
  const comment = { id: 'c1', ts: '', page: 'x', type: 'comments:new', action: null, data: { text: 'typo', quote: 'Plan', block: 2 } } as WpEvent
  assert.equal(describe(comment), 'comments:new (quote: "Plan", block: 2): "typo", reply in chat comment-c1')
})

test('the turn-end check proposes in order what can work: confirm a possible channel, else get one, then listen', async () => {
  const { log, ctx } = board()
  sessionALeft(log)
  confirm(log)
  const reason = async (channel?: ChannelState) =>
    (await stopReminder(ctx, 'A', channel ? { channel: async () => channel } : {}))!.reason
  const listen = 'workpad listen --wait --pad'
  // a channel that is set up and not confirmed: confirm it, and nothing else yet
  const possible = await reason({ kind: 'possible' })
  assert.match(possible, /set up but not confirmed: run `workpad agent ping --wait`/)
  assert.doesNotMatch(possible, new RegExp(listen))
  // none can work: how to get one first, the listen after it, for a session that stays without
  const none = await reason({ kind: 'none', how: 'run `workpad claude install`' })
  assert.match(none, /no channel: run `workpad claude install`; a session that stays without one: run `workpad listen --wait --pad/)
  assert.doesNotMatch(none, /agent ping/)
  // a confirmed channel brings the answers: a page it doesn't hear is taken on, never waited on
  const confirmed = await reason({ kind: 'confirmed' })
  assert.match(confirmed, /workpad listen --channel --pad .*\(it exits at once\)/)
  assert.doesNotMatch(confirmed, /agent ping|listen --wait/)
  // a harness that can't tell: as before
  assert.match(await reason(), /agent ping --wait` in the background if you haven't this session.*; else run `workpad listen --wait --pad/)
})

test('the turn-end check asks the server nothing for a session that hears no pad, and the channel only for a wait', async () => {
  const { log, ctx } = board()
  let asked = 0
  let channels = 0
  const counted = { ...ctx, status: async () => (asked++, ctx.status()) } as CommandContext
  const channel = async (): Promise<ChannelState> => (channels++, { kind: 'confirmed' })
  // C has no role and no subscription: nothing on any pad is its, so no status is asked
  sessionALeft(log)
  assert.equal(await stopReminder(counted, 'C', { channel }), null)
  assert.equal(asked, 0, 'no status asked')
  assert.equal(channels, 0, 'no channel asked')
  // A made x: its status is asked, and with something to wait for, its channel too
  assert.match((await stopReminder(counted, 'A', { channel }))!.reason, /On your pad x/)
  assert.equal(asked, 1)
  assert.equal(channels, 1)
})

test('a task list logged with --eta holds the turn-end stale reminder until its ETA', async () => {
  const { log, ctx } = board()
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
  /** A's task list `id`, last logged `min` minutes ago, with an ETA of `eta` seconds or none. */
  const logged = (id: string, min: number, eta: number | null) =>
    fs.appendFileSync(
      log,
      JSON.stringify({ id: `u-${id}`, ts: ago(min), page: 'x', type: 'task:update', action: null, by: 'A', from: 'cli', data: { id, n: null, total: null, note: 'waiting for a review', state: 'running', eta } }) + '\n',
    )
  logged('review', 20, 4 * 3600)
  assert.equal(await stopReminder(ctx, 'A'), null, '20 min into a 4 h ETA: not stale')
  logged('quick', 20, null)
  assert.match((await stopReminder(ctx, 'A'))!.reason, /Your task list quick on pad x is stale/, 'without one, stale after 15 min')
  assert.doesNotMatch((await stopReminder(ctx, 'A'))!.reason, /task list review/)
  logged('late', 5 * 60, 4 * 3600)
  assert.match((await stopReminder(ctx, 'A'))!.reason, /Your task list late on pad x is stale/, 'past its ETA it is said')
})
