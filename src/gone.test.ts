// A page whose file went some other way than workpad's: its events archived once it has been gone a
// while, and back in the log when its file comes back (gone.ts).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { project as projectAt } from './config.ts'
import { archiveGone, goneRecords, gonePages, migrateGone, restoreGone } from './gone.ts'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createServer } from './server.ts'
import { readEvents } from './events.ts'
import { archiveFile } from './archive.ts'
import type { WpEvent } from './define.ts'

const ev = (id: string, ts: string, page: string, type = 'pick', data: Record<string, unknown> = { x: 'A' }) =>
  ({ id, ts, page, type, action: 'Send', data }) as WpEvent

/** A throwaway project with `pages` (id → text) and the log `events`. */
function board(pages: Record<string, string>, events: WpEvent[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-gone-'))
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
  for (const [id, text] of Object.entries(pages)) {
    const file = path.join(wp, 'pages', `${id}.md`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  fs.writeFileSync(path.join(wp, 'events.ndjson'), events.map(e => JSON.stringify(e) + '\n').join(''))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return { dir, wp, pagesDir: path.join(wp, 'pages'), eventsFile: path.join(wp, 'events.ndjson') }
}

const archives = (wp: string) =>
  (fs.readdirSync(path.join(wp, 'archive'), { recursive: true }) as string[]).filter(f => f.endsWith('.md'))

test('gonePages: pages with events and no file; not the overview, repository files, folders or the server’s own', () => {
  const b = board({ kept: '# Kept\n', 'notes/a': '# A\n' }, [
    ev('a1', '2026-01-01T00:00:00.000Z', 'kept'),
    ev('a2', '2026-01-01T00:00:01.000Z', 'gone'),
    ev('a3', '2026-01-01T00:00:02.000Z', ''),
    ev('a4', '2026-01-01T00:00:03.000Z', '-/README.md'),
    ev('a5', '2026-01-01T00:00:04.000Z', 'notes'),
    ev('a6', '2026-01-01T00:00:05.000Z', '_/docs'),
    ev('a7', '2026-01-01T00:00:06.000Z', 'archive/old-2026-01-01', 'workpad:flag', { ids: ['x'], flag: 'seen' }),
  ])
  assert.deepEqual(gonePages(b), ['gone', 'archive/old-2026-01-01'])
})

test('archiveGone: archived as workpad archive does, without its text when none is known, and marked as gone', async () => {
  const b = board({}, [
    ev('a1', '2026-01-01T00:00:00.000Z', 'design/plan'),
    ev('b1', '2026-01-01T00:00:01.000Z', 'other'),
  ])
  const done = await archiveGone(b, 'design/plan', { plugins: [] })
  assert.ok(done)
  assert.equal(done.events, 1)
  assert.deepEqual(archives(b.wp), [path.join('design', `plan-${new Date().toISOString().slice(0, 10)}.md`)])
  const text = fs.readFileSync(done.file, 'utf8')
  assert.match(text, /^# design\/plan\n\nIts file was gone/)
  assert.match(text, /### pick\n\n- .*: x: A/)
  assert.deepEqual(
    readEvents(b.eventsFile).map(e => e.id),
    ['b1'],
    'its events left the log, the others stay',
  )
  assert.deepEqual(goneRecords(b.wp), ['design/plan'])
  assert.equal(await archiveGone(b, 'design/plan', { plugins: [] }), null, 'nothing left to archive')
})

test('archiveGone: with its last known text', async () => {
  const b = board({}, [ev('a1', '2026-01-01T00:00:00.000Z', 'p')])
  const done = await archiveGone(b, 'p', { source: '# Plan\n\nThe text.\n', plugins: [] })
  assert.match(fs.readFileSync(done!.file, 'utf8'), /^# Plan\n\nThe text\.\n\n---\n\n# Archived/)
})

test('restoreGone: its events back in their place by time, its archive and record gone; twice is once', async () => {
  const b = board({}, [
    ev('a1', '2026-01-01T00:00:00.000Z', 'p'),
    ev('b1', '2026-01-01T00:00:01.000Z', 'other'),
    ev('a2', '2026-01-01T00:00:02.000Z', 'p', 'chat:message', { chat: 'c', text: 'hi' }),
    ev('b2', '2026-01-01T00:00:03.000Z', 'other'),
    ev('a3', '2026-01-01T00:00:04.000Z', 'p'),
  ])
  const before = fs.readFileSync(b.eventsFile, 'utf8')
  await archiveGone(b, 'p', { plugins: [] })
  // something said elsewhere meanwhile
  fs.appendFileSync(b.eventsFile, JSON.stringify(ev('b3', '2026-01-01T00:00:05.000Z', 'other')) + '\n')
  fs.writeFileSync(path.join(b.pagesDir, 'p.md'), '# P\n')
  assert.equal(restoreGone(b, 'p'), 3)
  assert.deepEqual(
    readEvents(b.eventsFile).map(e => e.id),
    ['a1', 'b1', 'a2', 'b2', 'a3', 'b3'],
  )
  assert.equal(
    fs.readFileSync(b.eventsFile, 'utf8'),
    before + JSON.stringify(ev('b3', '2026-01-01T00:00:05.000Z', 'other')) + '\n',
    'as they were written',
  )
  assert.deepEqual(archives(b.wp), [], 'its archive went')
  assert.deepEqual(goneRecords(b.wp), [])
  assert.equal(restoreGone(b, 'p'), null, 'nothing to bring back again')
})

test('restoreGone: into an empty log; a page gone twice keeps both times', async () => {
  const b = board({}, [ev('a1', '2026-01-01T00:00:00.000Z', 'p')])
  await archiveGone(b, 'p', { plugins: [] })
  fs.appendFileSync(b.eventsFile, JSON.stringify(ev('a2', '2026-01-02T00:00:00.000Z', 'p')) + '\n')
  await archiveGone(b, 'p', { plugins: [] })
  assert.equal(archives(b.wp).length, 2)
  assert.equal(fs.readFileSync(b.eventsFile, 'utf8'), '')
  assert.equal(restoreGone(b, 'p'), 2)
  assert.deepEqual(
    readEvents(b.eventsFile).map(e => e.id),
    ['a1', 'a2'],
  )
  assert.deepEqual(archives(b.wp), [])
})

test('migrateGone: lists the pages gone, and with write archives them, marked as gone', async () => {
  const b = board({ kept: '# K\n' }, [
    ev('a1', '2026-01-01T00:00:00.000Z', 'gone'),
    ev('a2', '2026-01-01T00:00:01.000Z', 'gone'),
    ev('k1', '2026-01-01T00:00:02.000Z', 'kept'),
  ])
  let asked = 0
  const plugins = async () => (asked++, [])
  assert.deepEqual(await migrateGone(b, false, plugins), [{ page: 'gone', events: 2, file: null }])
  assert.equal(asked, 0, 'a dry run loads no config')
  assert.equal(readEvents(b.eventsFile).length, 3, 'and changes nothing')
  const done = await migrateGone(b, true, plugins)
  assert.equal(done.length, 1)
  assert.equal(done[0]!.events, 2)
  assert.deepEqual(
    readEvents(b.eventsFile).map(e => e.id),
    ['k1'],
  )
  assert.deepEqual(goneRecords(b.wp), ['gone'])
  assert.deepEqual(await migrateGone(b, true, plugins), [], 'run again: nothing to do')
})

const until = async <T>(what: string, check: () => T, timeout = 5000): Promise<NonNullable<T>> => {
  const end = Date.now() + timeout
  for (;;) {
    const v = check()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 25))
  }
}

test('the server: a page whose file is gone a while is archived with its last text, back with its events when the file returns', async () => {
  const b = board({ plan: '# Plan\n\nThe plan.\n', left: '# Left\n' }, [
    ev('a1', '2026-01-01T00:00:00.000Z', 'plan'),
    ev('l1', '2026-01-01T00:00:01.000Z', 'left'),
    // gone before the server started: taken up too, after the grace
    ev('o1', '2026-01-01T00:00:02.000Z', 'old'),
  ])
  const server = createServer(projectAt(b.dir)!, { goneGrace: 400 })
  after(() => server.close())
  // its watch starts with its config, as a server started by `workpad serve` loads it at once
  await server.config()
  // away for a moment (a branch switch): nothing happens
  fs.rmSync(path.join(b.pagesDir, 'plan.md'))
  await new Promise(r => setTimeout(r, 150))
  fs.writeFileSync(path.join(b.pagesDir, 'plan.md'), '# Plan\n\nThe plan, edited.\n')
  await until('the old page archived', () => !readEvents(b.eventsFile).some(e => e.page === 'old'))
  await new Promise(r => setTimeout(r, 500))
  assert.deepEqual(
    readEvents(b.eventsFile).map(e => e.id),
    ['a1', 'l1'],
    'the page back in time keeps its events',
  )
  // gone for good
  fs.rmSync(path.join(b.pagesDir, 'plan.md'))
  await until('plan archived', () => !readEvents(b.eventsFile).some(e => e.page === 'plan'))
  const file = archives(b.wp).find(f => f.startsWith('plan-'))
  assert.ok(file)
  assert.match(fs.readFileSync(path.join(b.wp, 'archive', file), 'utf8'), /^# Plan\n\nThe plan, edited\.\n/)
  // and back again
  fs.writeFileSync(path.join(b.pagesDir, 'plan.md'), '# Plan\n')
  await until('plan back', () => readEvents(b.eventsFile).some(e => e.id === 'a1'))
  assert.deepEqual(
    readEvents(b.eventsFile).map(e => e.id),
    ['a1', 'l1'],
  )
  assert.ok(!archives(b.wp).some(f => f.startsWith('plan-')), 'its archive went')
  assert.ok(archives(b.wp).some(f => f.startsWith('old-')), 'the other page stays archived')
})

test('the server: a page archived with workpad archive is not brought back by a file there again', async () => {
  const b = board({ plan: '# Plan\n' }, [ev('a1', '2026-01-01T00:00:00.000Z', 'plan')])
  const { archivePage } = await import('./archive.ts')
  await archivePage({ wp: b.wp, eventsFile: b.eventsFile, page: 'plan', source: '# Plan\n', plugins: [] })
  fs.rmSync(path.join(b.pagesDir, 'plan.md'))
  const server = createServer(projectAt(b.dir)!, { goneGrace: 100 })
  after(() => server.close())
  await server.config()
  fs.writeFileSync(path.join(b.pagesDir, 'plan.md'), '# Plan again\n')
  await new Promise(r => setTimeout(r, 500))
  assert.deepEqual(readEvents(b.eventsFile), [])
  assert.equal(archives(b.wp).length, 1)
})

test('the server: a page in a folder, and the whole folder removed, then the pages folder itself, each back with its events', async () => {
  const b = board({ 'design/plan': '# Plan\n', 'design/other': '# Other\n', top: '# Top\n' }, [
    ev('a1', '2026-01-01T00:00:00.000Z', 'design/plan'),
    ev('a2', '2026-01-01T00:00:01.000Z', 'design/other'),
    ev('t1', '2026-01-01T00:00:02.000Z', 'top'),
  ])
  const server = createServer(projectAt(b.dir)!, { goneGrace: 300 })
  after(() => server.close())
  await server.config()
  const ids = () => readEvents(b.eventsFile).map(e => e.id)
  // one page in a folder
  fs.rmSync(path.join(b.pagesDir, 'design', 'plan.md'))
  await until('design/plan archived', () => !ids().includes('a1'))
  assert.deepEqual(ids(), ['a2', 't1'])
  fs.writeFileSync(path.join(b.pagesDir, 'design', 'plan.md'), '# Plan\n')
  await until('design/plan back', () => ids().includes('a1'))
  // the whole folder
  fs.rmSync(path.join(b.pagesDir, 'design'), { recursive: true })
  await until('the folder archived', () => ids().join() === 't1')
  assert.match(
    fs.readFileSync(path.join(b.wp, 'archive', 'design', archives(path.join(b.wp)).find(f => f.includes('other-'))!.split(path.sep).pop()!), 'utf8'),
    /^# Other\n/,
  )
  fs.mkdirSync(path.join(b.pagesDir, 'design'))
  fs.writeFileSync(path.join(b.pagesDir, 'design', 'plan.md'), '# Plan\n')
  fs.writeFileSync(path.join(b.pagesDir, 'design', 'other.md'), '# Other\n')
  await until('the folder back', () => ids().length === 3)
  assert.deepEqual(ids(), ['a1', 'a2', 't1'])
  // the pages folder itself, as a checkout may take it away and bring it back
  const keep = path.join(b.dir, 'pages-aside')
  fs.renameSync(b.pagesDir, keep)
  await until('every page archived', () => ids().length === 0)
  fs.renameSync(keep, b.pagesDir)
  await until('every page back', () => ids().length === 3)
  assert.deepEqual(ids(), ['a1', 'a2', 't1'])
  assert.deepEqual(archives(b.wp), [])
})

test('workpad new under the name of a page archived because it went: the new page starts empty, the archive stays', async () => {
  const b = board({}, [ev('a1', '2026-01-01T00:00:00.000Z', 'plan'), ev('a2', '2026-01-01T00:00:01.000Z', 'plan')])
  await archiveGone(b, 'plan', { source: '# Plan\n', plugins: [] })
  assert.deepEqual(goneRecords(b.wp), ['plan'])
  const cli = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))
  const run = spawnSync(process.execPath, [cli, 'new', 'plan'], { cwd: b.dir, encoding: 'utf8', env: { ...process.env } })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(fs.realpathSync(path.resolve(b.dir, run.stdout.trim())), fs.realpathSync(path.join(b.pagesDir, 'plan.md')), 'under its own name')
  assert.deepEqual(goneRecords(b.wp), [], 'its record went: a deliberate archive now')
  assert.equal(archives(b.wp).length, 1, 'its archive stays')
  assert.ok(!readEvents(b.eventsFile).some(e => e.page === 'plan' && e.type === 'pick'), 'none of its answers')
  // and a server seeing the file brings nothing back
  const server = createServer(projectAt(b.dir)!, { goneGrace: 100 })
  after(() => server.close())
  await server.config()
  fs.appendFileSync(path.join(b.pagesDir, 'plan.md'), '# New plan\n')
  await new Promise(r => setTimeout(r, 400))
  assert.ok(!readEvents(b.eventsFile).some(e => e.type === 'pick'))
})

test('a page id with `..` in the log is not archived: nothing is written outside .workpad/archive/', async () => {
  // a log written before ids were checked (or by hand) can hold one; archiving it would place its
  // file wherever the `..` lead
  const b = board({}, [
    ev('a1', '2026-01-01T00:00:00.000Z', '../../escaped'),
    ev('a2', '2026-01-01T00:00:01.000Z', 'x/../../../escaped'),
  ])
  assert.deepEqual(gonePages(b), [])
  assert.equal(await archiveGone(b, '../../escaped', { plugins: [] }), null)
  // and the archive's file itself is never placed outside, whoever asks
  assert.throws(() => archiveFile(b.wp, '../../escaped'), /no page id/)
  assert.ok(!fs.readdirSync(b.dir).some(f => f.startsWith('escaped')))
  assert.ok(!fs.readdirSync(path.dirname(b.dir)).some(f => f.startsWith('escaped')))
})
