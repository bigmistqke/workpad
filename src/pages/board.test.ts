import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { IndexPage, IndexProject } from '../define.ts'
import { ACTIVE_FOR, byProject, byState, withoutPages } from './board.ts'

const NOW = Date.parse('2026-11-30T16:40:00Z')
const MIN = 60_000

/** A page whose file changed `minutesAgo`; `updatedAgo`: an agent's message or question on it since. */
function page(
  name: string,
  minutesAgo: number,
  waits: Partial<Pick<IndexPage, 'open' | 'unread' | 'unreceived'>> = {},
  updatedAgo = minutesAgo,
) {
  return {
    page: name,
    title: name,
    badges: '',
    url: `/x/${name}`,
    mtime: NOW - minutesAgo * MIN,
    updated: NOW - Math.min(minutesAgo, updatedAgo) * MIN,
    open: [],
    unread: 0,
    unreceived: 0,
    first: { question: null, unreceived: null, unread: null, any: null },
    ...waits,
  } satisfies IndexPage
}

function project(label: string, pages: IndexPage[]): IndexProject {
  const sorted = pages.toSorted((a, b) => b.updated - a.updated)
  return {
    entry: 'rg',
    group: label,
    name: '',
    label,
    dir: `/rg/${label}`,
    base: `/rg/${label}`,
    pages: sorted,
    active: sorted[0]?.updated ?? 0,
    chats: [],
  }
}

const develop = project('develop', [
  page('awaiting-you', 6, { open: ['a', 'b'], unread: 4 }),
  page('sessions', 20),
  page('old', 60 * 24),
])
const job = project('jobs › retry', [
  page('retry-requests', 120, { unread: 1 }),
  page('retry-state', 150),
  page('handed-in', 400, { unreceived: 1 }),
])
const quiet = project('jobs › tel-watch', [page('tel-watch', 60 * 5)])
const bare = project('worktrees › bare', [])
const alsoBare = project('worktrees › a-bare', [])
const projects = [develop, quiet, bare, job, alsoBare]

test('by state: what waits for the reader, what changed lately, the rest; each newest first', () => {
  const columns = byState(projects, NOW)
  const names = (cards: { page: IndexPage; project: IndexProject }[]) => cards.map(c => `${c.project.label}/${c.page.page}`)
  // an unanswered question or an unread message: waiting, however old; an answer nobody received waits for an agent: active
  assert.deepEqual(names(columns.waiting), ['develop/awaiting-you', 'jobs › retry/retry-requests'])
  assert.deepEqual(names(columns.active), ['develop/sessions', 'jobs › retry/retry-state', 'jobs › retry/handed-in'])
  assert.deepEqual(names(columns.quiet), ['jobs › tel-watch/tel-watch', 'develop/old'])
  assert.deepEqual(columns.waiting[0]!.waiting, { open: 2, unread: 4, unreceived: 0 })
  assert.deepEqual(columns.active.find(c => c.page.page === 'handed-in')!.waiting, { open: 0, unread: 0, unreceived: 1 })
})

test('by state: active is changed within the threshold, quiet after it', () => {
  const edge = project('p', [page('at', ACTIVE_FOR / MIN), page('past', ACTIVE_FOR / MIN + 1)])
  const columns = byState([edge], NOW)
  assert.deepEqual(
    columns.active.map(c => c.page.page),
    ['at'],
  )
  assert.deepEqual(
    columns.quiet.map(c => c.page.page),
    ['past'],
  )
  // another threshold
  assert.equal(byState([edge], NOW, 10 * MIN).active.length, 0)
})

test('by project: the projects with pages, newest first, with what waits on all their pages', () => {
  const columns = byProject(projects)
  assert.deepEqual(
    columns.map(c => c.project.label),
    ['develop', 'jobs › retry', 'jobs › tel-watch'],
  )
  assert.deepEqual(
    columns[0]!.cards.map(c => c.page.page),
    ['awaiting-you', 'sessions', 'old'],
  )
  // in a column, what waits for the reader first, however old, then the newest
  assert.deepEqual(
    columns[1]!.cards.map(c => c.page.page),
    ['retry-requests', 'retry-state', 'handed-in'],
  )
  assert.deepEqual(columns[0]!.waiting, { open: 2, unread: 4, unreceived: 0 })
  assert.deepEqual(columns[1]!.waiting, { open: 0, unread: 1, unreceived: 1 })
  assert.deepEqual(columns[2]!.waiting, { open: 0, unread: 0, unreceived: 0 })
})

test('projects without pages are in neither layout, but folded apart by name', () => {
  assert.deepEqual(
    withoutPages(projects).map(p => p.label),
    ['worktrees › a-bare', 'worktrees › bare'],
  )
  const columns = byState(projects, NOW)
  const all = [...columns.waiting, ...columns.active, ...columns.quiet]
  assert.ok(all.every(c => c.project.pages.length))
  assert.equal(all.length, 7)
})

test("a message or question on a page counts as its update, not only its file's change", () => {
  // its file a day old, an agent's message on it five minutes ago: active, and before a page edited ten minutes ago
  const p = project('p', [page('edited', 10), page('talked-on', 60 * 24, {}, 5)])
  const columns = byState([p], NOW)
  assert.deepEqual(
    columns.active.map(c => c.page.page),
    ['talked-on', 'edited'],
  )
  assert.deepEqual(
    byProject([p])[0]!.cards.map(c => c.page.page),
    ['talked-on', 'edited'],
  )
})
