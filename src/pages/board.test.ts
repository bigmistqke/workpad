import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { IndexPage, IndexProject } from '../define.ts'
import { ACTIVE_FOR, byLabel, byProject, byState, entriesOf, serversOf, labelHue, labelsInUse, spreadHues, withoutPages } from './board.ts'

const NOW = Date.parse('2026-11-30T16:40:00Z')
const MIN = 60_000

/** A page whose file changed `minutesAgo`; `updatedAgo`: an agent's message or question on it since. */
function page(
  name: string,
  minutesAgo: number,
  waits: Partial<Pick<IndexPage, 'open' | 'unread' | 'unreceived' | 'labels'>> = {},
  updatedAgo = minutesAgo,
) {
  return {
    page: name,
    title: name,
    badges: '',
    labels: [],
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

test('by label: a column per label, most pages first; a page with two in both; those without one last', () => {
  const a = project('a', [
    page('chat-height', 10, { labels: ['design', 'chat'] }),
    page('wide', 20, { labels: ['design'] }),
    page('flex', 30, { labels: ['done'] }),
    page('plain', 40),
  ])
  const b = project('b', [page('store', 5, { labels: ['chat'], unread: 1 }), page('layout', 50, { labels: ['design'] })])
  const columns = byLabel([a, b])
  assert.deepEqual(
    columns.map(c => [c.label, c.cards.map(x => x.page.page)]),
    [
      ['design', ['chat-height', 'wide', 'layout']],
      // what waits for the reader first, as in every column
      ['chat', ['store', 'chat-height']],
      ['done', ['flex']],
      [null, ['plain']],
    ],
  )
  assert.deepEqual(labelsInUse([a, b]), ['design', 'chat', 'done'])
  // no page without a label: no column for them
  assert.deepEqual(byLabel([b]).map(c => c.label), ['chat', 'design'])
  assert.deepEqual(byLabel([]), [])
})

test("a label's hue comes from its name: the same word the same hue, words apart mostly apart", () => {
  assert.equal(labelHue('design'), labelHue('design'))
  for (const word of ['design', 'chat', 'done', '', 'désign', 'a long label with spaces']) {
    const hue = labelHue(word)
    assert.ok(Number.isInteger(hue) && hue >= 0 && hue < 360, `${word}: ${hue}`)
  }
  const hues = new Set(['design', 'chat', 'review', 'done', 'open', 'parked', 'layout', 'bug'].map(labelHue))
  assert.ok(hues.size >= 7, `${hues.size} hues for 8 words`)
})

test("the overview's entries: in the order their projects come, each counted, an ssh entry's state with it, even before it lists a project", () => {
  const of = (entry: string, label: string): IndexProject => ({ ...project(label, []), entry })
  const up = { name: 'mini', url: 'http://localhost:4779', state: 'up' as const }
  const connecting = { name: 'ci', url: 'http://localhost:4780', state: 'connecting' as const }
  assert.deepEqual(entriesOf([of('gh', 'a'), of('mini', 'b'), of('gh', 'c')], [up, connecting]), [
    { name: 'gh', projects: 2 },
    { name: 'mini', projects: 1, remote: up },
    { name: 'ci', projects: 0, remote: connecting },
  ])
  assert.deepEqual(entriesOf([of('gh', 'a')]), [{ name: 'gh', projects: 1 }])
})

test("the overview's servers: the root first, then each remote with its pages and state, even one that lists nothing yet", () => {
  const some = (n: number) => project('x', Array.from({ length: n }, (_, i) => page(`p${i}`, 5)))
  const local = { ...some(2), entry: 'gh' }
  const remote = { ...some(1), entry: 'mini', url: 'http://localhost:4779/' }
  const up = { name: 'mini', url: 'http://localhost:4779', state: 'up' as const }
  const none = { name: 'dev', url: '', local: true as const, state: 'down' as const, error: 'no server running' }
  assert.deepEqual(serversOf([local, remote], [up, none]), [
    { name: 'root', pages: 2 },
    { name: 'mini', pages: 1, remote: up },
    { name: 'dev', pages: 0, remote: none },
  ])
  assert.deepEqual(serversOf([local]), [{ name: 'root', pages: 2 }])
})

test('names whose hues collide are spread apart, the earlier keeping its own', () => {
  const distance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
  // gh and mini hash to hues a few degrees apart
  assert.ok(distance(labelHue('gh'), labelHue('mini')) < 30)
  const hues = spreadHues(['gh', 'mini'])
  assert.equal(hues.get('gh'), labelHue('gh'))
  assert.ok(distance(hues.get('gh')!, hues.get('mini')!) >= 30)
  // a name far from the others keeps its own hue
  const many = spreadHues(['gh', 'mini', 'ci', 'jobs', 'work'])
  const all = [...many.values()]
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) assert.ok(distance(all[i], all[j]) >= 30, `${all[i]} and ${all[j]}`)
  // adding a name after the others moves none of theirs
  const more = spreadHues(['gh', 'mini', 'ci', 'jobs', 'work', 'next'])
  for (const name of ['gh', 'mini', 'ci', 'jobs', 'work']) assert.equal(more.get(name), many.get(name))
})
