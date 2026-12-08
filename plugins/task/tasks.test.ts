import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { Command, CommandContext, PluginContext, RouteContext, WpEvent } from '../../src/define.ts'
import { readEvents } from '../../src/events.ts'
import task from './index.ts'
import { migrateTasksFiles } from './migrate.ts'
import {
  PLAN,
  TICK,
  countOf,
  fold,
  fromTasksFile,
  logOf,
  missingParts,
  replanProblems,
  stepsOf,
  taskOf,
  titleOfPlan,
  withoutTitle,
  type Tick,
} from './tasks.ts'

const PLAN_TEXT = `# Faster tests

Make the browser suite faster.

:::timeline
- [ ] Baseline

  Time the whole suite on main.
- [ ] Setup in-process

  Commands a test runs go to one host process per file.
  - [ ] Share the host
  - [ ] Share the server
- [ ] The slowest 15
:::
`

const REFLECTION = `**Happened:** commands 28.2 s → 3.7 s on 3 files.
**Why different:** the server start is left.
**Next:** added "Server start" below.`

const ticks = (...steps: string[]) =>
  new Map<string, Tick>(
    steps.map(s => [s.toLowerCase(), { step: s, reflection: REFLECTION, ts: '2026-12-07T18:40:00.000Z', by: null }]),
  )
const at = () => '2026-12-07 18:40'

test('tasks: the steps of the timeline, sub steps too; the count is the ticked out of all', () => {
  const { steps, problems } = stepsOf(PLAN_TEXT)
  assert.deepEqual(problems, [])
  assert.deepEqual(
    steps.map(s => [s.title, s.checked, s.depth]),
    [
      ['Baseline', false, 0],
      ['Setup in-process', false, 0],
      ['Share the host', false, 1],
      ['Share the server', false, 1],
      ['The slowest 15', false, 0],
    ],
  )
  assert.deepEqual(countOf(PLAN_TEXT), { n: 0, total: 5 })
  assert.equal(titleOfPlan(PLAN_TEXT), 'Faster tests')
  assert.equal(titleOfPlan(':::timeline\n- [ ] a\n:::\n'), null)
})

test('tasks: a plan without its title starts at what follows its first heading', () => {
  assert.ok(withoutTitle(PLAN_TEXT).startsWith('Make the browser suite faster.\n\n:::timeline'))
  assert.equal(withoutTitle('Intro\n\n## Steps\n\n:::timeline\n- [ ] a\n:::\n'), 'Intro\n\n:::timeline\n- [ ] a\n:::\n')
  assert.equal(withoutTitle(':::timeline\n- [ ] a\n:::\n'), ':::timeline\n- [ ] a\n:::\n')
})

test('tasks: a plan without a timeline, with more than a list in it, or a title twice is a problem', () => {
  assert.match(stepsOf('- [ ] a\n').problems[0]!, /no `:::timeline`/)
  assert.match(stepsOf(':::timeline\nText.\n\n- [ ] a\n:::\n').problems[0]!, /a list and nothing else/)
  assert.match(stepsOf(':::timeline\n- [ ] a\n- [x] A\n:::\n').problems[0]!, /two steps titled "A"/)
  assert.match(stepsOf(':::timeline\n:::\n').problems[0]!, /a list and nothing else/)
})

test('tasks: a reflection has Happened and Next, each with words after it; Why different only when the step changed', () => {
  assert.deepEqual(missingParts(REFLECTION), [])
  assert.deepEqual(missingParts('Happened: x\nwhy different: y\n- **Next**: z'), [])
  assert.deepEqual(missingParts('**Happened:** x\n**Next:** z\n'), [])
  assert.deepEqual(missingParts('**Happened:** x\n**Next:**\n'), ['Next'])
  assert.deepEqual(missingParts(''), ['Happened', 'Next'])
})

test('tasks: the fold sets [x], the time on its line, and the reflection under its description', () => {
  const out = fold(PLAN_TEXT, ticks('Setup in-process'), at)
  assert.equal(
    out,
    PLAN_TEXT.replace(
      `- [ ] Setup in-process

  Commands a test runs go to one host process per file.
`,
      `- [x] Setup in-process :when[2026-12-07 18:40]

  Commands a test runs go to one host process per file.

  <details><summary>How it went</summary>

  **Happened:** commands 28.2 s → 3.7 s on 3 files.
  **Why different:** the server start is left.
  **Next:** added "Server start" below.

  </details>

`,
    ),
  )
  assert.deepEqual(countOf(out), { n: 1, total: 5 })
  assert.deepEqual(stepsOf(out).problems, [])
  // every step, the last one without a description or sub steps; a parent and its sub steps both
  const all = fold(
    PLAN_TEXT,
    ticks('Baseline', 'Setup in-process', 'Share the host', 'Share the server', 'The slowest 15'),
    at,
  )
  assert.deepEqual(countOf(all), { n: 5, total: 5 })
  assert.deepEqual(stepsOf(all).problems, [])
  assert.match(
    all,
    /- \[x\] The slowest 15 :when\[2026-12-07 18:40\]\n\n {2}<details><summary>How it went<\/summary>\n/,
  )
  assert.match(all, /\n {2}- \[x\] Share the host :when\[2026-12-07 18:40\]\n\n {4}<details>/)
  assert.match(all, / {2}<\/details>\n:::\n$/)
  // a plain step gets its box
  assert.match(
    fold(':::timeline\n- Plain\n:::\n', ticks('Plain'), at),
    /^:::timeline\n- \[x\] Plain :when\[2026-12-07 18:40\]\n/,
  )
  // a plan written from a fold (`task show`, edited) folds the same: its own time and reflection replaced
  assert.equal(
    fold(all, ticks('Baseline', 'Setup in-process', 'Share the host', 'Share the server', 'The slowest 15'), at),
    all,
  )
  // the time is the tick's own, in local time
  assert.match(fold(PLAN_TEXT, ticks('Baseline')), /- \[x\] Baseline :when\[\d{4}-\d\d-\d\d \d\d:\d\d\]\n/)
})

test('tasks: a new plan may not drop or untick a ticked step, nor tick one itself', () => {
  const ticked = ticks('Baseline')
  assert.deepEqual(replanProblems(PLAN_TEXT.replace('- [ ] Baseline', '- [x] Baseline'), ticked), [])
  // from `task show`: its time and reflection in it
  assert.deepEqual(replanProblems(fold(PLAN_TEXT, ticked, at), ticked), [])
  assert.match(replanProblems(PLAN_TEXT, ticked)[0]!, /unticks "Baseline"/)
  assert.match(
    replanProblems(PLAN_TEXT.replace(/- \[ \] Baseline\n\n.*\n/, ''), ticked)[0]!,
    /drops "Baseline", which is ticked/,
  )
  assert.match(
    replanProblems(PLAN_TEXT.replace('- [ ] The slowest 15', '- [x] The slowest 15'), new Map())[0]!,
    /"The slowest 15" is `\[x\]` but no tick ticked it/,
  )
})

test('tasks: a tasks file of an older workpad is a plan and a tick for each ticked step', () => {
  const file = `# Old

:::timeline
- [x] Tasks :when[2026-12-07 19:58]

  The timeline takes a list.

  <details><summary>How it went</summary>

  **Happened:** merged.
  **Why different:** a file.
  **Next:** the rename.
  </details>
- [x] Rename
- [ ] In the log

  Events.
:::
`
  const fallback = new Date('2026-12-08T10:00:00.000Z')
  const { plan, ticks: made } = fromTasksFile(file, fallback)
  assert.equal(
    plan,
    `# Old

:::timeline
- [x] Tasks

  The timeline takes a list.
- [x] Rename
- [ ] In the log

  Events.
:::
`,
  )
  assert.deepEqual(made, [
    {
      step: 'Tasks',
      reflection: '**Happened:** merged.\n**Why different:** a file.\n**Next:** the rename.',
      ts: new Date('2026-12-07T19:58').toISOString(),
    },
    { step: 'Rename', reflection: '', ts: fallback.toISOString() },
  ])
})

// ---- the commands ----

function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-tasks-'))
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'pages', 'goldens.md'), '# Goldens\n\nThe tests run.\n')
  return { dir, wp, file: path.join(wp, 'events.ndjson') }
}

/** A server that says each text has `problems`, as /api/wp/blocks does; and the pages it was asked about. */
async function fakeServer(problems: string[]) {
  const asked: string[] = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', c => (body += c))
    req.on('end', () => {
      asked.push(JSON.parse(body).page)
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ html: [''], islands: {}, styles: [], problems: [problems] }))
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as { port: number }
  return { base: `http://127.0.0.1:${port}`, asked, close: () => server.close() }
}

async function run(
  p: ReturnType<typeof tempProject>,
  command: Command,
  args: string[],
  options: Record<string, unknown> = {},
  base = 'http://127.0.0.1:1',
) {
  const out: string[] = []
  const err: string[] = []
  const log = console.log
  const error = console.error
  console.log = (s: string) => out.push(s)
  console.error = (s: string) => err.push(s)
  const code = process.exitCode
  try {
    await command.run({
      options,
      positionals: args,
      rest: [],
      project: { name: 'test', dir: p.dir, wp: p.wp },
      eventsFile: p.file,
      dataDir: path.join(p.wp, 'task'),
      agent: 'agent-1',
      token: 't',
      server: async () => base,
      page: (s: string) => s,
    } as unknown as CommandContext)
    return { out: out.join('\n'), err: err.join('\n'), exit: process.exitCode ?? 0 }
  } finally {
    console.log = log
    console.error = error
    process.exitCode = code
  }
}

const file = (p: { dir: string }, name: string, text: string) => {
  const f = path.join(p.dir, name)
  fs.writeFileSync(f, text)
  return f
}

const of = (p: { file: string }, type: string) => readEvents(p.file).filter((e: WpEvent) => e.type === type)

test('task new: checks the plan on its page, then appends it; a problem exits 1 with nothing appended', async () => {
  const p = tempProject()
  const fine = await fakeServer([])
  const bad = await fakeServer(['no block `:::nosuch` here'])
  try {
    const cmd = task().commands!.new!
    const planned = await run(p, cmd, ['goldens', 'faster'], { file: file(p, 'in.md', PLAN_TEXT) }, fine.base)
    assert.equal(planned.exit, 0)
    assert.match(planned.out, /^planned faster on goldens: 0 \/ 5 ticked/)
    assert.deepEqual(fine.asked, ['goldens'], 'checked as on its page')
    const [plan] = of(p, PLAN)
    assert.equal(plan!.page, 'goldens')
    assert.equal(plan!.by, 'agent-1')
    assert.deepEqual(plan!.data, { id: 'faster', text: PLAN_TEXT })
    assert.equal(fs.existsSync(path.join(p.wp, 'tasks')), false, 'no file')
    // its chat's birth (state.ts chatOf): the task plugin's own, so never gone from the page; once
    const born = () => of(p, 'chat:new').map(e => [e.page, e.data])
    assert.deepEqual(born(), [['goldens', { chat: 'task-faster', source: 'task' }]])

    // the render's problems, and the plan's own
    await assert.rejects(
      run(p, cmd, ['goldens', 'other'], { file: file(p, 'bad.md', ':::timeline\n- [ ] a\n- [ ] a\n:::\n') }, bad.base),
      /^Error: nothing appended; the plan of other:\n {2}two steps titled "a"[^\n]*\n {2}no block `:::nosuch`/,
    )
    assert.equal(of(p, PLAN).length, 1)
    assert.equal(born().length, 1, 'no chat born for a plan refused')
    await run(p, cmd, ['goldens', 'faster'], { file: file(p, 'in.md', PLAN_TEXT) }, fine.base)
    assert.equal(born().length, 1, 'a re-plan: born once')
    await assert.rejects(run(p, cmd, ['goldens', 'faster'], {}), /usage/)
    // without a page: how to make one (block.test.ts)
    await assert.rejects(run(p, cmd, ['faster'], { file: '-' }), /a task list needs a page to show on/)
    await assert.rejects(run(p, cmd, ['nowhere', 'faster'], { file: '-' }), /no page nowhere/)
  } finally {
    fine.close()
    bad.close()
  }
})

test('task new again: a new plan, its ticks carried over by title; refused when it drops or unticks one', async () => {
  const p = tempProject()
  const fine = await fakeServer([])
  try {
    await run(p, task().commands!.new!, ['goldens', 'faster'], { file: file(p, 'in.md', PLAN_TEXT) }, fine.base)
    await run(p, task().commands!.tick!, ['goldens', 'faster', 'Baseline'], { reflection: file(p, 'r.md', REFLECTION) })
    // dropped, and unticked: refused, nothing appended
    const dropped = PLAN_TEXT.replace(/- \[ \] Baseline\n\n.*\n/, '')
    await assert.rejects(
      run(p, task().commands!.new!, ['goldens', 'faster'], { file: file(p, 'd.md', dropped) }, fine.base),
      /drops "Baseline", which is ticked/,
    )
    await assert.rejects(
      run(p, task().commands!.new!, ['goldens', 'faster'], { file: file(p, 'u.md', PLAN_TEXT) }, fine.base),
      /unticks "Baseline"/,
    )
    assert.equal(of(p, PLAN).length, 1)

    // what `task show` prints, a step added: replaces the plan, the tick carried over
    const shown = await run(p, task().commands!.show!, ['goldens', 'faster'])
    const next = `${shown.out}\n`.replace('- [ ] The slowest 15', '- [ ] Server start\n- [ ] The slowest 15')
    const replanned = await run(
      p,
      task().commands!.new!,
      ['goldens', 'faster'],
      { file: file(p, 'n.md', next) },
      fine.base,
    )
    assert.equal(replanned.exit, 0, replanned.err)
    assert.match(replanned.out, /^replanned faster on goldens: 1 \/ 6 ticked/)
    const steps = taskOf(readEvents(p.file), 'goldens', 'faster')!
    assert.equal(steps.text, next)
    assert.equal(steps.text.match(/How it went/g)!.length, 1, 'its reflection once')
  } finally {
    fine.close()
  }
})

test('task log: its count is the ticked steps; without a plan it is refused', async () => {
  const p = tempProject()
  const cmd = task().commands!.log!
  await assert.rejects(run(p, cmd, ['goldens', 'faster', '3/7', 'counted by hand']), /has no plan/)
  assert.equal(fs.existsSync(p.file), false, 'nothing written')

  fs.appendFileSync(
    p.file,
    JSON.stringify({
      id: 'x1',
      ts: new Date().toISOString(),
      page: 'goldens',
      type: PLAN,
      action: null,
      data: { id: 'faster', text: PLAN_TEXT },
      from: 'cli',
    }) + '\n',
  )
  const counted = await run(p, cmd, ['goldens', 'faster', 'setting up'])
  assert.match(counted.out, /faster 0 \/ 5 · setting up · just now/)
  const given = await run(p, cmd, ['goldens', 'faster', '5/5', 'all of them'])
  assert.match(given.err, /has a plan: its count is the ticked steps, not 5\/5/)
  assert.deepEqual(readEvents(p.file).at(-1)!.data, {
    id: 'faster',
    n: 0,
    total: 5,
    note: 'all of them',
    state: 'running',
    eta: null,
    plan: { title: 'Faster tests', step: 'Baseline' },
  })
  await run(p, task().commands!.done!, ['goldens', 'faster', 'finished'])
  assert.deepEqual(readEvents(p.file).at(-1)!.data, {
    id: 'faster',
    n: 0,
    total: 5,
    note: 'finished',
    state: 'done',
    eta: null,
    plan: { title: 'Faster tests', step: 'Baseline' },
  })
})

test('task tick: appends a tick, moves the task list, and prints the steps still open', async () => {
  const p = tempProject()
  const fine = await fakeServer([])
  try {
    const cmd = task().commands!.tick!
    const reflection = file(p, 'r.md', REFLECTION)
    await assert.rejects(
      run(p, cmd, ['goldens', 'faster', 'Baseline'], { reflection }),
      /has no plan: `workpad task new goldens faster --file -`/,
    )
    await run(p, task().commands!.new!, ['goldens', 'faster'], { file: file(p, 'in.md', PLAN_TEXT) }, fine.base)

    // refused: no reflection, a part missing, an unknown title; nothing appended
    await assert.rejects(run(p, cmd, ['goldens', 'faster', 'Setup in-process']), /needs its reflection/)
    await assert.rejects(
      run(p, cmd, ['goldens', 'faster', 'Setup in-process'], { reflection: file(p, 'r1.md', '**Happened:** x\n') }),
      /lacks \*\*Next:\*\*/,
    )
    await assert.rejects(
      run(p, cmd, ['goldens', 'faster', 'Nope'], { reflection }),
      /no step titled "Nope"\. The steps:\n {2}Baseline\n {2}Setup in-process\n {4}Share the host/,
    )
    assert.equal(of(p, TICK).length, 0)

    const { out } = await run(p, cmd, ['goldens', 'faster', 'setup', 'in-process'], { reflection })
    const [tick] = of(p, TICK)
    assert.equal(tick!.page, 'goldens')
    assert.equal(tick!.by, 'agent-1')
    assert.deepEqual(tick!.data, { id: 'faster', step: 'Setup in-process', reflection: REFLECTION })
    const e = readEvents(p.file).at(-1)!
    assert.equal(e.type, 'task:update')
    assert.deepEqual(e.data, {
      id: 'faster',
      n: 1,
      total: 5,
      note: 'ticked Setup in-process',
      state: 'running',
      eta: null,
      plan: { title: 'Faster tests', step: 'Baseline' },
    })
    assert.match(out, /^goldens: faster 1 \/ 5 · ticked Setup in-process · /)
    assert.match(
      out,
      /\nStill open:\n {2}- \[ \] Baseline\n {4}- \[ \] Share the host\n {4}- \[ \] Share the server\n {2}- \[ \] The slowest 15$/,
    )
    await assert.rejects(run(p, cmd, ['goldens', 'faster', 'Setup in-process'], { reflection }), /ticked already/)

    // the last step: the task list is done, completed
    // a tick is about its step: it takes no --eta
    assert.equal(cmd.options?.eta, undefined)
    for (const t of ['Baseline', 'Share the host', 'Share the server'])
      await run(p, cmd, ['goldens', 'faster', t], { reflection })
    const last = await run(p, cmd, ['goldens', 'faster', 'The slowest 15'], { reflection })
    assert.equal(readEvents(p.file).at(-1)!.data!.state, 'done')
    assert.equal(readEvents(p.file).at(-1)!.data!.eta, null)
    assert.deepEqual(readEvents(p.file).at(-1)!.data!.plan, { title: 'Faster tests', step: null })
    assert.match(last.out, /5 \/ 5 · done · ticked The slowest 15/)
    assert.match(last.out, /Every step is ticked: faster is done\./)

    // shown: the plan with its ticks folded in, on the command line and from the route
    const shown = await run(p, task().commands!.show!, ['goldens', 'faster'])
    assert.equal(`${shown.out}\n`, taskOf(readEvents(p.file), 'goldens', 'faster')!.text)
    assert.match(
      shown.out,
      /- \[x\] Setup in-process :when\[\d{4}-\d\d-\d\d \d\d:\d\d\]\n\n {2}Commands a test runs go to one host process per file\.\n\n {2}<details><summary>How it went<\/summary>\n\n {2}\*\*Happened:\*\*/,
    )
    await assert.rejects(run(p, task().commands!.show!, ['goldens', 'other']), /other on goldens has no plan/)
    const hooks = (await task({ checkEvery: 3_600_000 }).setup!({
      project: { name: 'test', dir: p.dir, wp: p.wp },
    } as PluginContext))!
    const get = hooks.routes!['GET /*']!
    const res = await get(new Request('http://localhost/api/task/goldens/faster'), {} as RouteContext)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type')!, /^text\/markdown/)
    assert.equal(await res.text(), `${shown.out}\n`)
    assert.equal((await get(new Request('http://localhost/api/task/goldens/nope'), {} as RouteContext)).status, 404)
  } finally {
    fine.close()
  }
})

test('migrate: a tasks file becomes a plan and its ticks on the page its task list moved on, and goes', async () => {
  const p = tempProject()
  const tasks = path.join(p.wp, 'tasks')
  fs.mkdirSync(tasks)
  const folded = fold(PLAN_TEXT.replace('- [ ] Baseline', '- [x] Baseline'), ticks('Baseline'), at)
  fs.writeFileSync(path.join(tasks, 'faster.md'), folded)
  fs.writeFileSync(path.join(tasks, 'lost.md'), PLAN_TEXT)
  // an update from before every task list had a plan, as such a log has it
  fs.writeFileSync(
    p.file,
    JSON.stringify({
      id: 'u1',
      ts: new Date().toISOString(),
      page: 'goldens',
      type: 'task:update',
      action: null,
      data: { id: 'faster', n: null, total: null, note: 'starting', state: 'running' },
      from: 'cli',
    }) + '\n',
  )

  // listed first, nothing changed
  const listed = migrateTasksFiles(p.wp, p.file, false)
  assert.deepEqual(
    listed.map(t => [t.id, t.page, t.ticks, t.skipped && /^no task list lost moved on any page/.test(t.skipped)]),
    [
      ['faster', 'goldens', 1, null],
      ['lost', null, 0, true],
    ],
  )
  assert.equal(of(p, PLAN).length, 0)
  assert.ok(fs.existsSync(path.join(tasks, 'faster.md')))

  migrateTasksFiles(p.wp, p.file, true)
  assert.equal(fs.existsSync(path.join(tasks, 'faster.md')), false)
  assert.ok(fs.existsSync(path.join(tasks, 'lost.md')), 'one it cannot place stays')
  const [tick] = of(p, TICK)
  assert.equal(tick!.ts, new Date('2026-12-07T18:40').toISOString())
  assert.deepEqual(tick!.data, { id: 'faster', step: 'Baseline', reflection: REFLECTION })
  const steps = taskOf(readEvents(p.file), 'goldens', 'faster')!
  assert.equal(steps.text, folded)
  assert.deepEqual([steps.n, steps.total], [1, 5])
  assert.deepEqual(
    migrateTasksFiles(p.wp, p.file, false).map(t => t.id),
    ['lost'],
  )
})

test('tasks: a log line that sets the ETA has it, the old one too when it moved it', () => {
  const at = (ts: string, data: Record<string, unknown>) =>
    ({
      id: ts,
      ts,
      page: 'p',
      type: 'task:update',
      from: 'cli',
      data: { id: 'x', plan: { step: 'One' }, ...data },
    }) as any
  const lines = logOf(
    [
      at('2026-12-08T10:00:00.000Z', { note: 'start', eta: 600 }),
      at('2026-12-08T10:05:00.000Z', { note: 'slower', eta: 1200, etaFrom: '2026-12-08T10:10:00.000Z' }),
      at('2026-12-08T10:06:00.000Z', { note: 'plain', eta: null }),
    ],
    'p',
    'x',
    null,
  ).get('one')!
  assert.deepEqual(lines[0]!.eta, { to: Date.parse('2026-12-08T10:10:00.000Z') })
  assert.deepEqual(lines[1]!.eta, {
    from: Date.parse('2026-12-08T10:10:00.000Z'),
    to: Date.parse('2026-12-08T10:25:00.000Z'),
  })
  assert.equal(lines[2]!.eta, undefined)
})
