// Finding the entries' projects from include and exclude globs.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  discover,
  entryFolders,
  entryWatches,
  followEntries,
  listenHost,
  matchesEntries,
  readMachineConfig,
  serverPaths,
  serverUrl,
  sshRemote,
  type IncludeEntry,
  type MachineConfig,
  type SshRemote,
} from './entries.ts'

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-entries-')))
after(() => fs.rmSync(home, { recursive: true, force: true }))

/** A folder under the fake home, with a `.workpad/` when it is a project. */
function folder(rel: string, project = true) {
  const dir = path.join(home, rel)
  fs.mkdirSync(project ? path.join(dir, '.workpad') : dir, { recursive: true })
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

test('includes find the folders with a .workpad/, excludes leave some out, each at its path', () => {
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
  // a folder that loses its .workpad/ is no project any more, nor one removed
  fs.rmSync(fresh, { recursive: true })
  f.rescan()
  assert.ok(!seen.at(-1)!.includes('/rg/jobs/new-job'))
  // nothing changed: no call
  const n = seen.length
  f.rescan()
  assert.equal(seen.length, n)
  f.stop()
})

test('the folders watched for projects: those the wildcards walk through, and those they match', () => {
  folder('repos/a/worktrees/one')
  folder('repos/a/worktrees/two', false)
  folder('repos/b')
  const watched = entryWatches(
    { entries: { r: { include: ['~/repos/*/worktrees/*', '~/missing/jobs/*', '~/deep/**'] } } },
    { home },
  )
  const at = (rel: string) => [...(watched.get(rel ? path.join(home, rel) : home) ?? [])].toSorted()
  // the home folder for the includes' first folders (`missing` through it, as it is not there)
  assert.deepEqual(at(''), ['deep', 'missing', 'repos'])
  assert.deepEqual(at('repos'), ['*'])
  assert.deepEqual(at('repos/a'), ['worktrees'])
  assert.deepEqual(at('repos/b'), ['worktrees'])
  assert.deepEqual(at('repos/a/worktrees'), ['*'])
  // a matched folder: for its .workpad/ coming or going, a project or not
  assert.deepEqual(at('repos/a/worktrees/one'), ['.workpad'])
  assert.deepEqual(at('repos/a/worktrees/two'), ['.workpad'])
  assert.equal(watched.has(path.join(home, 'repos/b/worktrees')), false)
  // excluded folders are not followed
  const config2 = { entries: { r: { include: ['~/rg/worksite/archive/*'], exclude: ['~/rg/worksite/archive/**'] } } }
  assert.equal(entryWatches(config2, { home }).has(path.join(home, 'rg/worksite/archive/old')), false)
})

test('a folder appearing where an include looks is seen without being told', async () => {
  const seen: string[][] = []
  const f = followEntries(
    () => config,
    projects => seen.push(projects.map(p => p.base)),
    { home, interval: 60_000 },
  )
  const until = async (what: string, check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise(r => setTimeout(r, 25))
    assert.ok(check(), what)
  }
  const has = (base: string) => !!seen.at(-1)?.includes(base)
  try {
    // a new job folder, a project at once
    const job = folder('rg/worksite/jobs/watched-job')
    await until('the new job', () => has('/rg/jobs/watched-job'))
    // a worktree first without .workpad/, then with it
    const wt = folder('rg/develop/.claude/worktrees/later', false)
    await new Promise(r => setTimeout(r, 300))
    assert.ok(!has('/rg/worktrees/later'))
    fs.mkdirSync(path.join(wt, '.workpad'))
    await until('the worktree once it has a .workpad/', () => has('/rg/worktrees/later'))
    fs.rmSync(job, { recursive: true })
    await until('the job gone', () => !has('/rg/jobs/watched-job'))
    fs.rmSync(wt, { recursive: true })
    await until('the worktree gone', () => !has('/rg/worktrees/later'))
  } finally {
    f.stop()
  }
})

test('a change to the machine config is seen without being told', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'config.json')
  fs.writeFileSync(file, JSON.stringify({ entries: { rg: { include: ['~/rg/develop'] } } }))
  const seen: string[][] = []
  const f = followEntries(
    () => readMachineConfig(dir),
    projects => seen.push(projects.map(p => p.base)),
    { home, interval: 60_000, files: [file] },
  )
  try {
    assert.deepEqual(seen.at(-1), ['/rg/develop'])
    fs.writeFileSync(file, JSON.stringify({ entries: { rg: { include: ['~/rg/worksite/jobs/*'] } } }))
    for (let i = 0; i < 200 && seen.at(-1)?.[0] === '/rg/develop'; i++) await new Promise(r => setTimeout(r, 25))
    assert.ok(seen.at(-1)!.includes('/rg/jobs/2026-11-19-solid-port'))
  } finally {
    f.stop()
  }
})

test('the machine config is checked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-machine-'))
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

test('remotes: ssh and local, checked, and left out of discovery', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (config: unknown) => fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config))
  write({
    port: 4777,
    entries: { rg: { include: ['~/rg'] } },
    remotes: {
      mini: { type: 'ssh', host: 'mini', localPort: 4779 },
      proj: { type: 'ssh', host: 'mini', localPort: 4780, path: '~/rg/develop' },
      dev: { type: 'local', path: '~/rg/develop/.claude/worktrees/*' },
    },
  })
  const read = readMachineConfig(dir)!
  assert.deepEqual(read.remotes, {
    mini: { type: 'ssh', host: 'mini', localPort: 4779 },
    proj: { type: 'ssh', host: 'mini', localPort: 4780, path: '~/rg/develop' },
    dev: { type: 'local', path: '~/rg/develop/.claude/worktrees/*' },
  })
  assert.deepEqual(sshRemote(read.remotes!.mini as SshRemote), { host: 'mini', path: null })
  assert.deepEqual(sshRemote(read.remotes!.proj as SshRemote), { host: 'mini', path: '~/rg/develop' })
  // an include entry stays as it was, and no `remotes` is none
  write({ entries: { rg: { include: ['~/rg/*'] } } })
  assert.deepEqual(readMachineConfig(dir), { entries: { rg: { include: ['~/rg/*'], exclude: [] } } })
  write({ remotes: { x: { host: 'mini', localPort: 4779 } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.x\.type must be "ssh" or "local"/)
  write({ remotes: { x: { type: 'url' } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.x\.type must be "ssh" or "local"/)
  write({ remotes: [] })
  assert.throws(() => readMachineConfig(dir), /remotes must be an object/)
  write({ remotes: { mini: { type: 'ssh', host: 'mini' } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.mini\.localPort must be a port number/)
  write({ port: 4800, remotes: { mini: { type: 'ssh', host: 'mini', localPort: 4800 } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.mini\.localPort 4800 is the shared server's own/)
  write({ remotes: { a: { type: 'ssh', host: 'mini', localPort: 4779 }, b: { type: 'ssh', host: 'other', localPort: 4779 } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.b\.localPort 4779 is remotes\.a's too/)
  write({ remotes: { mini: { type: 'ssh', host: '-oProxyCommand=x', localPort: 4779 } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.mini\.host must be a machine/)
  write({ remotes: { mini: { type: 'ssh', host: 'mini:~/rg/develop', localPort: 4779 } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.mini\.host must be a machine.*path/)
  write({ remotes: { mini: { type: 'ssh', host: 'mini', localPort: 4779, path: '' } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.mini\.path must be a folder on mini/)
  write({ remotes: { mini: { type: 'ssh', ssh: 'mini', port: 4779 } } })
  assert.throws(() => readMachineConfig(dir), /an ssh remote has type, host, localPort and path only, not ssh, port/)
  write({ remotes: { dev: { type: 'local' } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.dev\.path must be a glob of folders/)
  write({ remotes: { dev: { type: 'local', path: '~/x/*', localPort: 4779 } } })
  assert.throws(() => readMachineConfig(dir), /a local remote has type and path only, not localPort/)
  write({ remotes: { api: { type: 'local', path: '~/x/*' } } })
  assert.throws(() => readMachineConfig(dir), /remote name "api"/)
  write({ entries: { rg: { include: [] } }, remotes: { rg: { type: 'local', path: '~/x/*' } } })
  assert.throws(() => readMachineConfig(dir), /remotes\.rg is entries\.rg's name too/)

  folder('rg/develop')
  const mixed: MachineConfig = {
    entries: { rg: { include: ['~/rg/develop'] } },
    remotes: { mini: { type: 'ssh', host: 'mini', localPort: 4779 }, dev: { type: 'local', path: '~/rg/develop/.claude/worktrees/*' } },
  }
  assert.deepEqual(
    discover(mixed, { home }).map(p => p.base),
    ['/rg/develop'],
  )
  assert.equal(matchesEntries(mixed, path.join(home, 'rg/develop'), { home }), 'rg')
  assert.deepEqual(entryFolders(mixed, { home }), [path.join(home, 'rg/develop')])
  assert.ok(![...entryWatches(mixed, { home }).values()].some(names => names.has('mini')))
  // a local remote's folders are followed, so a server starting there is looked at: its worktrees' `.workpad`
  assert.ok(entryWatches(mixed, { home }).get(path.join(home, 'rg/develop/.claude/worktrees/cmux'))?.has('.workpad'))
})

test("an entry's files: checked, and carried to each of its projects; left out, it isn't there", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (files: unknown) =>
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ entries: { rg: { include: ['~/rg/*'], files } } }))
  write(false)
  assert.deepEqual(readMachineConfig(dir), { entries: { rg: { include: ['~/rg/*'], exclude: [], files: false } } })
  write('no')
  assert.throws(() => readMachineConfig(dir), /entries\.rg\.files must be true, false or/)
  write({ exclude: ['**/dist'] })
  assert.deepEqual((readMachineConfig(dir)!.entries.rg as IncludeEntry).files, { exclude: ['**/dist'] })
  write({ include: 'docs' })
  assert.throws(() => readMachineConfig(dir), /entries\.rg\.files\.include must be a list of globs/)
  const some = discover({ entries: { rg: { include: ['~/rg/develop'], files: { exclude: ['dist'] } } } }, { home })
  assert.deepEqual(some[0]!.files, { exclude: ['dist'] })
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

test('what the shared server reads: ~/.ssh too once a remote is an ssh one, for the tunnel', () => {
  const env = { WORKPAD_HOME: path.join(home, 'machine'), WORKPAD_STATE: path.join(home, 'state') }
  const local = serverPaths({ entries: { a: { include: ['~/w'] } } }, { home, packageDir: '/pkg', env })
  assert.equal(local.read.includes(path.join(home, '.ssh')), false)
  const remote = serverPaths({ entries: { a: { include: ['~/w'] } }, remotes: { mini: { type: 'ssh', host: 'mini', localPort: 4779 } } }, { home, packageDir: '/pkg', env })
  assert.equal(remote.read.includes(path.join(home, '.ssh')), true)
  // a local remote's folders are read, for their servers' records
  const dev = serverPaths({ entries: {}, remotes: { dev: { type: 'local', path: '~/wt/*' } } }, { home, packageDir: '/pkg', env })
  assert.equal(dev.read.includes(path.join(home, 'wt')), true)
  assert.equal(dev.read.includes(path.join(home, '.ssh')), false)
})

test('a machine config that is there but cannot be read is an error, not no config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-machine-'))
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

test('host: where the servers listen, from $WORKPAD_HOST, else the config, else this machine alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ host: '0.0.0.0', entries: {} }))
  const config = readMachineConfig(dir)
  assert.deepEqual(config, { host: '0.0.0.0', entries: {} })
  assert.equal(listenHost(null, {}), '127.0.0.1')
  assert.equal(listenHost({ entries: {} }, {}), '127.0.0.1')
  assert.equal(listenHost(config, {}), '0.0.0.0')
  assert.equal(listenHost(config, { WORKPAD_HOST: '::' }), '::')
  assert.equal(listenHost(null, { WORKPAD_HOST: '0.0.0.0' }), '0.0.0.0')
  for (const host of ['', 4777]) {
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ host, entries: {} }))
    assert.throws(() => readMachineConfig(dir), /host must be an address/)
  }
})

test('origins: a list of origins, kept as a browser sends them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (origins: unknown) =>
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ origins, entries: {} }))
  write(['https://workpad.local/', 'http://box.local:8080'])
  assert.deepEqual(readMachineConfig(dir), {
    origins: ['https://workpad.local', 'http://box.local:8080'],
    entries: {},
  })
  for (const bad of ['https://workpad.local', ['https://workpad.local/path'], ['workpad.local'], [7]]) {
    write(bad)
    assert.throws(() => readMachineConfig(dir), /origins must be a list of origins/, JSON.stringify(bad))
  }
})

test("url: where the shared server is reached, from $WORKPAD_URL, else the config's url, else at localhost", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-machine-'))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (url: unknown) => fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ url, entries: {} }))
  write('https://workpad.local/')
  const config = readMachineConfig(dir)
  assert.deepEqual(config, { url: 'https://workpad.local', entries: {} })
  assert.equal(serverUrl(null, {}), null)
  assert.equal(serverUrl({ entries: {} }, {}), null)
  assert.equal(serverUrl(config, {}), 'https://workpad.local')
  assert.equal(serverUrl(config, { WORKPAD_URL: 'http://box.local:8080' }), 'http://box.local:8080')
  assert.throws(() => serverUrl(null, { WORKPAD_URL: 'https://workpad.local/rg' }), /WORKPAD_URL must be/)
  for (const bad of ['https://workpad.local/rg', 'workpad.local', 'ftp://workpad.local', 7]) {
    write(bad)
    assert.throws(() => readMachineConfig(dir), /url must be an http or https address/, JSON.stringify(bad))
  }
})
