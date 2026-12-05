import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { appendEvent, readEvents, SUBSCRIBE, UNSUBSCRIBE } from './events.ts'
import { checkRole, checkRoles, entryHears, fill, hearing, parseValues, placeholdersOf, ROLE, rolesOf } from './roles.ts'

const tempLog = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-roles-')), 'events.ndjson')

const ROLES = checkRoles(
  { coordinator: { hears: '*' }, worker: { hears: ['jobs/{job}/', 'own'] }, inbox: { hears: 'inbox' } },
  'config.ts',
)

test('entries: * every page, a folder its pages, a page itself, own the agent’s own', () => {
  const own = (p: string) => p === 'mine'
  assert.ok(entryHears('*', 'anything/at/all', own))
  assert.ok(entryHears('jobs/42/', 'jobs/42/plan', own))
  assert.ok(entryHears('jobs/42/', 'jobs/42/deep/review', own))
  assert.ok(!entryHears('jobs/42/', 'jobs/42', own), 'the folder, not a page of that name')
  assert.ok(!entryHears('jobs/42/', 'jobs/420/plan', own))
  assert.ok(entryHears('inbox', 'inbox', own))
  assert.ok(!entryHears('inbox', 'inbox/old', own), 'a page id is that page alone')
  assert.ok(entryHears('own', 'mine', own))
  assert.ok(!entryHears('own', 'theirs', own))
})

test('placeholders: filled from the values given; one without a value fills nothing', () => {
  assert.deepEqual(placeholdersOf(['jobs/{job}/', '{team}/{job}', 'own']), ['job', 'team'])
  assert.equal(fill('jobs/{job}/', { job: '42' }), 'jobs/42/')
  assert.equal(fill('{team}/{job}', { job: '42', team: 'web' }), 'web/42')
  assert.equal(fill('jobs/{job}/', {}), null)
})

test('config: roles are checked, with what is wrong said', () => {
  assert.deepEqual([...checkRoles(undefined, 'c.ts')], [])
  assert.deepEqual(ROLES.get('coordinator'), ['*'])
  assert.deepEqual(ROLES.get('worker'), ['jobs/{job}/', 'own'])
  const bad: [unknown, RegExp][] = [
    [[], /roles in c\.ts: an object of roles/],
    [{ 'a b': { hears: '*' } }, /role "a b" in c\.ts: name it with letters/],
    [{ w: '*' }, /role "w" in c\.ts: an object of roles/],
    [{ w: {} }, /role "w" in c\.ts: hears is/],
    [{ w: { hears: [] } }, /hears is/],
    [{ w: { hears: '*', listens: 'x' } }, /unknown field listens \(it has hears\)/],
    [{ w: { hears: [''] } }, /a non-empty string/],
    [{ w: { hears: [42] } }, /a non-empty string/],
    [{ w: { hears: 'jobs/*' } }, /'\*' stands alone/],
    [{ w: { hears: '/jobs/' } }, /no leading \//],
    [{ w: { hears: 'jobs/{job.x}/' } }, /a \{name\} is letters/],
    [{ w: { hears: 'jobs/{job/' } }, /a \{ without its \}/],
    [{ w: { hears: 'jobs//x' } }, /an empty, \. or \.\. folder/],
    [{ w: { hears: 'jobs/../x' } }, /an empty, \. or \.\. folder/],
    [{ w: { hears: 'my page' } }, /has a space/],
  ]
  for (const [roles, message] of bad) assert.throws(() => checkRoles(roles, 'c.ts'), message, JSON.stringify(roles))
})

test('a role given: one the config names, with every value it takes and no other', () => {
  checkRole(ROLES, 'worker', { job: '42' })
  checkRole(ROLES, 'coordinator', {})
  checkRole(ROLES, null, {})
  assert.throws(() => checkRole(ROLES, 'boss', {}), /no role boss: the config names coordinator, worker, inbox/)
  assert.throws(() => checkRole(new Map(), 'boss', {}), /the config names no roles/)
  assert.throws(() => checkRole(ROLES, 'worker', {}), /role worker takes job: --set job=<value>/)
  assert.throws(() => checkRole(ROLES, 'worker', { job: '42', team: 'x' }), /role worker takes no team \(it takes job\)/)
  assert.throws(() => checkRole(ROLES, 'coordinator', { job: '42' }), /role coordinator takes no job$/)
  assert.throws(() => checkRole(ROLES, 'worker', { job: '../x' }), /a value is letters/)
  assert.throws(() => checkRole(ROLES, null, { job: '42' }), /--set goes with --role/)
})

test('values: --set each, WORKPAD_SET split on spaces and commas; --set wins', () => {
  assert.deepEqual(parseValues([], 'job=42 team=web'), { job: '42', team: 'web' })
  assert.deepEqual(parseValues(['job=43'], 'job=42,team=web'), { job: '43', team: 'web' })
  assert.deepEqual(parseValues([], undefined), {})
  assert.throws(() => parseValues(['job'], undefined), /--set job: name=value/)
})

/** A log with these subscriptions and roles, appended in order. */
function logWith(
  steps: (
    | { sub: string; by: string; data?: Record<string, unknown> }
    | { role: string | null; by: string; values?: Record<string, string> }
    | { unsubscribe: string; page?: string }
  )[],
) {
  const log = tempLog()
  const ids: string[] = []
  for (const s of steps) {
    const e =
      'sub' in s
        ? appendEvent(log, { page: s.sub, type: SUBSCRIBE, ...(s.data && { data: s.data }) }, 'cli', s.by)
        : 'role' in s
          ? appendEvent(log, { page: '', type: ROLE, data: { role: s.role, values: s.values ?? {} } }, 'cli', s.by)
          : appendEvent(
              log,
              { page: '', type: UNSUBSCRIBE, data: { agent: s.unsubscribe, ...(s.page !== undefined && { page: s.page }) } },
              'cli',
              'x',
            )
    ids.push(e.id)
  }
  return { events: readEvents(log), ids }
}

test('hearing: no role, its subscriptions; no role and a confirmed channel, every page; a coordinator every page', () => {
  const { events } = logWith([
    { sub: 'mine', by: 'solo', data: { own: true } },
    { sub: 'mine', by: 'default', data: { own: true } },
    { role: null, by: 'default' },
    { role: 'coordinator', by: 'lead' },
  ])
  const h = hearing(events, ROLES)
  assert.ok(h.hears('solo', 'mine'))
  assert.ok(!h.hears('solo', 'later'), 'unconfirmed and no role: only what it subscribed to')
  assert.ok(h.hears('default', 'made/after/its/ping'))
  assert.ok(h.hears('lead', 'jobs/43/x'))
  assert.deepEqual(h.of('mine'), ['solo', 'default', 'lead'])
  assert.deepEqual(h.of('other'), ['default', 'lead'])
  assert.deepEqual(h.entries('default'), ['*'])
  assert.equal(h.entries('solo'), null)
})

test('hearing: a worker for job 42 hears jobs/42/ and its own pages, not jobs/43/; own only when the role hears own', () => {
  const { events } = logWith([
    { role: 'worker', by: 'w42', values: { job: '42' } },
    { sub: 'notes', by: 'w42', data: { own: true } },
    { role: 'inbox', by: 'clerk' },
    { sub: 'notes-2', by: 'clerk', data: { own: true } },
    { sub: 'asked', by: 'clerk' },
  ])
  const h = hearing(events, ROLES)
  assert.ok(h.hears('w42', 'jobs/42/x'))
  assert.ok(h.hears('w42', 'jobs/42/made/later'))
  assert.ok(h.hears('w42', 'notes'), 'its own')
  assert.ok(!h.hears('w42', 'jobs/43/x'))
  assert.ok(!h.hears('w42', 'inbox'))
  assert.deepEqual(h.entries('w42'), ['jobs/42/', 'own'])
  assert.ok(h.hears('clerk', 'inbox'))
  assert.ok(!h.hears('clerk', 'notes-2'), 'a role without own: the pages it made are not heard')
  assert.ok(h.hears('clerk', 'asked'), 'a page it listened on by name is')
  // a role the config no longer names hears nothing by it
  assert.ok(!hearing(events, new Map()).hears('w42', 'jobs/42/x'))
})

test('hearing: since — the role or the channel subscription it hears a page through; none for a page of its own', () => {
  const { events, ids } = logWith([
    { sub: 'mine', by: 'a', data: { own: true } },
    { role: 'worker', by: 'a', values: { job: '42' } },
    { sub: 'design', by: 'b', data: { channel: true } },
    { role: null, by: 'b' },
  ])
  const h = hearing(events, ROLES)
  assert.equal(h.since('a', 'jobs/42/x'), ids[1])
  assert.equal(h.since('a', 'mine'), null, 'its own: all of it')
  assert.equal(h.since('a', 'jobs/43/x'), null, 'not heard')
  assert.equal(h.since('b', 'design/x'), ids[2], 'the earliest that made it hear the page')
  assert.equal(h.since('b', 'other'), ids[3])
})

test('hearing: fresh — through a role’s * alone, from its event on; none once the page is taken up or named', () => {
  const { events, ids } = logWith([
    { sub: 'made', by: 'b', data: { own: true } },
    { role: null, by: 'b' },
    { sub: 'taken', by: 'b', data: { channel: true } },
    { sub: 'listened', by: 'b' },
    { role: 'coordinator', by: 'lead' },
    { role: 'worker', by: 'w', values: { job: '42' } },
    { sub: '', by: 'all', data: { channel: true } },
  ])
  const h = hearing(events, ROLES)
  assert.equal(h.fresh('b', 'old'), ids[1], 'no role, its channel confirmed: from its confirm')
  assert.equal(h.fresh('b', 'made'), null, 'a page it made: all of it')
  assert.equal(h.fresh('b', 'taken'), null, 'listen --channel --page: taken up')
  assert.equal(h.fresh('b', 'listened'), null, 'listen --page: taken up')
  assert.equal(h.fresh('lead', 'anything'), ids[4], "a coordinator's '*': from its role on")
  assert.equal(h.fresh('w', 'jobs/42/plan'), null, 'a role entry naming the folder: taken up')
  assert.equal(h.fresh('all', 'anything'), null, 'listen --channel without a page: taken up by name')
  assert.equal(h.fresh('nobody', 'old'), null, 'not heard')
  // the role's '*' still counts for since: a channel catches up from it where it is not fresh
  assert.equal(h.since('b', 'taken'), ids[1])
})

test('roles: the latest given counts; unsubscribing an agent from everything takes its role off', () => {
  const { events } = logWith([
    { role: 'worker', by: 'a', values: { job: '42' } },
    { role: 'coordinator', by: 'a' },
    { role: 'worker', by: 'b', values: { job: '1' } },
    { unsubscribe: 'b', page: 'x' },
    { role: 'worker', by: 'c', values: { job: '2' } },
    { unsubscribe: 'c' },
  ])
  const roles = rolesOf(events)
  assert.equal(roles.get('a')?.role, 'coordinator')
  assert.equal(roles.get('b')?.role, 'worker', 'one page taken off leaves the role')
  assert.equal(roles.get('c'), undefined)
})
