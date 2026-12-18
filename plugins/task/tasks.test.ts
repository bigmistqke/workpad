import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Command, CommandContext, PluginContext, RouteContext, WpEvent } from '../../src/define.ts'
import { appendEvent, readEvents } from '../../src/events.ts'
import task from './index.ts'
import { migrateTasksFiles } from './migrate.ts'
import { fromTasksFile, planFromMarkdown } from './legacy.ts'
import { UPDATE } from './state.ts'
import {
  PLAN,
  TICK,
  logOf,
  noHtml,
  missingParts,
  openLines,
  planOf,
  replanProblems,
  stepsFromJson,
  taskOf,
  textOf,
  windowOf,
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

const PLAN_STEPS = ['Baseline', 'Setup in-process', 'Share the host', 'Share the server', 'The slowest 15']

/** PLAN_TEXT's plan as data, as a `task:plan` holds it. */
const PLAN_DATA = { title: 'Faster tests', description: 'Make the browser suite faster.', steps: PLAN_STEPS }

/** A `task:plan` event of task list `x` on page `p`. */
const ev = (n: number, data: Record<string, unknown>) =>
  ({
    id: String(n),
    ts: new Date(Date.UTC(2026, 11, 16, 10, n)).toISOString(),
    page: 'p',
    type: PLAN,
    action: null,
    data: { id: 'x', ...data },
    from: 'cli',
  }) as WpEvent

/** A `task:tick` event of task list `x` on page `p`. */
const tickEvent = (n: number, step: string) =>
  ({ ...ev(n, { step, reflection: REFLECTION }), type: TICK }) as WpEvent

test('tasks: a plan in markdown, stored by an older workpad, is migrated as data: its sub steps flattened', () => {
  const read = planFromMarkdown
  assert.deepEqual(read(PLAN_TEXT), PLAN_DATA)
  // no heading: no title, what is before the timeline its description; a plain item is a step too
  assert.deepEqual(read('Intro\n\n:::timeline\n- Plain\n- [x] Box :when[2026-12-07 18:40]\n:::\n\nAfter.\n'), {
    title: '',
    description: 'Intro',
    steps: ['Plain', 'Box'],
  })
  // no timeline: no steps
  assert.deepEqual(read('# Only a title\n'), { title: 'Only a title', steps: [] })
  // a reflection's list is no step
  assert.deepEqual(
    read(':::timeline\n- [x] A\n\n  <details><summary>How it went</summary>\n\n  - not a step\n  </details>\n- [ ] B\n:::\n')
      .steps,
    ['A', 'B'],
  )
  assert.equal(taskOf([ev(1, PLAN_DATA)], 'p', 'x')!.title, 'Faster tests')
  assert.equal(taskOf([ev(1, { title: '', steps: ['a'] })], 'p', 'x')!.title, null)
  // a plan in markdown is read only once migrated
  assert.equal(planOf([ev(1, { text: PLAN_TEXT })], 'p', 'x'), null)
})

test('tasks: the steps with their ticks; the count is the ticked out of all, the current step the first open', () => {
  const task = taskOf([ev(1, PLAN_DATA), tickEvent(2, 'Baseline')], 'p', 'x')!
  assert.deepEqual(
    task.steps.map(s => [s.title, !!s.tick]),
    [
      ['Baseline', true],
      ['Setup in-process', false],
      ['Share the host', false],
      ['Share the server', false],
      ['The slowest 15', false],
    ],
  )
  assert.deepEqual([task.n, task.total, task.step], [1, 5, 'Setup in-process'])
  assert.deepEqual(openLines(task), [
    '  - [ ] Setup in-process',
    '  - [ ] Share the host',
    '  - [ ] Share the server',
    '  - [ ] The slowest 15',
  ])
  assert.equal(task.steps[0]!.tick!.reflection, REFLECTION)
  const all = taskOf(
    [ev(1, PLAN_DATA), ...PLAN_STEPS.map((s, i) => tickEvent(2 + i, s))],
    'p',
    'x',
  )!
  assert.deepEqual([all.n, all.total, all.step], [5, 5, null])
})

test('tasks: a reflection has Happened and Next, each with words after it; Why different only when the step changed', () => {
  assert.deepEqual(missingParts(REFLECTION), [])
  assert.deepEqual(missingParts('Happened: x\nwhy different: y\n- **Next**: z'), [])
  assert.deepEqual(missingParts('**Happened:** x\n**Next:** z\n'), [])
  assert.deepEqual(missingParts('**Happened:** x\n**Next:**\n'), ['Next'])
  assert.deepEqual(missingParts(''), ['Happened', 'Next'])
  // Happened may be a markdown list under its label: its words are the items'
  assert.deepEqual(missingParts('**Happened:**\n- one thing\n- another\n**Next:** z'), [])
  assert.deepEqual(missingParts('Happened:\n  1. one thing\nNext: z'), [])
  assert.deepEqual(missingParts('**Happened:**\n**Next:** z'), ['Happened'])
  assert.deepEqual(missingParts('**Happened:**\n- \n**Next:** z'), ['Happened'])
})

test('tasks: a task list as text: its title and description, each ticked step [x] with its time and reflection', () => {
  const task = taskOf([ev(1, { title: 'T', description: 'About it.', steps: ['a', 'b'] }), tickEvent(2, 'a')], 'p', 'x')!
  assert.match(
    textOf(task),
    /^T\n\nAbout it\.\n\n\[x\] a \(\d{4}-\d\d-\d\d \d\d:\d\d\)\n {4}\*\*Happened:\*\* commands 28\.2 s → 3\.7 s on 3 files\.\n {4}\*\*Why different:\*\*[^\n]*\n {4}\*\*Next:\*\*[^\n]*\n\[ \] b$/,
  )
  assert.equal(textOf(taskOf([ev(1, { title: 'T', steps: ['a'] })], 'p', 'x')!), 'T\n\n[ ] a')
})

test('tasks: the window draws the title, the description, and each step with its tick and its log', () => {
  const update = (n: number, note: string, step: string) =>
    ({
      id: `u${n}`,
      ts: new Date(Date.UTC(2026, 11, 16, 10, n)).toISOString(),
      page: 'p',
      type: 'task:update',
      action: null,
      from: 'cli',
      data: { id: 'x', note, plan: { step } },
    }) as WpEvent
  const list = windowOf(
    [ev(1, { title: 'T', description: 'About it.', steps: ['a', 'b'] }), update(2, 'on a', 'a'), tickEvent(3, 'a'), update(4, 'ticked a', 'b'), update(5, 'on b', 'b')],
    'p',
    'x',
  )!
  assert.equal(list.title, 'T')
  assert.equal(list.description, 'About it.')
  assert.deepEqual(
    list.steps.map(s => [s.title, !!s.tick, s.current, s.log.map(l => l.note)]),
    [
      ['a', true, false, ['on a']],
      ['b', false, true, ['on b']],
    ],
  )
  assert.equal(windowOf([], 'p', 'x'), null)
})

test('tasks: a new plan may not drop a ticked step', () => {
  const ticked = ticks('Baseline')
  assert.deepEqual(replanProblems({ title: 'T', steps: ['Baseline', 'More'] }, ticked), [])
  assert.match(replanProblems({ title: 'T', steps: ['More'] }, ticked)[0]!, /drops "Baseline", which is ticked/)
})

test('tasks: a plan as JSON is {title, description?, steps: string[]}', () => {
  assert.equal(stepsFromJson('# Plan\n\n:::timeline\n- [ ] a\n:::\n'), null, 'markdown is not JSON')
  assert.deepEqual(stepsFromJson('{"title":"T","description":"Some\\nwords","steps":["Baseline","Faster"]}'), {
    plan: { title: 'T', description: 'Some\nwords', steps: ['Baseline', 'Faster'] },
    problems: [],
  })
  const problem = (json: string) => stepsFromJson(json)!.problems[0]!
  assert.match(problem('{"title":"T","steps":["a",'), /^not JSON/)
  assert.match(problem('{"title":"T","steps":[]}'), /no steps/)
  assert.match(problem('{"steps":["a"]}'), /no title/)
  assert.match(problem('{"title":"a\\nb","steps":["a"]}'), /title is more than one line/)
  assert.match(problem('{"title":"T"}'), /no steps/)
  assert.match(problem('{"title":"T","steps":[{"content":"a"}]}'), /step 1 is not a title/)
  assert.match(problem('{"title":"T","steps":["a\\nmore"]}'), /step 1 is more than one line/)
  assert.match(problem('{"title":"T","steps":["a"],"status":"pending"}'), /field "status"/)
  assert.match(problem('{"title":"T","steps":["a","A"]}'), /two steps titled "A"/)

  // the latest plan is the plan
  const asData = ev(1, { title: 'T', steps: ['a'] })
  assert.deepEqual(planOf([asData], 'p', 'x')!.plan, { title: 'T', steps: ['a'] })
  assert.deepEqual(planOf([asData, ev(2, PLAN_DATA)], 'p', 'x')!.plan.steps.length, 5)
  assert.equal(taskOf([ev(2, PLAN_DATA), asData], 'p', 'x')!.total, 1)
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
  assert.deepEqual(plan, { title: 'Old', steps: ['Tasks', 'Rename', 'In the log'] })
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

/** PLAN_DATA planned as task list `faster` on goldens, as `task new` appends it. */
const seed = (p: { file: string }) =>
  appendEvent(p.file, { page: 'goldens', type: PLAN, data: { id: 'faster', ...PLAN_DATA } }, 'cli', 'agent-1')

const of = (p: { file: string }, type: string) => readEvents(p.file).filter((e: WpEvent) => e.type === type)

test('task new: appends the plan as data; a problem exits 1 with nothing appended', async () => {
  const p = tempProject()
  {
    const cmd = task().commands!.new!
    const json = JSON.stringify({ title: 'Faster tests', description: 'Make it faster.', steps: ['Baseline', 'The slowest 15'] })
    const planned = await run(p, cmd, ['goldens', 'faster'], { file: file(p, 'in.json', json) })
    assert.equal(planned.exit, 0)
    assert.match(planned.out, /^planned faster on goldens: 0 \/ 2 ticked/)
    const [plan] = of(p, PLAN)
    assert.equal(plan!.page, 'goldens')
    assert.equal(plan!.by, 'agent-1')
    assert.deepEqual(plan!.data, {
      id: 'faster',
      title: 'Faster tests',
      description: 'Make it faster.',
      steps: ['Baseline', 'The slowest 15'],
    })
    assert.equal(fs.existsSync(path.join(p.wp, 'tasks')), false, 'no file')
    // its first update comes with it, so it shows from the moment it is planned; a re-plan adds none
    const updates = () => of(p, UPDATE).map(e => e.data)
    assert.deepEqual(updates(), [
      { id: 'faster', n: 0, total: 2, note: '', state: 'running', eta: null, plan: { title: 'Faster tests', step: 'Baseline' } },
    ])
    // its chat's birth (state.ts chatOf): the task plugin's own, so never gone from the page; once
    const born = () => of(p, 'chat:new').map(e => [e.page, e.data])
    assert.deepEqual(born(), [['goldens', { chat: 'task-faster', source: 'task' }]])

    // the plan's problems
    await assert.rejects(
      run(p, cmd, ['goldens', 'other'], { file: file(p, 'bad.json', '{"title":"T","steps":["a","a"]}') }),
      /^Error: nothing appended; the plan of other:\n {2}two steps titled "a"/,
    )
    assert.equal(of(p, PLAN).length, 1)
    assert.equal(born().length, 1, 'no chat born for a plan refused')
    // markdown is refused, nothing appended
    await assert.rejects(
      run(p, cmd, ['goldens', 'faster'], { file: file(p, 'in.md', PLAN_TEXT) }),
      /nothing appended; the plan is JSON/,
    )
    assert.equal(of(p, PLAN).length, 1)
    await run(p, cmd, ['goldens', 'faster'], { file: file(p, 'in.json', json) })
    assert.equal(born().length, 1, 'a re-plan: born once')
    assert.equal(updates().length, 1, 'a re-plan: no second first update')
    await assert.rejects(run(p, cmd, ['goldens', 'faster'], {}), /usage/)
    // without a page: how to make one (block.test.ts)
    await assert.rejects(run(p, cmd, ['faster'], { file: '-' }), /a task list needs a page to show on/)
    await assert.rejects(run(p, cmd, ['nowhere', 'faster'], { file: '-' }), /no page nowhere/)
  }
})

test('task new: steps as JSON go in the plan as data; ticked, shown and re-planned', async () => {
  const p = tempProject()
  {
    const steps = { title: 'Faster tests', steps: ['Baseline', 'The slowest 15'] }
    const planned = await run(
      p,
      task().commands!.new!,
      ['goldens', 'faster'],
      { file: file(p, 's.json', JSON.stringify(steps)) },
    )
    assert.match(planned.out, /^planned faster on goldens: 0 \/ 2 ticked/)
    assert.deepEqual(of(p, PLAN)[0]!.data, {
      id: 'faster',
      title: 'Faster tests',
      steps: ['Baseline', 'The slowest 15'],
    })
    const ticked = await run(p, task().commands!.tick!, ['goldens', 'faster', 'Baseline'], {
      reflection: file(p, 'r.md', REFLECTION),
    })
    assert.match(ticked.out, /Still open:\n {2}- \[ \] The slowest 15/)
    const shown = await run(p, task().commands!.show!, ['goldens', 'faster'])
    assert.match(shown.out, /^Faster tests\n\n\[x\] Baseline \(\d{4}-\d\d-\d\d \d\d:\d\d\)\n {4}\*\*Happened:\*\*[^\n]*\n(?:.*\n)*\[ \] The slowest 15$/)

    // a re-plan: the ticked step stays, ticked; a bad one appends nothing
    const again = (s: unknown) =>
      run(p, task().commands!.new!, ['goldens', 'faster'], { file: file(p, 'n.json', JSON.stringify(s)) })
    await assert.rejects(again({ title: 'T', steps: ['The slowest 15'] }), /drops "Baseline"/)
    await assert.rejects(again({ title: 'T', steps: ['Baseline'], status: 'completed' }), /field "status"/)
    assert.equal(of(p, PLAN).length, 1)
    const replanned = await again({ title: 'T', steps: ['Baseline', 'Server start'] })
    assert.match(replanned.out, /^replanned faster on goldens: 1 \/ 2 ticked/)
  }
})

test('task new again: a new plan, its ticks carried over by title; refused when it drops one', async () => {
  const p = tempProject()
  {
    seed(p)
    await run(p, task().commands!.tick!, ['goldens', 'faster', 'Baseline'], { reflection: file(p, 'r.md', REFLECTION) })
    const plan = (name: string, steps: string[]) => ({ file: file(p, name, JSON.stringify({ title: 'T', steps })) })
    // dropped: refused, nothing appended
    await assert.rejects(
      run(p, task().commands!.new!, ['goldens', 'faster'], plan('d.json', ['The slowest 15'])),
      /drops "Baseline", which is ticked/,
    )
    assert.equal(of(p, PLAN).length, 1)

    // a step added, the ticked one kept: replaces the plan, the tick carried over
    const replanned = await run(
      p,
      task().commands!.new!,
      ['goldens', 'faster'],
      plan('n.json', ['Baseline', 'Server start']),
    )
    assert.equal(replanned.exit, 0, replanned.err)
    assert.match(replanned.out, /^replanned faster on goldens: 1 \/ 2 ticked/)
    const steps = taskOf(readEvents(p.file), 'goldens', 'faster')!
    assert.deepEqual([steps.n, steps.total], [1, 2])
    assert.equal(steps.steps[0]!.tick!.reflection, REFLECTION, 'its tick carried over')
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
      data: { id: 'faster', ...PLAN_DATA },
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
  {
    const cmd = task().commands!.tick!
    const reflection = file(p, 'r.md', REFLECTION)
    await assert.rejects(
      run(p, cmd, ['goldens', 'faster', 'Baseline'], { reflection }),
      /has no plan: `workpad task new goldens faster --file -`/,
    )
    seed(p)

    // refused: no reflection, a part missing, an unknown title; nothing appended
    await assert.rejects(run(p, cmd, ['goldens', 'faster', 'Setup in-process']), /needs its reflection/)
    await assert.rejects(
      run(p, cmd, ['goldens', 'faster', 'Setup in-process'], { reflection: file(p, 'r1.md', '**Happened:** x\n') }),
      /lacks \*\*Next:\*\*/,
    )
    await assert.rejects(
      run(p, cmd, ['goldens', 'faster', 'Nope'], { reflection }),
      /no step titled "Nope"\. The steps:\n {2}Baseline\n {2}Setup in-process\n {2}Share the host/,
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
      /\nStill open:\n {2}- \[ \] Baseline\n {2}- \[ \] Share the host\n {2}- \[ \] Share the server\n {2}- \[ \] The slowest 15$/,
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
    assert.equal(shown.out, textOf(taskOf(readEvents(p.file), 'goldens', 'faster')!))
    assert.match(shown.out, /\n\[x\] Setup in-process \(\d{4}-\d\d-\d\d \d\d:\d\d\)\n {4}\*\*Happened:\*\*/)
    await assert.rejects(run(p, task().commands!.show!, ['goldens', 'other']), /other on goldens has no plan/)
    const hooks = (await task({ checkEvery: 3_600_000 }).setup!({
      project: { name: 'test', dir: p.dir, wp: p.wp },
    } as PluginContext))!
    const get = hooks.routes!['GET /*']!
    const res = await get(new Request('http://localhost/api/task/goldens/faster'), {} as RouteContext)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type')!, /^text\/plain/)
    assert.equal(await res.text(), shown.out)
    assert.equal((await get(new Request('http://localhost/api/task/goldens/nope'), {} as RouteContext)).status, 404)
  }
})

test('migrate: a tasks file becomes a plan and its ticks on the page its task list moved on, and goes', async () => {
  const p = tempProject()
  const tasks = path.join(p.wp, 'tasks')
  fs.mkdirSync(tasks)
  const folded = PLAN_TEXT.replace(
    '- [ ] Baseline\n\n  Time the whole suite on main.\n',
    `- [x] Baseline :when[2026-12-07 18:40]

  Time the whole suite on main.

  <details><summary>How it went</summary>

  ${REFLECTION.replaceAll('\n', '\n  ')}

  </details>
`,
  )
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
  assert.deepEqual(of(p, PLAN)[0]!.data, {
    id: 'faster',
    title: 'Faster tests',
    description: 'Make the browser suite faster.',
    steps: PLAN_STEPS,
  })
  const steps = taskOf(readEvents(p.file), 'goldens', 'faster')!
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

test('a reflection or a log line is markdown without HTML: < and & outside code are text', () => {
  assert.equal(noHtml('✗ <title> · ended & done'), '✗ &lt;title> · ended &amp; done')
  assert.equal(noHtml('run `task new <page> <id>` then **ok**'), 'run `task new <page> <id>` then **ok**')
  assert.equal(noHtml('a <b> `<c>` <d>'), 'a &lt;b> `<c>` &lt;d>')
})
