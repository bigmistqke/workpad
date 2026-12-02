import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { Command } from '../../src/define.ts'
import { refusal } from './doors.ts'
import { createRunner, Refused, type Result } from './runner.ts'
import { number, render, renderError, table } from './views.ts'

test('views: a table of the rows, every key a column unless columns say; a row new since the last run lights up', () => {
  const rows = [
    { iid: '!2152', title: 'theme <tokens>' },
    { iid: '!2145', title: 'goldens', age: 5 },
  ]
  const first = render(table(rows))
  assert.match(first.html, /<th>iid<\/th><th>title<\/th><th>age<\/th>/)
  assert.match(first.html, /theme &lt;tokens&gt;/, 'escaped')
  assert.doesNotMatch(first.html, /changed/, 'nothing lights up the first time')
  const next = render(table([rows[0], { iid: '!2145', title: 'goldens', age: 6 }]), first.keys)
  assert.equal((next.html.match(/class="changed"/g) ?? []).length, 1, 'the row that changed')
  assert.match(render(table(rows, { columns: ['title'] })).html, /<thead><tr><th>title<\/th><\/tr>/)
  assert.match(render(table([])).html, /no rows/)
  assert.throws(() => table('rows' as any), /rows is a list/)
})

test('views: a number with its trend, from the values before it or the change', () => {
  const up = render(number(12, { label: 'open MRs', trend: [9, 10] })).html
  assert.match(up, /class="value">12</)
  assert.match(up, /trend up[^>]*>▲ \+2</)
  assert.match(up, /open MRs/)
  assert.match(render(number(3, { trend: -4 })).html, /trend down[^>]*>▼ −4</)
  assert.match(render(number(3, { trend: 0 })).html, /trend flat/)
  assert.doesNotMatch(render(number(3)).html, /trend/)
  assert.throws(() => number(1, { trend: 'up' as any }), /trend is/)
})

test('views: anything else as text, an object as JSON; an error as its message', () => {
  assert.match(render('3 waiting').html, /<p class="text">3 waiting<\/p>/)
  assert.match(render(42).html, /<p class="text">42<\/p>/)
  assert.match(render({ a: 1 }).html, /<pre class="text">\{\n {2}&quot;a&quot;: 1\n\}<\/pre>/)
  assert.match(render(undefined).html, /returned nothing/)
  assert.match(renderError(new Error('ctx.run("x"): refused')), /role="alert">ctx.run\(&quot;x&quot;\): refused</)
  assert.match(renderError(new TypeError('x is not a function')), /TypeError: x is not a function/)
})

test('doors: reads go ahead; a write only under write, with the token; an unknown call is said', () => {
  assert.equal(refusal('forms', 'read', false), null)
  assert.equal(refusal('hold', 'read', true)?.status, 403)
  assert.match(refusal('hold', 'read', true)!.message, /may only read .*wb: 'write'/)
  assert.match(refusal('settle', 'write', false)!.message, /needs the project's token/)
  assert.equal(refusal('settle', 'write', true), null)
  assert.equal(refusal('fetch', 'write', true)?.status, 404)
})

const command = (c: Partial<Command>): Command => ({ description: '', run: () => null, ...c })

test('runner: a live command runs on the first ask, is kept, runs afresh on fresh; asks while it runs share the run', async () => {
  let runs = 0
  const pushed: Result[] = []
  const runner = createRunner({
    commands: () => ({ mrs: command({ live: true }), deploy: command({}) }),
    run: async name => {
      runs++
      await new Promise(r => setTimeout(r, 10))
      return { name, runs }
    },
    push: r => pushed.push(r),
  })
  const [a, b] = await Promise.all([runner.ask('mrs'), runner.ask('mrs')])
  assert.equal(runs, 1, 'one run for both')
  assert.deepEqual(a.result, { name: 'mrs', runs: 1 })
  assert.equal(a, b)
  assert.equal((await runner.ask('mrs')).result && runs, 1, 'kept')
  assert.deepEqual((await runner.ask('mrs', { fresh: true })).result, { name: 'mrs', runs: 2 })
  assert.equal(pushed.length, 2, 'each new result goes to the pages')
  await assert.rejects(runner.ask('deploy'), (e: Refused) => e.status === 403 && /not a live command/.test(e.message))
  await assert.rejects(runner.ask('nope'), (e: Refused) => e.status === 404 && /no command nope/.test(e.message))
  runner.stop()
})

test("runner: a failing command's error is its result; one that isn't JSON says so", async () => {
  const runner = createRunner({
    commands: () => ({ bad: command({ live: true }), odd: command({ live: true }) }),
    run: async name => {
      if (name === 'bad') throw new Error('glab: not logged in')
      return { n: 1n }
    },
    push: () => {},
  })
  assert.equal((await runner.ask('bad')).error, 'glab: not logged in')
  assert.match((await runner.ask('odd')).error!, /not JSON/)
  runner.stop()
})

test('runner: with every, the server runs it again by itself from the first ask on, and pushes each result', async () => {
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    let runs = 0
    const pushed: Result[] = []
    const runner = createRunner({
      commands: () => ({ count: command({ live: true, every: '30s' }) }),
      run: async () => ++runs,
      push: r => pushed.push(r),
    })
    mock.timers.tick(60_000)
    assert.equal(runs, 0, 'nothing before a page asks')
    await runner.ask('count')
    mock.timers.tick(30_000)
    await new Promise(r => setImmediate(r))
    mock.timers.tick(30_000)
    await new Promise(r => setImmediate(r))
    assert.equal(runs, 3)
    assert.deepEqual(
      pushed.map(p => p.result),
      [1, 2, 3],
    )
    runner.stop()
    mock.timers.tick(60_000)
    await new Promise(r => setImmediate(r))
    assert.equal(runs, 3, 'stopped')
  } finally {
    mock.timers.reset()
  }
})
