// A page that moves keeps its history: the log is read through its moves (moves.ts), never rewritten.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MOVED, currentId, followMoves, movedTo } from './moves.ts'
import { movePage, movedLine } from './move.ts'
import { appendEvent, handOut, prune, read } from './events.ts'
import { projectStatus, subscriptions } from './status.ts'
import type { WpEvent } from './define.ts'

const ev = (id: string, page: string, type = 'pick', extra: Partial<WpEvent> = {}): WpEvent => ({
  id,
  ts: '1',
  page,
  type,
  action: null,
  data: {},
  ...extra,
})
const mv = (id: string, from: string, to: string): WpEvent => ev(id, to, MOVED, { data: { from }, from: 'cli' })
const pages = (events: WpEvent[]) => Object.fromEntries(followMoves(events).map(e => [e.id, e.page]))

test('followMoves: the events before a move follow it, along a chain; those after stay with the old id', () => {
  const log = [ev('1', 'a'), mv('m1', 'a', 'b'), ev('2', 'b'), mv('m2', 'b', 'c'), ev('3', 'c'), ev('4', 'other')]
  assert.deepEqual(pages(log), { 1: 'c', m1: 'c', 2: 'c', m2: 'c', 3: 'c', 4: 'other' })
  assert.equal(movedTo(followMoves(log), 'a'), 'c')
  assert.equal(movedTo(followMoves(log), 'b'), 'c')
  assert.equal(movedTo(followMoves(log), 'c'), null)
  // nothing moved: the same events
  const still = [ev('1', 'a')]
  assert.equal(followMoves(still), still)
})

test('followMoves: a page made again at the old id is a new page, its events its own', () => {
  const log = [ev('1', 'a'), mv('m1', 'a', 'b'), ev('2', 'a'), ev('3', 'b')]
  assert.deepEqual(pages(log), { 1: 'b', m1: 'b', 2: 'a', 3: 'b' })
  // and moved in turn, it takes only what is its own
  const again = [...log, mv('m2', 'a', 'z')]
  assert.deepEqual(pages(again), { 1: 'b', m1: 'b', 2: 'z', 3: 'b', m2: 'z' })
  // the old id now means the page moved away from it last
  assert.equal(movedTo(followMoves(again), 'a'), 'z')
  // an id named now: the page there, when there is one; else where the page went
  const events = followMoves(log)
  assert.equal(currentId(events, 'a', () => true), 'a')
  assert.equal(currentId(events, 'a', () => false), 'b')
  assert.equal(currentId(events, 'nowhere', () => false), 'nowhere')
})

test('followMoves: a cycle is no loop; each move applies once, in order', () => {
  // a → b, then back: what was on a is on a again
  const back = [ev('1', 'a'), mv('m1', 'a', 'b'), ev('2', 'b'), mv('m2', 'b', 'a')]
  assert.deepEqual(pages(back), { 1: 'a', m1: 'a', 2: 'a', m2: 'a' })
  assert.equal(movedTo(followMoves(back), 'a'), null, 'it came back')
  assert.equal(movedTo(followMoves(back), 'b'), 'a')
  // a swap through a third id
  const swap = [ev('1', 'a'), ev('2', 'b'), mv('m1', 'a', 't'), mv('m2', 'b', 'a'), mv('m3', 't', 'b')]
  assert.deepEqual(pages(swap), { 1: 'b', 2: 'a', m1: 'b', m2: 'a', m3: 'b' })
  // a move named a page moved earlier, not later: its events stay
  const before = [ev('1', 'a'), mv('m1', 'd', 'e'), mv('m2', 'a', 'd')]
  assert.deepEqual(pages(before), { 1: 'd', m1: 'e', m2: 'd' })
})

test('followMoves: an unsubscribe from the old id is from the page, wherever it went', () => {
  const sub = ev('s', 'a', 'workpad:subscribe', { from: 'cli', by: 'lead' })
  const unsub = ev('u', '', 'workpad:unsubscribe', { from: 'cli', by: 'lead', data: { agent: 'lead', page: 'a' } })
  const live = (events: WpEvent[]) => subscriptions(followMoves(events)).map(e => `${e.by}@${e.page}`)
  assert.deepEqual(live([sub, mv('m', 'a', 'b')]), ['lead@b'])
  assert.deepEqual(live([sub, unsub, mv('m', 'a', 'b')]), [])
})

test('status and unread across a move: the answer and the agent\'s unread message count on the new id', () => {
  const answer = ev('a1', 'scratch/x', 'pick')
  const message = ev('c1', 'scratch/x', 'chat:message', { from: 'cli', data: { chat: 'page', text: 'hi' } })
  const sub = ev('s1', 'scratch/x', 'workpad:subscribe', { from: 'cli', by: 'lead' })
  const events = followMoves([sub, answer, message, mv('m', 'scratch/x', 'docs/x')])
  const s = projectStatus({
    pages: [{ id: 'docs/x', file: '/p/docs/x.md', title: 'x', asks: ['pick'], chats: ['page'] }],
    events,
    listeners: () => [],
    forAgent: () => true,
    forReader: new Map([['chat:message', ['text']]]),
  })
  const p = s.pages[0]!
  assert.deepEqual(
    p.questions.map(q => [q.name, q.state]),
    [['pick', 'pending']],
  )
  assert.deepEqual(
    p.unread.map(e => e.id),
    ['c1'],
  )
  assert.deepEqual(p.subscribers, ['lead'])
  assert.equal(s.lastAnswered('docs/x'), '1')
  assert.equal(s.lastAnswered('scratch/x'), null)
})

/** A project's .workpad folder in a temporary folder: its pages and its log. */
function tmpProject(t: { after(fn: () => void): void }) {
  const wp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-moves-'))
  t.after(() => fs.rmSync(wp, { recursive: true, force: true }))
  const proj = { pagesDir: path.join(wp, 'pages'), eventsFile: path.join(wp, 'events.ndjson') }
  fs.mkdirSync(proj.pagesDir)
  const page = (id: string) => {
    fs.mkdirSync(path.dirname(path.join(proj.pagesDir, `${id}.md`)), { recursive: true })
    fs.writeFileSync(path.join(proj.pagesDir, `${id}.md`), `# ${id}\n`)
  }
  return { proj, page }
}

test('movePage: the file moves, one event is appended, the log is not rewritten; what follows is said', t => {
  const { proj, page } = tmpProject(t)
  page('scratch/notes')
  page('taken')
  appendEvent(proj.eventsFile, { page: 'scratch/notes', type: 'pick', data: { why: 'x' } })
  appendEvent(proj.eventsFile, { page: 'scratch/notes', type: 'pick', data: { why: 'y' } })
  appendEvent(proj.eventsFile, { page: 'scratch/notes', type: 'comments:new', data: { quote: 'a', text: 'b' } })
  appendEvent(proj.eventsFile, { page: 'scratch/notes', type: 'chat:message', data: { chat: 'page', text: 'c' } })
  appendEvent(proj.eventsFile, { page: 'scratch/notes', type: 'chat:message', data: { chat: 'page', text: 'd' } }, 'cli')
  const before = fs.readFileSync(proj.eventsFile, 'utf8')
  const moved = movePage(proj, 'scratch/notes', 'docs/notes', 'lead')
  assert.equal(movedLine(moved.from, moved.to, moved.follows), 'moved scratch/notes → docs/notes: 1 comment, 1 chat, 2 answers follow it')
  assert.ok(fs.existsSync(path.join(proj.pagesDir, 'docs/notes.md')))
  assert.ok(!fs.existsSync(path.join(proj.pagesDir, 'scratch/notes.md')))
  const after = fs.readFileSync(proj.eventsFile, 'utf8')
  assert.ok(after.startsWith(before), 'the log only grew')
  assert.equal(after.slice(before.length).trim().split('\n').length, 1, 'by one event')
  assert.deepEqual(JSON.parse(after.slice(before.length)).data, { from: 'scratch/notes' })
  assert.ok(read(proj.eventsFile).events.every(e => e.page === 'docs/notes'))
  // refused: onto a page, from no page, a repository file
  assert.throws(() => movePage(proj, 'docs/notes', 'taken'), /there is a page taken already/)
  assert.throws(() => movePage(proj, 'scratch/notes', 'x'), /there is no page scratch\/notes/)
  assert.throws(() => movePage(proj, '-/README.md', 'x'), /a file of the repository/)
  assert.throws(() => movePage(proj, 'docs/notes', '../out'), /a page is named like/)
  assert.equal(movedLine('a', 'b', { comments: 0, chats: 0, answers: 0 }), 'moved a → b: nothing was said on it yet')
})

test('appending for the old id reaches the moved page, until a page is made there again', t => {
  const { proj, page } = tmpProject(t)
  page('a')
  movePage(proj, 'a', 'b')
  assert.equal(appendEvent(proj.eventsFile, { page: 'a', type: 'pick' }).page, 'b')
  page('a')
  assert.equal(appendEvent(proj.eventsFile, { page: 'a', type: 'pick' }).page, 'a')
  assert.deepEqual(
    read(proj.eventsFile).events.map(e => e.page),
    ['b', 'b', 'a'],
  )
})

test('prune after a move takes what the page had before it moved, and the move; a new page at the old id keeps its own', t => {
  const { proj, page } = tmpProject(t)
  page('a')
  appendEvent(proj.eventsFile, { page: 'a', type: 'pick' })
  movePage(proj, 'a', 'b')
  page('a')
  appendEvent(proj.eventsFile, { page: 'a', type: 'other' })
  appendEvent(proj.eventsFile, { page: 'b', type: 'pick' })
  assert.equal(prune(proj.eventsFile, 'b'), 3)
  assert.deepEqual(
    read(proj.eventsFile).events.map(e => [e.page, e.type]),
    [['a', 'other']],
  )
})

test('handOut on the old id goes on to the new one when the page moves while it follows', async t => {
  const { proj, page } = tmpProject(t)
  page('a')
  const got: string[] = []
  const stop = new AbortController()
  const done = handOut(proj.eventsFile, { page: 'a', exact: true }, e => void got.push(`${e.page}:${e.data.n}`), {
    interval: 20,
    signal: stop.signal,
    mark: false,
  })
  appendEvent(proj.eventsFile, { page: 'a', type: 'pick', data: { n: 1 } })
  await new Promise(r => setTimeout(r, 100))
  movePage(proj, 'a', 'b')
  await new Promise(r => setTimeout(r, 100))
  appendEvent(proj.eventsFile, { page: 'b', type: 'pick', data: { n: 2 } })
  await new Promise(r => setTimeout(r, 100))
  stop.abort()
  await done
  assert.deepEqual(got, ['a:1', 'b:2'])
})
