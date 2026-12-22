// Migration steps: their order, the record, what each part changes (and only that), the dry run,
// the copy and the write, and what refuses a project with steps left. Workpad has no steps of its
// own yet: the tests put one in its list for as long as they run.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import '../test/servers.ts'
import { run } from './cli.ts'
import { project as projectAt } from './config.ts'
import { migrations, machineMigrations } from './migrations.ts'
import {
  backups,
  changeBlocks,
  changeLinks,
  checkOwners,
  describe,
  dueSteps,
  plan,
  planMachine,
  refusalOf,
  write,
  type Owner,
} from './migrate.ts'
import { readRecord, renameAttribute, step, writeRecord, type MachineStep, type Step } from './steps.ts'
import { serveProject } from './serve.ts'
import { versionsOf } from './set.ts'
import type { WpEvent } from './define.ts'

// a machine of the tests' own: no machine config, its own port claims
const machine = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-machine-'))
process.env.WORKPAD_HOME = machine
process.env.WORKPAD_STATE = path.join(machine, 'state')
process.on('exit', () => fs.rmSync(machine, { recursive: true, force: true }))

const temps: string[] = []
afterEach(() => {
  migrations.length = 0
  machineMigrations.length = 0
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

const temp = (name: string) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `wp-migrate-${name}-`)))
  temps.push(dir)
  return dir
}

const ev = (id: string, page: string, type: string, data: Record<string, unknown> = {}): WpEvent =>
  ({ id, ts: '2026-12-22T10:00:00.000Z', page, type, action: null, data }) as WpEvent

/** A project as the rename's step finds one: pads in pages/, events naming their page, a gone record. */
function oldProject() {
  const dir = temp('project')
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages', 'notes'), { recursive: true })
  fs.mkdirSync(path.join(wp, 'archive', '.gone'), { recursive: true })
  fs.mkdirSync(path.join(wp, 'chat'), { recursive: true })
  const plan = '# Plan\n\nSee [the chat](#chat:page) and [another](#chat:pages).\n\n```md\n::chat{name=page}\n```\n\n::chat{name=page}\n'
  fs.writeFileSync(path.join(wp, 'pages', 'plan.md'), plan)
  fs.writeFileSync(path.join(wp, 'pages', 'notes', 'a.md'), ':::task{page=plan id=build}\nx\n:::\n')
  fs.writeFileSync(path.join(wp, 'archive', 'old.md'), '# Old\n\n::chat{name=page}\n')
  fs.writeFileSync(
    path.join(wp, 'archive', '.gone', 'gone.json'),
    JSON.stringify({ page: 'gone', archives: [], events: [ev('g1', 'gone', 'chat:message', { chat: 'page' })] }) + '\n',
  )
  fs.writeFileSync(path.join(wp, '.gitignore'), 'pages/\narchive/\nevents.ndjson\ntoken\n')
  fs.writeFileSync(path.join(wp, 'token'), 'secret\n')
  // a picture a chat keeps: bytes, not text
  fs.writeFileSync(path.join(wp, 'chat', 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]))
  const chatVersion = versionsOf(plan).find(v => v?.startsWith('chat:page@'))!
  const events = [
    ev('e1', 'plan', 'chat:message', { chat: 'page', text: 'hi' }),
    ev('e2', 'plan', 'chat:message', { chat: 'other', text: 'yo' }),
    ev('e3', 'plan', 'workpad:flag', { ids: [chatVersion, 'e1'], flag: 'seen' }),
    ev('e4', 'plan', 'old:drop'),
  ]
  fs.writeFileSync(path.join(wp, 'events.ndjson'), events.map(e => JSON.stringify(e)).join('\n') + '\n')
  // the workpad that runs the rename finds pads in pads/, where its first step puts them
  const renamed = { ...projectAt(dir)!, pagesDir: path.join(wp, 'pads') }
  return { dir, wp, project: projectAt(dir)!, renamed, chatVersion }
}

/** The steps of the rename, as the pad writes them: workpad's own, the chat's, the task's. */
const renameOwners = (): Owner[] => [
  {
    name: 'workpad',
    steps: [
      step(1, 'pages → pads', {
        files: {
          'pages/': { moveTo: 'pads/' },
          pages: { write: 'This project moved to .workpad/pads/.\n' },
          '.gitignore': (text: string) => text.replace(/^pages\/$/m, 'pads/'),
          'archive/.gone/*.json': ({ page, ...record }: { page: string }) => (page ? { ...record, pad: page } : record),
        },
        events: {
          'old:drop': () => null,
        },
      }),
    ],
  },
  {
    name: 'chat',
    steps: [
      step(1, "the pad's own chat is pad", {
        after: { workpad: 1 },
        events: { 'chat:message': e => (e.data.chat === 'page' ? { ...e, data: { ...e.data, chat: 'pad' } } : e) },
        blocks: { chat: b => (b.attrs.name === 'page' ? { ...b, attrs: { ...b.attrs, name: 'pad' } } : b) },
        links: { '#chat:page': '#chat:pad' },
      }),
    ],
  },
  { name: 'task', steps: [step(1, '::task{page=} is pad=', { after: { workpad: 1 }, blocks: { task: b => renameAttribute(b, 'page', 'pad') } })] },
]

test('the record: none is every owner at 0; written and read back; one that is no record is refused', () => {
  const dir = temp('record')
  assert.deepEqual(readRecord(dir), {})
  writeRecord(dir, { chat: 2, workpad: 1 })
  assert.equal(fs.readFileSync(path.join(dir, 'versions.json'), 'utf8'), '{\n  "workpad": 1,\n  "chat": 2\n}\n')
  assert.deepEqual(readRecord(dir), { workpad: 1, chat: 2 })
  fs.writeFileSync(path.join(dir, 'versions.json'), '{ "chat": "two" }')
  assert.throws(() => readRecord(dir), /chat's version "two" is not a version/)
})

test('steps run by number, a step after the steps its `after` names; what is past the record only', () => {
  const owners: Owner[] = [
    { name: 'workpad', steps: [step(1, 'a', {}), step(2, 'b', {})] },
    { name: 'chat', steps: [step(1, 'c', { after: { workpad: 2 } }), step(2, 'd', {})] },
    { name: 'task', steps: [step(1, 'e', { after: { chat: 1 } })] },
  ]
  const order = (record = {}) => dueSteps(owners, record).map(d => `${d.owner} ${d.step.version}`)
  assert.deepEqual(order(), ['workpad 1', 'workpad 2', 'chat 1', 'chat 2', 'task 1'])
  assert.deepEqual(order({ workpad: 2, chat: 1 }), ['chat 2', 'task 1'])
  assert.deepEqual(order({ workpad: 2, chat: 2, task: 1 }), [])
  // two that wait on each other
  assert.throws(
    () =>
      dueSteps(
        [
          { name: 'a', steps: [step(1, 'x', { after: { b: 1 } })] },
          { name: 'b', steps: [step(1, 'y', { after: { a: 1 } })] },
        ],
        {},
      ),
    /wait on each other/,
  )
  assert.throws(() => checkOwners([{ name: 'chat', steps: [step(1, 'x', {}), step(1, 'y', {})] }]), /two steps are chat 1/)
  assert.throws(() => checkOwners([{ name: 'chat', steps: [step(2, 'x', {}), step(1, 'y', {})] }]), /numbers rise/)
  assert.throws(() => checkOwners([{ name: 'chat', steps: [step(1, 'x', { after: { task: 1 } })] }]), /no loaded plugin is named task/)
  assert.throws(() => step(0, 'x', {}), /whole number from 1/)
})

test('refusalOf: steps due, named; a record newer than the steps, named; else nothing', () => {
  const owners: Owner[] = [{ name: 'workpad', steps: [step(1, 'a', {})] }, { name: 'chat', steps: [] }]
  assert.match(refusalOf(owners, {})!, /older than this workpad: workpad 1 is due\.\nSee what changes with `workpad migrate`/)
  assert.equal(refusalOf(owners, { workpad: 1 }), null)
  assert.match(refusalOf(owners, { workpad: 1, chat: 3 })!, /migrated by a newer workpad: it is at chat 3.*reach chat 0\. Update workpad/)
})

test('blocks: only the named directives change, the rest byte for byte, code fences untouched', () => {
  const source = '# T\n\n```md\n::chat{name=page}\n```\n\n::chat{name=page   }\n\n:::form[Which one? [x]]{name=q #id}\n::chat{name=page}\n:::\n\nText :badge[b]{tone=x} here.\n'
  const { text, count } = changeBlocks(source, {
    chat: b => (b.attrs.name === 'page' ? { ...b, attrs: { ...b.attrs, name: 'pad' } } : b),
    form: b => ({ ...b, label: 'Which two?' }),
    badge: b => b,
  })
  assert.equal(count, 3)
  assert.equal(
    text,
    '# T\n\n```md\n::chat{name=page}\n```\n\n::chat{name=pad}\n\n:::form[Which two?]{name=q #id}\n::chat{name=pad}\n:::\n\nText :badge[b]{tone=x} here.\n',
  )
  // a block written whole
  assert.equal(changeBlocks('a\n\n::chat{name=x}\n', { chat: b => ({ ...b, text: '::chat{name=y}' }) }).text, 'a\n\n::chat{name=y}\n')
  assert.equal(changeBlocks(source, { chat: b => b }).count, 0)
})

test('links: an anchor renamed in links and definitions, not a longer one, not in code', () => {
  const source = 'A [x](#chat:page), [y](other.md#chat:page), [z](#chat:pages), `[c](#chat:page)`.\n\n[d]: #chat:page\n'
  const { text, count } = changeLinks(source, { '#chat:page': '#chat:pad' })
  assert.equal(count, 3)
  assert.equal(text, 'A [x](#chat:pad), [y](other.md#chat:pad), [z](#chat:pages), `[c](#chat:page)`.\n\n[d]: #chat:pad\n')
})

test('a dry run says what each step would change and writes nothing; --write copies, applies and records; again, nothing', async () => {
  const p = oldProject()
  const before = fs.readFileSync(path.join(p.wp, 'events.ndjson'), 'utf8')
  const planned = await plan(p.renamed, { owners: renameOwners(), machine: null })
  const said = describe(planned)
  assert.match(said, /^This project is at workpad 0, chat 0, task 0; this workpad's steps reach workpad 1, chat 1, task 1\./)
  assert.match(said, /workpad 1 +pages → pads\n  move +\.workpad\/pages\/ → \.workpad\/pads\/ \(2 files\)\n  write +\.workpad\/pages\n  edit +\.workpad\/\.gitignore\n  edit +\.workpad\/archive\/\.gone\/gone\.json\n  events +1 in the log: old:drop/)
  assert.match(said, /chat 1 +the pad's own chat is pad \(after workpad 1\)\n  events +1 in the log, 1 in 1 gone record: chat:message\n  blocks +::chat in 1 pad, 1 archived\n  flags +1 seen flag carried to the rewritten blocks\n  links +#chat:page → #chat:pad in 1 pad/)
  assert.match(said, /task 1 +::task\{page=\} is pad= \(after workpad 1\)\n  blocks +::task in 1 pad/)
  assert.match(describe(planned, { diff: true }), /^-::chat\{name=page\}\n\+::chat\{name=pad\}$/m)
  // nothing written by a dry run
  assert.ok(fs.statSync(path.join(p.wp, 'pages')).isDirectory())
  assert.equal(fs.readFileSync(path.join(p.wp, 'events.ndjson'), 'utf8'), before)

  const { backup } = write(planned)
  // the copy: all of .workpad as it was, the token too, in a folder git ignores
  assert.ok(backup && backup.startsWith(path.join(p.wp, 'backup') + path.sep))
  assert.equal(fs.readFileSync(path.join(backup!, 'token'), 'utf8'), 'secret\n')
  assert.ok(fs.existsSync(path.join(backup!, 'pages', 'plan.md')))
  assert.match(fs.readFileSync(path.join(p.wp, 'backup', '.gitignore'), 'utf8'), /^\*$/m)
  // what the steps changed
  assert.equal(fs.readFileSync(path.join(p.wp, 'pages'), 'utf8'), 'This project moved to .workpad/pads/.\n')
  const pad = fs.readFileSync(path.join(p.wp, 'pads', 'plan.md'), 'utf8')
  assert.equal(pad, '# Plan\n\nSee [the chat](#chat:pad) and [another](#chat:pages).\n\n```md\n::chat{name=page}\n```\n\n::chat{name=pad}\n')
  assert.equal(fs.readFileSync(path.join(p.wp, 'pads', 'notes', 'a.md'), 'utf8'), ':::task{pad=plan id=build}\nx\n:::\n')
  assert.equal(fs.readFileSync(path.join(p.wp, 'archive', 'old.md'), 'utf8'), '# Old\n\n::chat{name=pad}\n')
  assert.equal(fs.readFileSync(path.join(p.wp, '.gitignore'), 'utf8'), 'pads/\narchive/\nevents.ndjson\ntoken\n')
  assert.deepEqual([...fs.readFileSync(path.join(p.wp, 'chat', 'pic.png'))], [0x89, 0x50, 0x4e, 0x47, 0xff, 0x00])
  const gone = JSON.parse(fs.readFileSync(path.join(p.wp, 'archive', '.gone', 'gone.json'), 'utf8'))
  assert.equal(gone.pad, 'gone')
  assert.equal(gone.events[0].data.chat, 'pad')
  const events = fs.readFileSync(path.join(p.wp, 'events.ndjson'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  assert.deepEqual(events.map(e => e.id), ['e1', 'e2', 'e3'], 'ids and order kept, the dropped one gone')
  assert.equal(events[0].data.chat, 'pad')
  assert.equal(events[1].data.chat, 'other')
  // the reader's seen flag follows the chat it was for
  const now = versionsOf(pad).find(v => v?.startsWith('chat:pad@'))
  assert.deepEqual(events[2].data.ids, [now, 'e1'])
  assert.deepEqual(readRecord(p.wp), { workpad: 1, chat: 1, task: 1 })

  // again: nothing due
  const again = await plan(p.renamed, { owners: renameOwners(), machine: null })
  assert.equal(again.ran.length, 0)
  assert.equal(describe(again), 'Nothing to migrate: this project is at workpad 1, chat 1, task 1.')
  // and the steps, run on data already new, change nothing
  writeRecord(p.wp, {})
  const rerun = await plan(p.renamed, { owners: renameOwners(), machine: null })
  assert.deepEqual(rerun.tree.changes(), [])
  assert.ok(rerun.ran.every(r => r.notes.length === 0), describe(rerun))
})

test('a step that throws is named, and nothing is written', async () => {
  const p = oldProject()
  const owners: Owner[] = [
    { name: 'workpad', steps: [step(1, 'fine', { files: { 'pages/': { moveTo: 'pads/' } } }), step(2, 'breaks', { run: () => { throw new Error('no such thing') } })] },
  ]
  await assert.rejects(plan(p.project, { owners, machine: null }), /workpad 2 \(breaks\) failed: no such thing/)
  assert.ok(fs.statSync(path.join(p.wp, 'pages')).isDirectory())
  assert.deepEqual(readRecord(p.wp), {})
  assert.deepEqual(backups(p.wp), [])
})

test("run: the tree as the steps before left it, with what the parts do; a step's notes", async () => {
  const p = oldProject()
  const seen: string[] = []
  const owners: Owner[] = [
    {
      name: 'workpad',
      steps: [
        step(1, 'move', { files: { 'pages/': { moveTo: 'pads/' } } }),
        step(2, 'by hand', {
          run: tree => {
            seen.push(...tree.list('pads'))
            tree.write('pads/new.md', '# New\n')
            tree.events({ '*': e => ({ ...e, data: { ...e.data, touched: true } }) })
            tree.carryFlags('plan', p.chatVersion, 'chat:pad@000000')
            tree.note('wrote', 'a pad of its own')
          },
        }),
      ],
    },
  ]
  const planned = await plan(p.project, { owners, machine: null })
  assert.deepEqual(seen, ['pads/notes/a.md', 'pads/plan.md'])
  assert.match(describe(planned), /workpad 2 +by hand\n  events +4 in the log, 1 in 1 gone record: every event\n  wrote +a pad of its own/)
  write(planned)
  assert.equal(fs.readFileSync(path.join(p.wp, 'pads', 'new.md'), 'utf8'), '# New\n')
  const flag = fs.readFileSync(path.join(p.wp, 'events.ndjson'), 'utf8').split('\n').map(l => l && JSON.parse(l)).find(e => e?.id === 'e3')
  assert.deepEqual(flag.data.ids, ['chat:pad@000000', 'e1'])
  assert.equal(flag.data.touched, true)
})

test("config: a step says what .workpad/config.ts must change; --write waits for it", async () => {
  const p = oldProject()
  fs.writeFileSync(
    path.join(p.wp, 'config.ts'),
    `import { defineConfig, definePlugin, step } from '@bigmistqke/workpad'
export default defineConfig({
  name: 'old-name',
  plugins: [definePlugin({ name: 'demo', migrations: [step(1, 'no old name', { config: c => (c.name === 'old-name' ? ['name: old-name is gone, write new-name'] : []) })] })],
})
`,
  )
  const planned = await plan(p.project, { machine: null })
  assert.deepEqual(planned.config, ['demo 1: name: old-name is gone, write new-name'])
  const out = await cli(p.dir, ['migrate', '--write'])
  assert.equal(out.code, 1, out.stdout)
  assert.match(out.stderr, /config\.ts needs changing by hand first:\n  demo 1: name: old-name is gone/)
  assert.deepEqual(readRecord(p.wp), {})
})

test('the machine config: its steps on its JSON, a record and a copy beside it', () => {
  const home = temp('home')
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ entries: { a: 1 }, port: 4777 }))
  const steps: MachineStep[] = [
    { version: 1, title: 'entries → root', config: ({ entries, ...c }) => (entries ? { ...c, root: { include: [] } } : c) },
  ]
  const planned = planMachine(home, steps)!
  assert.deepEqual(JSON.parse(planned.after), { port: 4777, root: { include: [] } })
  machineMigrations.push(...steps)
  const p = oldProject()
  const { machineBackup } = write({ project: p.project, states: [], ran: [], config: [], newer: null, tree: null as any, machine: planned })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')), { port: 4777, root: { include: [] } })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(machineBackup!, 'config.json'), 'utf8')).entries, { a: 1 })
  assert.deepEqual(readRecord(home), { workpad: 1 })
  assert.equal(planMachine(home, steps), null, 'nothing due once recorded')
})

/** Run `workpad <args>` in-process, in `cwd`, with a machine folder of its own. */
async function cli(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const out = new PassThrough()
  const err = new PassThrough()
  let stdout = ''
  let stderr = ''
  out.on('data', d => (stdout += d))
  err.on('data', d => (stderr += d))
  const home = temp('cli-home')
  const code = await run(args, {
    cwd,
    env: { ...process.env, WORKPAD_HOME: home, WORKPAD_STATE: path.join(home, 'state'), ...env },
    stdout: out,
    stderr: err,
  })
  return { code, stdout, stderr }
}

const testStep = (): Step =>
  step(1, 'a step for the tests', { files: { 'pages/hello.md': (t: string) => t.replace('old', 'new') } })

test('the command line: a project with steps left is refused but by migrate, where and help; migrate runs them', async () => {
  const dir = temp('cli')
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.workpad', 'pages', 'hello.md'), '# old\n')
  migrations.push(testStep())

  const status = await cli(dir, ['status'])
  assert.equal(status.code, 1)
  assert.match(status.stderr, /^workpad: This project's data is older than this workpad: workpad 1 is due\.\nSee what changes with `workpad migrate`, then run `workpad migrate --write`\.\n$/)
  assert.equal((await cli(dir, ['where'])).code, 0)
  assert.equal((await cli(dir, ['help'])).code, 0)
  assert.match((await cli(dir, ['migrate', '--help'])).stdout, /--write +copy \.workpad/)

  const dry = await cli(dir, ['migrate'])
  assert.equal(dry.code, 0, dry.stderr)
  assert.match(dry.stdout, /workpad 1 +a step for the tests\n  edit +\.workpad\/pages\/hello\.md\n\nNothing written\./)
  const diff = await cli(dir, ['migrate', '--diff'])
  assert.match(diff.stdout, /^-# old\n\+# new$/m)
  assert.equal(fs.readFileSync(path.join(dir, '.workpad', 'pages', 'hello.md'), 'utf8'), '# old\n')

  const wrote = await cli(dir, ['migrate', '--write'])
  assert.equal(wrote.code, 0, wrote.stderr)
  assert.match(wrote.stdout, /^Copied \.workpad to \.workpad\/backup\/[\dT-]+\/\.\nworkpad 1 +a step for the tests +done\n\.workpad\/versions\.json: workpad 1\.\n$/)
  assert.equal(fs.readFileSync(path.join(dir, '.workpad', 'pages', 'hello.md'), 'utf8'), '# new\n')
  assert.equal((await cli(dir, ['status'])).code, 0)
  const again = await cli(dir, ['migrate', '--write'])
  assert.equal(again.stdout, 'Nothing to migrate: this project is at workpad 1.\n')

  // --undo puts the copy back, the record with it
  const undo = await cli(dir, ['migrate', '--undo'])
  assert.equal(undo.code, 0, undo.stderr)
  assert.equal(fs.readFileSync(path.join(dir, '.workpad', 'pages', 'hello.md'), 'utf8'), '# old\n')
  assert.deepEqual(readRecord(path.join(dir, '.workpad')), {})

  // a record newer than this workpad's steps
  writeRecord(path.join(dir, '.workpad'), { workpad: 2 })
  const newer = await cli(dir, ['status'])
  assert.equal(newer.code, 1)
  assert.match(newer.stderr, /migrated by a newer workpad: it is at workpad 2/)
})

test('workpad init writes each owner\'s newest number: nothing is due on a new project', async () => {
  migrations.push(testStep())
  const dir = temp('init')
  const out = await cli(dir, ['init'])
  assert.equal(out.code, 0, out.stderr)
  assert.deepEqual(readRecord(path.join(dir, '.workpad')), { workpad: 1 })
  assert.match(fs.readFileSync(path.join(dir, '.workpad', '.gitignore'), 'utf8'), /^versions\.json$/m)
  assert.match(fs.readFileSync(path.join(dir, '.workpad', '.gitignore'), 'utf8'), /^token$/m)
  assert.equal((await cli(dir, ['status'])).code, 0)
})

test("a project's server doesn't start with a plugin's steps left; migrate --write refuses while a server serves it", async () => {
  const dir = temp('server')
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
  const config = (steps: string) =>
    fs.writeFileSync(
      path.join(wp, 'config.ts'),
      `import { defineConfig, definePlugin, step } from '@bigmistqke/workpad'
export default defineConfig({ plugins: [definePlugin({ name: 'demo', migrations: [${steps}] })] })
`,
    )
  config(`step(1, 'demo data', { files: { 'demo.json': d => d } })`)
  const port = await freePort()
  await assert.rejects(serveProject(projectAt(dir)!, [port]), /older than this workpad: demo 1 is due/)

  // check, which loads the plugins, says so too
  const check = await cli(dir, ['check'])
  assert.equal(check.code, 1)
  assert.match(check.stderr, /demo 1 is due/)

  writeRecord(wp, { demo: 1 })
  const serving = await serveProject(projectAt(dir)!, [port])
  assert.ok(serving)
  try {
    migrations.push(testStep())
    fs.writeFileSync(path.join(wp, 'pages', 'hello.md'), '# old\n')
    const out = await cli(dir, ['migrate', '--write'])
    assert.equal(out.code, 1)
    assert.match(out.stderr, new RegExp(`^workpad: The server on port ${serving!.port} \\(pid ${process.pid}\\) serves this project; stop it first\\.`))
    assert.equal(fs.readFileSync(path.join(wp, 'pages', 'hello.md'), 'utf8'), '# old\n')
  } finally {
    await serving!.close()
  }
})

function freePort(): Promise<number> {
  return new Promise(resolve => {
    const s = http.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => resolve(port))
    })
  })
}

// ---- typed steps: checked by `npm run check`, nothing to run ------------------------------------

type V1 = { 'demo:plan': { id: string; text: string }; 'demo:tick': { id: string } }
type V2 = { 'demo:plan': { id: string; title: string }; 'demo:tick': { id: string } }
export const typed = [
  step<V1, V2>(2, 'plans have titles', { events: { 'demo:plan': e => ({ ...e, data: { id: e.data.id, title: e.data.text } }) } }),
  // @ts-expect-error: a shape changed without its function
  step<V1, V2>(2, 'forgot the plan', { events: {} }),
  // @ts-expect-error: a function for a shape that still fits
  step<V1, V2>(2, 'a tick', { events: { 'demo:plan': e => ({ ...e, data: { id: e.data.id, title: '' } }), 'demo:tick': e => e } }),
  // @ts-expect-error: the old shape returned
  step<V1, V2>(2, 'wrong shape', { events: { 'demo:plan': e => e } }),
]
