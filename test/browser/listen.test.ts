// `workpad listen`: everything the agent hasn't handled at once; an answer printed before and not
// handled comes again, marked; `handled` (or a reply) handles it. Any number listen on a page, and
// each hears everything there, other agents' messages too, but its own.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { project, still, until } from './project.ts'

test('listen: a batch, again until handled', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::form{name=q}\n:button[Go]\n:::\n' } })
  t.after(() => proj.close())
  const log = path.join(proj.dir, '.workpad', 'events.ndjson')
  const answer = (id: string, data: Record<string, unknown> = {}, type = 'q') =>
    fs.appendFileSync(
      log,
      JSON.stringify({ id, ts: new Date().toISOString(), page: 'p', type, action: 'Go', data }) + '\n',
    )
  answer('a1')
  answer('a2')
  answer('c1', { chat: 'talk', text: 'a question' }, 'chat:message')

  const lines = (out: string) =>
    out
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
  const first = proj.run(['listen', '--wait', '--page', 'p'])
  assert.equal(first.status, 0)
  assert.deepEqual(
    lines(first.stdout).map(e => [e.id, !!e.again]),
    [
      ['a1', false],
      ['a2', false],
      ['c1', false],
    ],
    'all at once',
  )
  // the reader's chat message is not among those `handled` takes: its chat waits for a reply
  assert.match(first.stderr, /handle these on p .*workpad handled a1 a2`/)
  assert.match(first.stderr, /waiting for your reply on p: the chat talk/)
  // nor does `handled` take it, with others or alone: it names the reply, and marks none of them
  const refused = proj.run(['handled', 'a1', 'c1'])
  assert.equal(refused.status, 1)
  assert.equal(
    refused.stderr,
    `workpad: a chat message wants a reply in its chat: workpad append --page p --type chat:message --data '{"chat":"talk"}' --text-file -\n`,
  )
  assert.ok(!proj.events().some(e => e.type === 'workpad:handled'), 'none marked')

  // not handled: they come again, marked; a reply in the chat handles its question, `handled` the others
  assert.deepEqual(
    lines(proj.cli('listen', '--wait', '--page', 'p')).map(e => [e.id, e.again]),
    [
      ['a1', true],
      ['a2', true],
      ['c1', true],
    ],
  )
  proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'yes' }))
  proj.cli('handled', 'a1')
  const third = proj.run(['listen', '--wait', '--page', 'p'])
  assert.deepEqual(
    lines(third.stdout).map(e => e.id),
    ['a2'],
  )
  assert.doesNotMatch(third.stderr, /waiting for your reply/)
  proj.cli('handled', 'a2')

  // a comment, and the reader's reply in its thread (its chat, born about it), the same: a reply in
  // the thread handles both
  answer('m1', { quote: 'P', text: 'why?' }, 'comments:new')
  answer('b1', { chat: 'comment-m1', source: 'comments', about: 'm1' }, 'chat:new')
  answer('m2', { chat: 'comment-m1', text: 'well?' }, 'chat:message')
  const comments = proj.run(['listen', '--wait', '--page', 'p'])
  assert.deepEqual(lines(comments.stdout).map(e => e.id), ['m1', 'm2'])
  assert.match(comments.stderr, /waiting for your reply on p in the thread of the comment m1/)
  assert.match(comments.stderr, /waiting for your reply on p: the chat comment-m1/)
  assert.doesNotMatch(comments.stderr, /workpad handled/)
  const reply = `workpad append --page p --type chat:message --data '{"chat":"comment-m1"}' --text-file -`
  for (const [id, what] of [
    ['m1', 'a comment wants a reply in its thread'],
    ['m2', 'a chat message wants a reply in its chat'],
  ]) {
    const r = proj.run(['handled', id!])
    assert.equal(r.status, 1)
    assert.equal(r.stderr, `workpad: ${what}: ${reply}\n`)
  }
  proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'comment-m1', text: 'because' }))
  assert.equal(proj.run(['listen', '--wait', '--page', 'p', '--timeout', '2']).status, 2, 'nothing left')

})

test('listen: any number on a page, each hears every answer, and agents hear each other', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::form{name=q}\n:button[Go]\n:::\n' } })
  t.after(() => proj.close())
  const lines = (out: string) =>
    out
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
  const a = proj.spawn('listen', '--page', 'p', '--agent', 'a')
  const b = proj.spawn('listen', '--page', 'p', '--agent', 'b')
  const listening = async () => (await (await fetch(proj.url('api/wp/listeners?page=p'))).json()) as { agent: string }[]
  await until('both listen', async () => (await listening()).length === 2 || null)
  assert.deepEqual(
    (await listening()).map(l => l.agent).sort(),
    ['a', 'b'],
  )
  // the reader answers: both hear it
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id: 'r1', ts: new Date().toISOString(), page: 'p', type: 'q', action: 'Go', data: {} }) + '\n',
  )
  // a writes in a chat: b hears it, a does not
  proj.cli('append', '--agent', 'a', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'b?' }))
  await until('b has both', () => (lines(b.output()).length === 2 ? true : null))
  assert.deepEqual(
    lines(b.output()).map(e => e.type),
    ['q', 'chat:message'],
  )
  await until('a has the answer', () => (lines(a.output()).length === 1 ? true : null))
  await still()
  assert.deepEqual(
    lines(a.output()).map(e => e.id),
    ['r1'],
    'not its own message',
  )
  a.kill()
  b.kill()
})

test(
  'listen on several pages: listening on each, it ends with an answer from any of them',
  { timeout: 60000 },
  async t => {
    const FORM = '\n\n:::form{name=q}\n:button[Go]\n:::\n'
    const proj = await project({ pages: { a: `# A${FORM}`, b: `# B${FORM}`, c: `# C${FORM}` } })
    t.after(() => proj.close())
    const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
    const listening = async (page: string) => {
      const res = await fetch(proj.url(`api/wp/listeners?page=${page}`), { headers: { cookie: `wp-token=${token}` } })
      return ((await res.json()) as unknown[]).length > 0
    }
    const wait = proj.spawn('listen', '--wait', '--page', 'a', '--page', '.workpad/pages/b.md')
    await until('listening on a and b', async () => ((await listening('a')) && (await listening('b'))) || null)
    assert.equal(await listening('c'), false, 'not on a page it was not given')

    // an answer on c is not its; one on b ends it
    const log = path.join(proj.dir, '.workpad', 'events.ndjson')
    const answer = (id: string, page: string) =>
      fs.appendFileSync(
        log,
        JSON.stringify({ id, ts: new Date().toISOString(), page, type: 'q', action: 'Go', data: {} }) + '\n',
      )
    answer('onc', 'c')
    answer('onb', 'b')
    const code = await new Promise(r => wait.on('exit', r))
    assert.equal(code, 0)
    assert.deepEqual(
      wait
        .output()
        .trim()
        .split('\n')
        .map(l => JSON.parse(l).id),
      ['onb'],
    )

    // --page more than once is for wait and watch only
    const other = proj.run(['append', '--page', 'a', '--page', 'b', '--type', 'x'])
    assert.equal(other.status, 1)
    assert.match(other.stderr, /--page once/)
  },
)

test('listen runs on, printing each as it comes; --follow and a --timeout without --wait are refused', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::form{name=q}\n:button[Go]\n:::\n' } })
  t.after(() => proj.close())
  const log = path.join(proj.dir, '.workpad', 'events.ndjson')
  const answer = (id: string) =>
    fs.appendFileSync(log, JSON.stringify({ id, ts: new Date().toISOString(), page: 'p', type: 'q', action: 'Go', data: {} }) + '\n')

  const follow = proj.run(['listen', '--page', 'p', '--follow'])
  assert.equal(follow.status, 1)
  assert.match(follow.stderr, /runs on by itself: --wait stops at the first answer/)
  assert.equal(proj.run(['listen', '--page', 'p', '--timeout', '1']).status, 1, '--timeout goes with --wait')

  const run = proj.spawn('listen', '--page', 'p')
  t.after(() => run.kill())
  answer('a1')
  await until('the first printed', () => (run.output().includes('"a1"') ? true : null))
  answer('a2')
  await until('the second printed, by the same listen', () => (run.output().includes('"a2"') ? true : null))
  assert.equal(run.exitCode, null, 'still running')
})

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
  await until('the owner listens', () => listening('o', 'owner'))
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
  await until('it listens on p', () => listening('p', 'lead'))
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
