// `workpad -C <folder>` and WORKPAD_PROJECT: a command run in one project's folder works on
// another's board, as `git -C` does: its pages, its log, its server, its channel.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { START, browser, project, until } from './project.ts'

const CLI = fileURLToPath(new URL('../../bin/workpad.ts', import.meta.url))
const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`

test(
  'from project A, -C B makes, writes to and shows B’s pages; A’s board is left alone',
  { timeout: 60000 },
  async t => {
    const a = await project({ pages: { home: '# A\n' } })
    t.after(() => a.close())
    const b = await project({ pages: { home: '# B\n' } })
    t.after(() => b.close())
    // relative to A's folder, as a person in a terminal there would give it
    const toB = path.relative(a.dir, b.dir)

    const made = a.run(['-C', toB, 'new', 'plan'])
    assert.equal(made.status, 0, made.stderr)
    assert.equal(fs.realpathSync(made.stdout.trim()), fs.realpathSync(path.join(b.dir, '.workpad', 'pages', 'plan.md')))
    fs.writeFileSync(made.stdout.trim(), '# The plan\n\nWritten from A.\n\n:::chat{name=talk}\n:::\n')
    assert.ok(!fs.existsSync(path.join(a.dir, '.workpad', 'pages', 'plan.md')))

    // after the command too
    const appended = a.run([
      'append',
      '-C',
      toB,
      '--pad',
      'plan',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'talk', text: 'from A' }),
    ])
    assert.equal(appended.status, 0, appended.stderr)
    assert.equal(b.logged(appended.stdout).data.text, 'from A')
    assert.ok(!a.events().some(e => e.page === 'plan'), 'nothing in A’s log')

    const shown = a.run(['-C', toB, 'show', 'plan'])
    assert.equal(shown.stdout.trim(), b.url('plan'), shown.stderr)
    const { browser: br, page } = await browser()
    t.after(() => br.close())
    await page.goto(shown.stdout.trim())
    await page.getByText('Written from A.').waitFor()

    // the variable does the same; -C wins over it
    const viaEnv = a.run(['where'], { env: { WORKPAD_PROJECT: b.dir } })
    assert.equal(
      fs.realpathSync(viaEnv.stdout.trim()),
      fs.realpathSync(path.join(b.dir, '.workpad', 'pages')),
      viaEnv.stderr,
    )
    const both = a.run(['-C', a.dir, 'where'], { env: { WORKPAD_PROJECT: b.dir } })
    assert.equal(
      fs.realpathSync(both.stdout.trim()),
      fs.realpathSync(path.join(a.dir, '.workpad', 'pages')),
      both.stderr,
    )

    // archive and destroy act on B's files
    b.cli('new', 'scrap')
    const destroyed = a.run(['-C', toB, 'destroy', 'scrap'])
    assert.equal(destroyed.status, 0, destroyed.stderr)
    assert.ok(!fs.existsSync(path.join(b.dir, '.workpad', 'pages', 'scrap.md')))
  },
)

test('-C or WORKPAD_PROJECT naming no folder, or one outside any project, is an error that names it', async t => {
  const a = await project({ pages: { home: '# A\n' } })
  t.after(() => a.close())
  const missing = a.run(['-C', 'nope', 'where'])
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /-C nope: no such folder \(.*nope\)/)
  const viaEnv = a.run(['where'], { env: { WORKPAD_PROJECT: 'nope' } })
  assert.equal(viaEnv.status, 1)
  assert.match(viaEnv.stderr, /WORKPAD_PROJECT=nope: no such folder/)
  const plain = fs.mkdtempSync(path.join(path.dirname(a.dir), 'wp-plain-'))
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }))
  const outside = a.run(['-C', plain, 'where'])
  assert.equal(outside.status, 1)
  assert.ok(outside.stderr.includes(`no .workpad/ folder in ${fs.realpathSync(plain)} (from -C)`), outside.stderr)
})

test(
  'a channel started with WORKPAD_PROJECT serves that board, and -C reaches it with a ping',
  { timeout: 60000 },
  async t => {
    const a = await project({ config: CONFIG, pages: { home: '# A\n' } })
    t.after(() => a.close())
    const b = await project({ config: CONFIG, pages: { home: '# B\n' } })
    t.after(() => b.close())
    const env: NodeJS.ProcessEnv = { ...a.env, CLAUDE_CODE_SESSION_ID: 'remote-1', WORKPAD_PROJECT: b.dir }
    for (const name of ['OPENCODE_SESSION_ID', 'WORKPAD_AGENT', 'WORKPAD_ROLE', 'WORKPAD_SET']) delete env[name]
    const ch = spawn(process.execPath, [CLI, 'claude', 'channel'], { cwd: a.dir, env })
    t.after(() => ch.kill())
    let out = ''
    let err = ''
    ch.stdout!.on('data', d => (out += d))
    ch.stderr!.on('data', d => (err += d))
    const call = (msg: object) => ch.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
    call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
    await until('initialized', () => out.includes('"id":1') || err, START)
    assert.equal(err, '')
    call({ method: 'notifications/initialized' })
    const pingEnv = { ...env }
    delete pingEnv.WORKPAD_PROJECT
    await until(
      'the channel at B answers a ping from A’s folder with -C',
      () => {
        const r = spawnSync(process.execPath, [CLI, '-C', b.dir, 'agent', 'ping'], {
          cwd: a.dir,
          env: pingEnv,
          encoding: 'utf8',
        })
        return r.status === 0 ? r : null
      },
      15000,
    )
    // a ping from A's folder moves the session's channel to A's board, from B's
    const atA = spawnSync(process.execPath, [CLI, 'agent', 'ping'], { cwd: a.dir, env: pingEnv, encoding: 'utf8' })
    assert.equal(atA.status, 0, atA.stderr)
    assert.match(atA.stdout, new RegExp(`moves to this project from the one of ${fs.realpathSync(b.dir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  },
)
