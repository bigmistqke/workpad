import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { Command, CommandContext } from '../../src/define.ts'
import { readEvents } from '../../src/events.ts'
import progress, { task } from './index.ts'
import { countOf, missingParts, stepsOf, tasksFile, tick } from './tasks.ts'

const TASKS = `# Faster tests

Make the browser suite faster.

:::timeline
- [x] Baseline :when[2026-12-07 10:00]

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
**Next:** added "Server start" below.
`

test('tasks: the steps of the timeline, sub steps too; the count is the ticked out of all', () => {
  const { steps, problems } = stepsOf(TASKS)
  assert.deepEqual(problems, [])
  assert.deepEqual(
    steps.map(s => [s.title, s.checked, s.depth]),
    [
      ['Baseline', true, 0],
      ['Setup in-process', false, 0],
      ['Share the host', false, 1],
      ['Share the server', false, 1],
      ['The slowest 15', false, 0],
    ],
  )
  assert.deepEqual(countOf(TASKS), { n: 1, total: 5 })
})

test('tasks: a file without a timeline, with more than a list in it, or a title twice is a problem', () => {
  assert.match(stepsOf('- [ ] a\n').problems[0]!, /no `:::timeline`/)
  assert.match(stepsOf(':::timeline\nText.\n\n- [ ] a\n:::\n').problems[0]!, /a list and nothing else/)
  assert.match(stepsOf(':::timeline\n- [ ] a\n- [x] A\n:::\n').problems[0]!, /two steps titled "A"/)
  assert.match(stepsOf(':::timeline\n:::\n').problems[0]!, /a list and nothing else/)
})

test('tasks: a reflection has Happened, Why different and Next, each with words after it', () => {
  assert.deepEqual(missingParts(REFLECTION), [])
  assert.deepEqual(missingParts('Happened: x\nwhy different: y\n- **Next**: z'), [])
  assert.deepEqual(missingParts('**Happened:** x\n**Next:**\n'), ['Why different', 'Next'])
  assert.deepEqual(missingParts(''), ['Happened', 'Why different', 'Next'])
})

test('tasks: a tick sets [x], the time on its line, and folds the reflection under its description', () => {
  const out = tick(TASKS, 'setup  in-process', REFLECTION, '2026-12-07 18:40')
  assert.equal(
    out,
    TASKS.replace(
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
  assert.deepEqual(countOf(out), { n: 2, total: 5 })
  assert.deepEqual(stepsOf(out).problems, [])
  // the last step, without a description or sub steps
  const last = tick(out, 'The slowest 15', REFLECTION, '2026-12-07 19:00')
  assert.match(last, /- \[x\] The slowest 15 :when\[2026-12-07 19:00\]\n\n {2}<details><summary>How it went<\/summary>\n/)
  assert.match(last, / {2}<\/details>\n:::\n$/)
  // a plain step gets its box
  assert.match(tick(':::timeline\n- Plain\n:::\n', 'Plain', REFLECTION, 'now'), /^:::timeline\n- \[x\] Plain :when\[now\]\n/)
  assert.throws(() => tick(TASKS, 'Nope', REFLECTION, 'now'), /no step titled "Nope"\. The steps:\n {2}Baseline\n {2}Setup in-process\n {4}Share the host/)
  assert.throws(() => tick(TASKS, 'Baseline', REFLECTION, 'now'), /ticked already/)
})

// ---- the commands ----

function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-tasks-'))
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'pages', 'goldens.md'), '# Goldens\n\nThe tests :progress{id=faster}\n')
  return { dir, wp, file: path.join(wp, 'events.ndjson') }
}

/** A server that says each text has `problems`, as /api/blocks does. */
async function fakeServer(problems: string[]) {
  const server = http.createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ html: [''], islands: {}, styles: [], problems: [problems] }))
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as { port: number }
  return { base: `http://127.0.0.1:${port}`, close: () => server.close() }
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

test('task new: checks the tasks, then writes them; a problem exits 1 with nothing written', async () => {
  const p = tempProject()
  const fine = await fakeServer([])
  const bad = await fakeServer(['no block `:::nosuch` here'])
  try {
    const cmd = task().commands!.new!
    const written = await run(p, cmd, ['faster'], { file: file(p, 'in.md', TASKS) }, fine.base)
    assert.equal(written.exit, 0)
    assert.match(written.out, /wrote .*tasks\/faster\.md: 1 \/ 5 ticked/)
    assert.equal(fs.readFileSync(tasksFile(p.wp, 'faster'), 'utf8'), TASKS)

    // the render's problems, and the file's own
    const refused = await run(p, cmd, ['other'], { file: file(p, 'bad.md', ':::timeline\n- [ ] a\n- [ ] a\n:::\n') }, bad.base)
    assert.equal(refused.exit, 1)
    assert.match(refused.err, /nothing written/)
    assert.match(refused.err, /two steps titled "a"/)
    assert.match(refused.err, /no block `:::nosuch`/)
    assert.equal(fs.existsSync(tasksFile(p.wp, 'other')), false)
    await assert.rejects(run(p, cmd, ['faster'], {}), /usage/)
  } finally {
    fine.close()
    bad.close()
  }
})

test('progress: with a tasks file its count is the ticked steps; without one n/m as given', async () => {
  const p = tempProject()
  const cmd = progress().commands!['']!
  await run(p, cmd, ['goldens', 'faster', '3/7', 'counted by hand'])
  assert.deepEqual(readEvents(p.file).at(-1)!.data, { id: 'faster', n: 3, total: 7, note: 'counted by hand', state: 'running', eta: null })

  fs.mkdirSync(path.dirname(tasksFile(p.wp, 'faster')), { recursive: true })
  fs.writeFileSync(tasksFile(p.wp, 'faster'), TASKS)
  const counted = await run(p, cmd, ['goldens', 'faster', 'setting up'], { eta: '20m' })
  assert.match(counted.out, /faster 1 \/ 5 · setting up · ~20 min left/)
  const given = await run(p, cmd, ['goldens', 'faster', '5/5', 'all of them'])
  assert.match(given.err, /has a tasks file: its count is the ticked steps, not 5\/5/)
  assert.deepEqual(readEvents(p.file).at(-1)!.data, { id: 'faster', n: 1, total: 5, note: 'all of them', state: 'running', eta: null })
  await run(p, cmd, ['goldens', 'faster', 'done', 'finished'])
  assert.equal(readEvents(p.file).at(-1)!.data!.state, 'done')
})

test('task tick: ticks the step, moves the progress, and prints the steps still open', async () => {
  const p = tempProject()
  fs.mkdirSync(path.dirname(tasksFile(p.wp, 'faster')), { recursive: true })
  fs.writeFileSync(tasksFile(p.wp, 'faster'), TASKS)
  const cmd = task().commands!.tick!
  await run(p, progress().commands!['']!, ['goldens', 'faster', 'starting'])

  // refused: no reflection, a part missing, an unknown title; nothing changes
  await assert.rejects(run(p, cmd, ['faster', 'Setup in-process']), /needs its reflection/)
  await assert.rejects(
    run(p, cmd, ['faster', 'Setup in-process'], { reflection: file(p, 'r1.md', '**Happened:** x\n') }),
    /lacks \*\*Why different:\*\*, \*\*Next:\*\*/,
  )
  const reflection = file(p, 'r.md', REFLECTION)
  await assert.rejects(run(p, cmd, ['faster', 'Nope'], { reflection }), /no step titled "Nope"\. The steps:/)
  assert.equal(fs.readFileSync(tasksFile(p.wp, 'faster'), 'utf8'), TASKS)

  const { out } = await run(p, cmd, ['faster', 'Setup in-process'], { reflection })
  assert.match(fs.readFileSync(tasksFile(p.wp, 'faster'), 'utf8'), /- \[x\] Setup in-process :when\[\d{4}-\d\d-\d\d \d\d:\d\d\]\n/)
  const e = readEvents(p.file).at(-1)!
  assert.equal(e.page, 'goldens')
  assert.deepEqual(e.data, { id: 'faster', n: 2, total: 5, note: 'ticked Setup in-process', state: 'running', eta: null })
  assert.match(out, /^goldens: faster 2 \/ 5 · ticked Setup in-process · /)
  assert.match(out, /\nStill open:\n {4}- \[ \] Share the host\n {4}- \[ \] Share the server\n {2}- \[ \] The slowest 15$/)

  // the last step: the progress runs on until `done`
  for (const t of ['Share the host', 'Share the server']) await run(p, cmd, ['faster', t], { reflection })
  const last = await run(p, cmd, ['faster', 'The slowest 15'], { reflection })
  assert.equal(readEvents(p.file).at(-1)!.data!.state, 'running')
  assert.match(last.out, /5 \/ 5 · ticked The slowest 15/)
  assert.match(last.out, /Every step is ticked\. `workpad progress goldens faster done "<note>"` ends it/)
})
