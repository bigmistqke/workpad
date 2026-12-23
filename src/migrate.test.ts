// Migration steps: their order, the record, what each part changes (and only that), the dry run,
// the copy and the write, and what refuses a project with steps left. The steps are the real ones:
// workpad's own (src/migrations.ts: pages/ to pads/, then the log says pad), the chat's and the
// task's; a test that adds one puts it after them, for as long as it runs.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import '../test/servers.ts'
import { newestVersions } from '../test/fixture.ts'
import { run } from './cli.ts'
import { project as projectAt } from './config.ts'
import { PAGES_TOMBSTONE, migrations, machineMigrations } from './migrations.ts'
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
import { newest, readRecord, step, writeRecord, type MachineStep, type Step } from './steps.ts'
import { migrations as chatMigrations } from '../plugins/chat/index.ts'
import { migrations as taskMigrations } from '../plugins/task/index.ts'
import { serveProject } from './serve.ts'
import { channelsDir } from './channel-moves.ts'
import { versionsOf } from './set.ts'
import type { WpEvent } from './define.ts'

// a machine of the tests' own: no machine config, its own port claims
const machine = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-machine-'))
process.env.WORKPAD_HOME = machine
process.env.WORKPAD_STATE = path.join(machine, 'state')
process.on('exit', () => fs.rmSync(machine, { recursive: true, force: true }))

/** Workpad's own steps, put back after each test that adds one. */
const own = [...migrations]
const temps: string[] = []
afterEach(() => {
  migrations.splice(0, Infinity, ...own)
  machineMigrations.length = 0
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

const temp = (name: string) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `wp-migrate-${name}-`)))
  temps.push(dir)
  return dir
}

const ev = (id: string, page: string, type: string, data: Record<string, unknown> = {}): WpEvent =>
  ({ id, ts: '2026-12-22T10:00:00.000Z', page, type, action: null, data }) as unknown as WpEvent

/** A project as the rename's steps find one: pads in pages/, events naming their page, a gone record. */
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
  // the chat at the bottom of every pad, which no pad's text holds, seen with its title as 0.30 wrote it
  const endChat = versionsOf('::chat[Questions or remarks about this page]{name=page}')[0]!
  const events = [
    ev('e1', 'plan', 'chat:message', { chat: 'page', text: 'hi' }),
    ev('e2', 'plan', 'chat:message', { chat: 'other', text: 'yo' }),
    ev('e3', 'plan', 'workpad:flag', { ids: [chatVersion, 'e1'], flag: 'seen' }),
    ev('e4', '', 'workpad:unsubscribe', { agent: 'a', page: 'plan' }),
    ev('e5', 'notes/a', 'workpad:flag', { ids: [endChat], flag: 'seen' }),
  ]
  fs.writeFileSync(path.join(wp, 'events.ndjson'), events.map(e => JSON.stringify(e)).join('\n') + '\n')
  return { dir, wp, project: projectAt(dir)!, chatVersion }
}

/** The steps of the rename: workpad's own (the folder, then the log), the chat's and the task's. */
const renameOwners = (): Owner[] => [
  { name: 'workpad', steps: migrations },
  { name: 'chat', steps: chatMigrations },
  { name: 'task', steps: taskMigrations },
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
  const planned = await plan(p.project, { owners: renameOwners(), machine: null })
  const said = describe(planned)
  assert.match(said, /^This project is at workpad 0, chat 0, task 0; this workpad's steps reach workpad 2, chat 1, task 1\./)
  assert.match(said, /workpad 1 +pages → pads\n  move +\.workpad\/pages\/ → \.workpad\/pads\/ \(2 files\)\n  write +\.workpad\/pages\n  edit +\.workpad\/\.gitignore\n/)
  assert.match(
    said,
    /workpad 2 +the log says pad\n  edit +\.workpad\/archive\/\.gone\/gone\.json\n  events +5 in the log, 1 in 1 gone record: every event\n  events +1 in the log: workpad:unsubscribe\n/,
  )
  assert.match(said, /chat 1 +the pad's own chat is pad \(after workpad 2\)\n  events +1 in the log, 1 in 1 gone record: chat:message\n  events +1 in the log: workpad:flag\n  blocks +::chat in 1 pad, 1 archived\n  flags +1 seen flag carried to the rewritten blocks\n  links +#chat:page → #chat:pad in 1 pad/)
  assert.match(said, /task 1 +::task\{page=\} is pad= \(after workpad 1\)\n  blocks +::task in 1 pad/)
  // --diff: the move in one line, a moved pad's lines against its text where it was
  const diff = describe(planned, { diff: true })
  assert.match(diff, /^moved \.workpad\/pages\/ → \.workpad\/pads\/ \(2 files\)$/m)
  assert.match(diff, /^--- \.workpad\/pages\/plan\.md\n\+\+\+ \.workpad\/pads\/plan\.md$/m)
  assert.match(diff, /^-::chat\{name=page\}\n\+::chat\{name=pad\}$/m)
  assert.doesNotMatch(diff, /^[-+]# Plan$/m, 'no line of a moved pad that stays as it was')
  assert.doesNotMatch(diff, /^\+\+\+ \.workpad\/pages\//m, 'nothing said gone from where it moved')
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
  assert.equal(fs.readFileSync(path.join(p.wp, 'pages'), 'utf8'), PAGES_TOMBSTONE)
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
  assert.deepEqual(events.map(e => e.id), ['e1', 'e2', 'e3', 'e4', 'e5'], 'ids and order kept')
  // every event names its pad, in the place its page was; an unsubscribe's data too
  assert.ok(events.every(e => 'pad' in e && !('page' in e)))
  assert.deepEqual(Object.keys(events[0]), ['id', 'ts', 'pad', 'type', 'action', 'data'])
  assert.deepEqual(events[3].data, { agent: 'a', pad: 'plan' })
  assert.equal(gone.events[0].pad, 'gone')
  assert.equal(events[0].data.chat, 'pad')
  assert.equal(events[1].data.chat, 'other')
  // the reader's seen flag follows the chat it was for
  const now = versionsOf(pad).find(v => v?.startsWith('chat:pad@'))
  assert.deepEqual(events[2].data.ids, [now, 'e1'])
  // and the chat at the bottom of every pad keeps its flag
  assert.deepEqual(events[4].data.ids, versionsOf('::chat[Questions or remarks about this pad]{name=pad}'))
  assert.deepEqual(readRecord(p.wp), { workpad: 2, chat: 1, task: 1 })

  // again: nothing due
  const again = await plan(p.project, { owners: renameOwners(), machine: null })
  assert.equal(again.ran.length, 0)
  assert.equal(describe(again), 'Nothing to migrate: this project is at workpad 2, chat 1, task 1.')
  // and the steps, run on data already new, change nothing
  writeRecord(p.wp, {})
  const rerun = await plan(p.project, { owners: renameOwners(), machine: null })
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
            tree.events({
              '*': ({ page, ...e }: any) => ({ ...e, pad: page, data: { ...e.data, touched: true } }),
              'workpad:unsubscribe': () => null,
            })
            tree.carryFlags('plan', p.chatVersion, 'chat:pad@000000')
            tree.note('wrote', 'a pad of its own')
          },
        }),
      ],
    },
  ]
  const planned = await plan(p.project, { owners, machine: null })
  assert.deepEqual(seen, ['pads/notes/a.md', 'pads/plan.md'])
  assert.match(
    describe(planned),
    /workpad 2 +by hand\n  events +5 in the log, 1 in 1 gone record: every event\n  events +1 in the log: workpad:unsubscribe\n  wrote +a pad of its own/,
  )
  write(planned)
  assert.equal(fs.readFileSync(path.join(p.wp, 'pads', 'new.md'), 'utf8'), '# New\n')
  const events = fs.readFileSync(path.join(p.wp, 'events.ndjson'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
  assert.deepEqual(events.map(e => e.id), ['e1', 'e2', 'e3', 'e5'], 'the one dropped gone, the rest in order')
  const flag = events.find(e => e.id === 'e3')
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

/** A step of the tests' own, after workpad's: it edits a pad. */
const testStep = (): Step =>
  step(newest(migrations) + 1, 'a step for the tests', { files: { 'pads/hello.md': (t: string) => t.replace('old', 'new') } })

test('the command line: a project with steps left is refused but by migrate, where and help; migrate runs them', async () => {
  // a project as workpad 0.30 left it: its pads in pages/, no record
  const dir = temp('cli')
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages', 'notes'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'pages', 'hello.md'), '# old\n')
  fs.writeFileSync(path.join(wp, 'pages', 'notes', 'a.md'), '# A\n')
  fs.writeFileSync(path.join(wp, '.gitignore'), 'pages/\narchive/\nevents.ndjson\n')

  const status = await cli(dir, ['status'])
  assert.equal(status.code, 1)
  assert.match(status.stderr, /^workpad: This project's data is older than this workpad: workpad 2 is due\.\nSee what changes with `workpad migrate`, then run `workpad migrate --write`\.\n$/)
  assert.equal((await cli(dir, ['where'])).code, 0)
  assert.equal((await cli(dir, ['help'])).code, 0)
  assert.match((await cli(dir, ['migrate', '--help'])).stdout, /--write +copy \.workpad/)

  const dry = await cli(dir, ['migrate'])
  assert.equal(dry.code, 0, dry.stderr)
  assert.match(
    dry.stdout,
    /workpad 1 +pages → pads\n  move +\.workpad\/pages\/ → \.workpad\/pads\/ \(2 files\)\n  write +\.workpad\/pages\n  edit +\.workpad\/\.gitignore\nworkpad 2 +the log says pad\n  nothing to change here\nchat 1 +the pad's own chat is pad \(after workpad 2\)\n  nothing to change here\ntask 1 +::task\{page=\} is pad= \(after workpad 1\)\n  nothing to change here\n\nNothing written\./,
  )
  const diff = await cli(dir, ['migrate', '--diff'])
  // the move in one line, not each pad's lines
  assert.match(diff.stdout, /^moved \.workpad\/pages\/ → \.workpad\/pads\/ \(2 files\)$/m)
  assert.doesNotMatch(diff.stdout, /^[-+]# (old|A)$/m)
  assert.match(diff.stdout, /^\+This project moved to \.workpad\/pads\/\. Update workpad: npm i -g @bigmistqke\/workpad$/m)
  assert.match(diff.stdout, /^-pages\/\n\+pads\/$/m)
  assert.equal(fs.readFileSync(path.join(wp, 'pages', 'hello.md'), 'utf8'), '# old\n')

  const wrote = await cli(dir, ['migrate', '--write'])
  assert.equal(wrote.code, 0, wrote.stderr)
  assert.match(wrote.stdout, /^Copied \.workpad to \.workpad\/backup\/[\dT-]+\/\.\nworkpad 1 +pages → pads +done\nworkpad 2 +the log says pad +done\nchat 1 +the pad's own chat is pad +done\ntask 1 +::task\{page=\} is pad= +done\n\.workpad\/versions\.json: workpad 2, chat 1, task 1\.\n$/)
  // the pads in pads/, a file where their folder was, git told
  assert.equal(fs.readFileSync(path.join(wp, 'pads', 'hello.md'), 'utf8'), '# old\n')
  assert.equal(fs.readFileSync(path.join(wp, 'pads', 'notes', 'a.md'), 'utf8'), '# A\n')
  assert.equal(fs.readFileSync(path.join(wp, 'pages'), 'utf8'), PAGES_TOMBSTONE)
  assert.equal(fs.readFileSync(path.join(wp, '.gitignore'), 'utf8'), 'pads/\narchive/\nevents.ndjson\n')
  // and every command finds them there
  assert.equal((await cli(dir, ['status'])).code, 0)
  assert.equal((await cli(dir, ['where'])).stdout, `${path.join(wp, 'pads')}\n`)
  const shown = await cli(dir, ['get', 'notes/a'])
  assert.equal(shown.stdout, '# A\n', shown.stderr)
  const again = await cli(dir, ['migrate', '--write'])
  assert.equal(again.stdout, 'Nothing to migrate: this project is at workpad 2, chat 1, task 1.\n')

  // --undo puts the copy back, the record with it
  const undo = await cli(dir, ['migrate', '--undo'])
  assert.equal(undo.code, 0, undo.stderr)
  assert.equal(fs.readFileSync(path.join(wp, 'pages', 'hello.md'), 'utf8'), '# old\n')
  // (pads/ itself may stay: `where` above made it, empty, before the copy was taken)
  assert.ok(!fs.existsSync(path.join(wp, 'pads', 'hello.md')))
  assert.deepEqual(readRecord(wp), {})

  // a record newer than this workpad's steps
  writeRecord(wp, { workpad: newest(migrations) + 1 })
  const newer = await cli(dir, ['status'])
  assert.equal(newer.code, 1)
  assert.match(newer.stderr, new RegExp(`migrated by a newer workpad: it is at workpad ${newest(migrations) + 1}`))
})

test('step 1 on a project without pads but a log: its empty pages/ folder (empty folders in it too) becomes the file', async () => {
  const dir = temp('empty')
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages', 'drafts'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'events.ndjson'), JSON.stringify(ev('e1', '', 'workpad:name', { name: 'x' })) + '\n')
  assert.equal((await cli(dir, ['status'])).code, 1, 'a log: old data')
  const wrote = await cli(dir, ['migrate', '--write'])
  assert.equal(wrote.code, 0, wrote.stderr)
  assert.match(wrote.stdout, /workpad 1 +pages → pads +done/)
  assert.equal(fs.readFileSync(path.join(wp, 'pages'), 'utf8'), PAGES_TOMBSTONE)
  assert.deepEqual(readRecord(wp), newestVersions())
  assert.equal((await cli(dir, ['status'])).code, 0)
})

test('a new project with no record (a fresh clone) is not refused: recorded on first use; one with old data is', async () => {
  // as a clone has it: the config, the pads, the .gitignore; no log, no archive, no record
  const dir = temp('clone')
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pads'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'pads', 'hello.md'), '# Hello\n')
  fs.writeFileSync(path.join(wp, '.gitignore'), 'archive/\nevents.ndjson\nversions.json\n')
  const got = await cli(dir, ['get', 'hello'])
  assert.equal(got.stdout, '# Hello\n', got.stderr)
  assert.deepEqual(readRecord(wp), newestVersions(), 'every owner at its newest')
  assert.equal((await cli(dir, ['migrate'])).stdout, `Nothing to migrate: this project is at ${Object.entries(newestVersions()).map(([o, v]) => `${o} ${v}`).join(', ')}.\n`)

  // a server is the first to use it: recorded as it starts
  const served = temp('clone-served')
  fs.mkdirSync(path.join(served, '.workpad', 'pads'), { recursive: true })
  const serving = await serveProject(projectAt(served)!, [await freePort()])
  await serving!.close()
  assert.deepEqual(readRecord(path.join(served, '.workpad')), newestVersions())

  // no record, and a log, an archive, or pads in pages/: old data, refused
  for (const [what, make] of [
    ['a log', (wp: string) => fs.writeFileSync(path.join(wp, 'events.ndjson'), '')],
    ['an archive', (wp: string) => fs.mkdirSync(path.join(wp, 'archive'))],
    ['pads in pages/', (wp: string) => (fs.mkdirSync(path.join(wp, 'pages')), fs.writeFileSync(path.join(wp, 'pages', 'a.md'), '# A\n'))],
  ] as const) {
    const old = temp('old')
    fs.mkdirSync(path.join(old, '.workpad', 'pads'), { recursive: true })
    make(path.join(old, '.workpad'))
    const out = await cli(old, ['status'])
    assert.equal(out.code, 1, what)
    assert.match(out.stderr, /older than this workpad/, what)
    assert.ok(!fs.existsSync(path.join(old, '.workpad', 'versions.json')), what)
  }
})

test('workpad init writes each owner\'s newest number: nothing is due on a new project', async () => {
  migrations.push(testStep())
  const dir = temp('init')
  const out = await cli(dir, ['init'])
  assert.equal(out.code, 0, out.stderr)
  assert.ok(fs.statSync(path.join(dir, '.workpad', 'pads')).isDirectory())
  assert.deepEqual(readRecord(path.join(dir, '.workpad')), newestVersions())
  assert.match(fs.readFileSync(path.join(dir, '.workpad', '.gitignore'), 'utf8'), /^pads\/$/m)
  assert.match(fs.readFileSync(path.join(dir, '.workpad', '.gitignore'), 'utf8'), /^versions\.json$/m)
  assert.match(fs.readFileSync(path.join(dir, '.workpad', '.gitignore'), 'utf8'), /^token$/m)
  assert.equal((await cli(dir, ['status'])).code, 0)
})

test("a project's server doesn't start with a plugin's steps left; migrate --write refuses while a server serves it", async () => {
  const dir = temp('server')
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pads'), { recursive: true })
  writeRecord(wp, newestVersions())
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

  writeRecord(wp, { ...newestVersions(), demo: 1 })
  const serving = await serveProject(projectAt(dir)!, [port])
  assert.ok(serving)
  try {
    migrations.push(testStep())
    fs.writeFileSync(path.join(wp, 'pads', 'hello.md'), '# old\n')
    const out = await cli(dir, ['migrate', '--write'])
    assert.equal(out.code, 1)
    assert.match(out.stderr, new RegExp(`^workpad: The server at http://localhost:${serving!.port} \\(pid ${process.pid}\\) serves this project; stop it first\\.`))
    assert.equal(fs.readFileSync(path.join(wp, 'pads', 'hello.md'), 'utf8'), '# old\n')
  } finally {
    await serving!.close()
  }
})

test('migrate names the listens and channels holding the project, and --write refuses while any run', async () => {
  const dir = temp('held')
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pads'), { recursive: true })
  writeRecord(wp, newestVersions())
  fs.writeFileSync(path.join(wp, 'pads', 'hello.md'), '# old\n')
  const home = temp('held-home')
  const env = { WORKPAD_HOME: home, WORKPAD_STATE: path.join(home, 'state') }

  // a listen held at the project's server
  const serving = await serveProject(projectAt(dir)!, [await freePort()])
  // a step due once it serves
  migrations.push(testStep())
  const base = `http://127.0.0.1:${serving!.port}`
  const held = http.get(`${base}/api/wp/listen?pad=hello&agent=tester`)
  held.on('error', () => {})
  try {
    for (let i = 0; i < 100; i++) {
      const listeners = (await (await fetch(`${base}/api/wp/listeners`)).json()) as unknown[]
      if (listeners.length) break
      await new Promise(r => setTimeout(r, 20))
    }
    const dry = await cli(dir, ['migrate'], env)
    assert.equal(dry.code, 0, dry.stderr)
    assert.match(dry.stdout, /\nThese run this project with the code they started with; stop or restart them on the current workpad before --write:\n  listen   tester, on hello\n/)
    const out = await cli(dir, ['migrate', '--write'], env)
    assert.equal(out.code, 1)
    assert.match(out.stderr, /^workpad: The server at http:\/\/localhost:\d+ \(pid \d+\) serves this project; stop it first\.\nThese run this project .*:\n  listen   tester, on hello\n$/)
  } finally {
    held.destroy()
    await serving!.close()
  }

  // a channel registered as serving it (src/channel-moves.ts), with no server running
  const registry = path.join(channelsDir(env), 's1.json')
  fs.mkdirSync(path.dirname(registry), { recursive: true })
  fs.writeFileSync(registry, JSON.stringify({ pid: process.pid, dir }))
  const dry = await cli(dir, ['migrate'], env)
  assert.match(dry.stdout, new RegExp(`\n  channel  s1, pid ${process.pid}\n`))
  const refused = await cli(dir, ['migrate', '--write'], env)
  assert.equal(refused.code, 1)
  assert.match(refused.stderr, new RegExp(`^workpad: These run this project .*:\n  channel  s1, pid ${process.pid}\n$`))
  assert.equal(fs.readFileSync(path.join(wp, 'pads', 'hello.md'), 'utf8'), '# old\n')

  // gone: it migrates
  fs.rmSync(registry)
  const wrote = await cli(dir, ['migrate', '--write'], env)
  assert.equal(wrote.code, 0, wrote.stderr)
  assert.equal(fs.readFileSync(path.join(wp, 'pads', 'hello.md'), 'utf8'), '# new\n')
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
