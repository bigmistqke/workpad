// `workpad listen` and the pages it takes: `--unfollowed`, those no one follows; and a page that
// show or check follows, whose waiting answer the next listen hands out once.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { START, project, until } from './project.ts'
import { forAgent, handOut, readEvents } from '../../src/events.ts'
import { hearing } from '../../src/roles.ts'

test('listen --unfollowed in a project of its own: its pages no one follows; --wait stops with what came', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::form{name=q}\n:button[Go]\n:::\n', o: '# O\n' } })
  t.after(() => proj.close())
  const log = path.join(proj.dir, '.workpad', 'events.ndjson')
  const answer = (id: string, page = 'p') =>
    fs.appendFileSync(log, JSON.stringify({ id, ts: new Date().toISOString(), page, type: 'q', action: 'Go', data: {} }) + '\n')
  const listening = async (page: string, agent: string) =>
    ((await (await fetch(proj.url(`api/wp/listeners?page=${page}`))).json()) as { agent: string }[]).some(l => l.agent === agent)
      ? true
      : null
  assert.equal(proj.run(['listen', '--unfollowed', '--page', 'p']).status, 1, 'no --page with it')

  // its session listens on o: only p is taken
  const own = proj.spawn('listen', '--page', 'o', '--agent', 'owner')
  t.after(() => own.kill())
  await until('the owner listens', () => listening('o', 'owner'), START)
  answer('a1')
  answer('b1', 'o')
  await until('the owner has b1', () => (own.output().includes('"b1"') ? true : null))
  const waited = proj.run(['listen', '--unfollowed', '--wait', '--agent', 'lead'])
  assert.equal(waited.status, 0, waited.stderr)
  const got = waited.stdout
    .trim()
    .split('\n')
    .map(l => JSON.parse(l))
  assert.deepEqual(
    got.map(e => e.id),
    ['a1'],
    "not the owner's",
  )
  assert.equal(got[0].project, undefined, 'its own project: no project or url said')
  assert.ok(proj.events().some(e => e.type === 'workpad:received' && e.data.event === 'a1' && e.by === 'lead'))
  proj.run(['handled', 'a1', '--agent', 'lead'])

  // with nothing waiting it blocks until the next one comes
  const next = proj.spawn('listen', '--unfollowed', '--wait', '--agent', 'lead')
  await until('it listens on p', () => listening('p', 'lead'), START)
  answer('a2')
  const code = await new Promise<number | null>(r => (next.exitCode !== null ? r(next.exitCode) : next.on('exit', r)))
  assert.equal(code, 0)
  assert.equal(JSON.parse(next.output().trim()).id, 'a2')
})

test(
  'a page written directly and answered before anyone follows it: show and check follow it, and listen hands the answer that waited once',
  { timeout: 60000 },
  async t => {
    const proj = await project()
    t.after(() => proj.close())
    const FORM = '# W\n\n:::form{name=q}\n:button[Go]\n:::\n'
    const answer = (page: string, id: string) =>
      fs.appendFileSync(
        path.join(proj.dir, '.workpad', 'events.ndjson'),
        JSON.stringify({ id, ts: new Date().toISOString(), page, type: 'q', action: 'Go', data: {} }) + '\n',
      )
    const subscribed = (page: string, by: string) =>
      proj.events().filter(e => e.type === 'workpad:subscribe' && e.page === page && e.by === by).length
    for (const via of ['show', 'check']) {
      const page = `by-${via}`
      proj.page(page, FORM)
      answer(page, `${via}1`)
      // nobody says who runs it: it follows nothing, and says nothing about it
      const anon = proj.run([via, page])
      assert.equal(anon.status, 0, anon.stderr)
      assert.doesNotMatch(anon.stderr, /follow/)
      assert.ok(!proj.events().some(e => e.type === 'workpad:subscribe' && e.page === page))

      const env = { WORKPAD_AGENT: 'a1' }
      const first = proj.run([via, page], { env })
      assert.equal(first.status, 0, first.stderr)
      assert.equal(
        first.stderr,
        `you follow ${page} now; nothing of yours listens on it here: \`workpad listen --wait --page .workpad/pages/${page}.md\` brings the 1 answer waiting there, then what the reader sends\n`,
      )
      assert.equal(subscribed(page, 'a1'), 1)
      const status = (await (await fetch(proj.url(`api/wp/status?page=${page}`))).json()) as { subscribers: string[] }[]
      assert.deepEqual(status[0]!.subscribers, ['a1'])

      // a second time: followed already, one subscription
      assert.match(proj.run([via, page], { env }).stderr, new RegExp(`^you follow ${page}; `))
      assert.equal(subscribed(page, 'a1'), 1)

      // the answer that waited comes in the next batch, once
      const got = proj.run(['listen', '--wait', '--page', page, '--timeout', '3'], { env })
      assert.equal(got.status, 0, got.stderr)
      const lines = got.stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(l => JSON.parse(l))
      assert.deepEqual(
        lines.map(e => [e.id, !!e.again]),
        [[`${via}1`, false]],
      )
      proj.run(['handled', `${via}1`], { env })
      assert.equal(proj.run(['listen', '--wait', '--page', page, '--timeout', '2'], { env }).status, 2, 'nothing left')
    }
    // a check of every page follows none of them
    assert.equal(proj.run(['check'], { env: { WORKPAD_AGENT: 'a2' } }).status, 0)
    assert.ok(!proj.events().some(e => e.type === 'workpad:subscribe' && e.by === 'a2'))
  },
)

test(
  'an agent that adds to and checks a page another agent follows follows it from then on: what the other received is not replayed to it',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { shared: '# S\n\n:::form{name=q}\n:button[Go]\n:::\n' } })
    t.after(() => proj.close())
    const log = path.join(proj.dir, '.workpad', 'events.ndjson')
    const owner = { WORKPAD_AGENT: 'owner' }
    assert.equal(proj.run(['check', 'shared'], { env: owner }).status, 0)
    // the reader answered yesterday; the owner received it
    for (const id of ['old1', 'old2'])
      fs.appendFileSync(log, JSON.stringify({ id, ts: new Date().toISOString(), page: 'shared', type: 'q', action: 'Go', data: {} }) + '\n')
    assert.equal(proj.run(['listen', '--wait', '--page', 'shared', '--timeout', '3'], { env: owner }).status, 0)

    // two more agents each add a form to it and check it
    for (const agent of ['b', 'c']) {
      const env = { WORKPAD_AGENT: agent }
      const added = proj.run(['add', 'shared', '--file', '-'], { env, input: `:::form{name=${agent}}\n:button[Go]\n:::\n` })
      assert.equal(added.status, 0, added.stderr)
      assert.ok(!proj.events().some(e => e.type === 'workpad:subscribe' && e.by === agent), 'add follows nothing')
      assert.equal(proj.run(['check', 'shared'], { env }).status, 0)
      // as its channel hands out what waits: nothing of what the owner received
      const heard = hearing(readEvents(log))
      assert.ok(heard.hears(agent, 'shared'))
      const fresh = heard.fresh(agent, 'shared')
      assert.ok(fresh, `${agent} hears it from then on`)
      const got: string[] = []
      await handOut(log, { page: 'shared', exact: true }, e => got.push(e.id), {
        follow: false,
        mark: false,
        agent,
        forAgent: forAgent(new Set(['q'])),
        skipBefore: fresh,
      })
      assert.deepEqual(got, [], `${agent} is replayed nothing`)
      // a second check: still one subscription
      proj.run(['check', 'shared'], { env })
      assert.equal(proj.events().filter(e => e.type === 'workpad:subscribe' && e.by === agent).length, 1)
    }
  },
)
