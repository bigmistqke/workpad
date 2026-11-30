// Finding the entries' projects from include and exclude globs.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  discover,
  entryFolders,
  followEntries,
  listenHost,
  matchesEntries,
  readMachineConfig,
  serverUrl,
  type MachineConfig,
} from './entries.ts'

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-entries-')))
after(() => fs.rmSync(home, { recursive: true, force: true }))

/** A folder under the fake home, with a `.whiteboard/` when it is a project. */
function folder(rel: string, project = true) {
  const dir = path.join(home, rel)
  fs.mkdirSync(project ? path.join(dir, '.whiteboard') : dir, { recursive: true })
  return dir
}

const config: MachineConfig = {
  entries: {
    rg: {
      include: ['~/rg/develop', '~/rg/develop/.claude/worktrees/*', '~/rg/worksite/jobs/*', '~/rg/worksite/archive/*'],
      exclude: ['~/rg/worksite/archive/**'],
    },
  },
}

folder('rg/develop')
folder('rg/develop/.claude/worktrees/cmux')
folder('rg/develop/.claude/worktrees/plain', false)
folder('rg/worksite/jobs/2026-11-19-solid-port')
folder('rg/worksite/archive/old')
folder('elsewhere/project')

test('includes find the folders with a .whiteboard/, excludes leave some out, each at its path', () => {
  assert.deepEqual(discover(config, { home }), [
    { entry: 'rg', group: 'develop', name: '', dir: path.join(home, 'rg/develop'), base: '/rg/develop' },
    {
      entry: 'rg',
      group: 'worktrees',
      name: 'cmux',
      dir: path.join(home, 'rg/develop/.claude/worktrees/cmux'),
      base: '/rg/worktrees/cmux',
    },
    {
      entry: 'rg',
      group: 'jobs',
      name: '2026-11-19-solid-port',
      dir: path.join(home, 'rg/worksite/jobs/2026-11-19-solid-port'),
      base: '/rg/jobs/2026-11-19-solid-port',
    },
  ])
})

test('a folder outside every include is no entry, and is told apart without globbing', () => {
  assert.equal(matchesEntries(config, path.join(home, 'elsewhere/project'), { home }), null)
  assert.equal(matchesEntries(config, path.join(home, 'rg/worksite/archive/old'), { home }), null)
  assert.equal(matchesEntries(config, path.join(home, 'rg/develop/.claude/worktrees/cmux'), { home }), 'rg')
  assert.ok(!discover(config, { home }).some(p => p.dir.includes('elsewhere')))
})

test('two folders wanting one path get -2', () => {
  folder('a/x/one')
  folder('b/x/one')
  const found = discover({ entries: { e: { include: ['~/a/x/*', '~/b/x/*'] } } }, { home })
  assert.deepEqual(
    found.map(p => [p.base, p.group, p.name]),
    [
      ['/e/x/one', 'x', 'one'],
      ['/e/x/one-2', 'x', 'one-2'],
    ],
  )
})

test('a folder appearing, or going, is seen on the next look', async () => {
  const seen: string[][] = []
  const f = followEntries(
    () => config,
    projects => seen.push(projects.map(p => p.base)),
    { home, interval: 60_000 },
  )
  assert.equal(seen.length, 1)
  const fresh = folder('rg/worksite/jobs/new-job')
  f.rescan()
  assert.ok(seen.at(-1)!.includes('/rg/jobs/new-job'))
  // a folder that loses its .whiteboard/ is no project any more, nor one removed
  fs.rmSync(fresh, { recursive: true })
  f.rescan()
  assert.ok(!seen.at(-1)!.includes('/rg/jobs/new-job'))
  // nothing changed: no call
  const n = seen.length
  f.rescan()
  assert.equal(seen.length, n)
  f.stop()
})

test('the machine config is checked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  assert.equal(readMachineConfig(dir), null)
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({ port: 4800, entries: { rg: { include: ['~/rg/*'] } } }),
  )
  assert.deepEqual(readMachineConfig(dir), { port: 4800, entries: { rg: { include: ['~/rg/*'], exclude: [] } } })
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ entries: { api: { include: [] } } }))
  assert.throws(() => readMachineConfig(dir), /entry name "api"/)
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ entries: { rg: { include: 'x' } } }))
  assert.throws(() => readMachineConfig(dir), /list of globs/)
})

test("an entry's files: checked, and carried to each of its projects; left out, it isn't there", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (files: unknown) =>
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ entries: { rg: { include: ['~/rg/*'], files } } }))
  write(false)
  assert.deepEqual(readMachineConfig(dir), { entries: { rg: { include: ['~/rg/*'], exclude: [], files: false } } })
  write('no')
  assert.throws(() => readMachineConfig(dir), /entries\.rg\.files must be true or false/)
  const off = discover({ entries: { rg: { include: ['~/rg/develop'], files: false } } }, { home })
  assert.deepEqual(
    off.map(p => [p.base, p.files]),
    [['/rg/develop', false]],
  )
  const plain = discover({ entries: { rg: { include: ['~/rg/develop'] } } }, { home })
  assert.ok(!('files' in plain[0]!))
})

test("the entries' folders: each include up to its wildcard, none inside another", () => {
  assert.deepEqual(entryFolders(config, { home }), [
    path.join(home, 'rg/develop'),
    path.join(home, 'rg/worksite/archive'),
    path.join(home, 'rg/worksite/jobs'),
  ])
  assert.deepEqual(
    entryFolders({ entries: { a: { include: ['~/x/*/y', '~/x/z'] }, b: { include: ['~/w'] } } }, { home }),
    [path.join(home, 'w'), path.join(home, 'x')],
  )
})

test('a machine config that is there but cannot be read is an error, not no config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-machine-'))
  after(() => {
    fs.chmodSync(path.join(dir, 'config.json'), 0o644)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ entries: {} }))
  fs.chmodSync(path.join(dir, 'config.json'), 0)
  // as root everything is readable: nothing to check then
  if (process.getuid?.() === 0) return
  assert.throws(() => readMachineConfig(dir), /cannot read .*config\.json \(EACCES\): .*read grant for/)
})

test('host: where the servers listen, from $WHITEBOARD_HOST, else the config, else this machine alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ host: '0.0.0.0', entries: {} }))
  const config = readMachineConfig(dir)
  assert.deepEqual(config, { host: '0.0.0.0', entries: {} })
  assert.equal(listenHost(null, {}), '127.0.0.1')
  assert.equal(listenHost({ entries: {} }, {}), '127.0.0.1')
  assert.equal(listenHost(config, {}), '0.0.0.0')
  assert.equal(listenHost(config, { WHITEBOARD_HOST: '::' }), '::')
  assert.equal(listenHost(null, { WHITEBOARD_HOST: '0.0.0.0' }), '0.0.0.0')
  for (const host of ['', 4777]) {
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ host, entries: {} }))
    assert.throws(() => readMachineConfig(dir), /host must be an address/)
  }
})

test('origins: a list of origins, kept as a browser sends them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (origins: unknown) =>
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ origins, entries: {} }))
  write(['https://whiteboard.local/', 'http://box.local:8080'])
  assert.deepEqual(readMachineConfig(dir), {
    origins: ['https://whiteboard.local', 'http://box.local:8080'],
    entries: {},
  })
  for (const bad of ['https://whiteboard.local', ['https://whiteboard.local/path'], ['whiteboard.local'], [7]]) {
    write(bad)
    assert.throws(() => readMachineConfig(dir), /origins must be a list of origins/, JSON.stringify(bad))
  }
})

test("url: where the shared server is reached, from $WHITEBOARD_URL, else the config's url, else at localhost", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (url: unknown) => fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ url, entries: {} }))
  write('https://whiteboard.local/')
  const config = readMachineConfig(dir)
  assert.deepEqual(config, { url: 'https://whiteboard.local', entries: {} })
  assert.equal(serverUrl(null, {}), null)
  assert.equal(serverUrl({ entries: {} }, {}), null)
  assert.equal(serverUrl(config, {}), 'https://whiteboard.local')
  assert.equal(serverUrl(config, { WHITEBOARD_URL: 'http://box.local:8080' }), 'http://box.local:8080')
  assert.throws(() => serverUrl(null, { WHITEBOARD_URL: 'https://whiteboard.local/rg' }), /WHITEBOARD_URL must be/)
  for (const bad of ['https://whiteboard.local/rg', 'whiteboard.local', 'ftp://whiteboard.local', 7]) {
    write(bad)
    assert.throws(() => readMachineConfig(dir), /url must be an http or https address/, JSON.stringify(bad))
  }
})
