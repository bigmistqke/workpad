// A project from before the rename (whiteboard) moved to workpad's names by `workpad migrate`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { renameCode, renameEvent } from './rename.ts'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))

test('the code of a config: the package, ctx.wb, wb- classes and the env', () => {
  assert.equal(
    renameCode(
      `import { defineConfig } from '@bigmistqke/whiteboard'\nconst f = ctx.wb.forms()\nel.className = 'wb-card'\nel.dataset.wbState\nprocess.env.WHITEBOARD_AGENT\nconst web = 'wbx'`,
    ),
    `import { defineConfig } from '@bigmistqke/workpad'\nconst f = ctx.wp.forms()\nel.className = 'wp-card'\nel.dataset.wpState\nprocess.env.WORKPAD_AGENT\nconst web = 'wbx'`,
  )
})

test('a line of the log: only a whiteboard:* type changes', () => {
  assert.equal(
    renameEvent('{"id":"a","type":"whiteboard:subscribe","data":{}}'),
    '{"id":"a","type":"workpad:subscribe","data":{}}',
  )
  const answer = '{"id":"b","type":"pick","data":{"text":"whiteboard:subscribe"}}'
  assert.equal(renameEvent(answer), answer)
  assert.equal(renameEvent('not json "whiteboard:'), 'not json "whiteboard:')
})

test('workpad migrate: a dry run says what moves; --write moves it, and the project is found again', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-rename-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-rename-home-'))
  try {
    const old = path.join(dir, '.whiteboard')
    fs.mkdirSync(path.join(old, 'pages'), { recursive: true })
    fs.mkdirSync(path.join(old, 'plugins', 'mine'), { recursive: true })
    fs.writeFileSync(path.join(old, 'pages', 'plan.md'), '# Plan\n')
    fs.writeFileSync(
      path.join(old, 'events.ndjson'),
      '{"id":"1","page":"plan","type":"whiteboard:subscribe","data":{}}\n{"id":"2","page":"plan","type":"go","data":{}}\n',
    )
    fs.writeFileSync(path.join(old, 'config.ts'), `import { defineConfig } from '@bigmistqke/whiteboard'\nexport default defineConfig({})\n`)
    fs.writeFileSync(path.join(old, 'plugins', 'mine', 'index.ts'), `export const run = (ctx) => ctx.wb.forms()\n`)
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n.whiteboard/\n')
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [CLI, 'migrate', ...args], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, WORKPAD_HOME: home },
      })

    const dry = run()
    assert.equal(dry.status, 1, dry.stderr)
    assert.match(dry.stdout, /\.whiteboard → .*\.workpad/)
    assert.match(dry.stdout, /1 whiteboard:\* event → workpad:\*/)
    assert.match(dry.stdout, /config\.ts: the new names/)
    assert.match(dry.stdout, /plugins\/mine\/index\.ts: the new names/)
    assert.ok(fs.existsSync(old), 'a dry run moves nothing')

    const done = run('--write')
    assert.equal(done.status, 0, done.stderr + done.stdout)
    const wp = path.join(dir, '.workpad')
    assert.ok(!fs.existsSync(old) && fs.existsSync(path.join(wp, 'pages', 'plan.md')))
    assert.match(fs.readFileSync(path.join(wp, 'events.ndjson'), 'utf8'), /"type":"workpad:subscribe"/)
    assert.match(fs.readFileSync(path.join(wp, 'config.ts'), 'utf8'), /@bigmistqke\/workpad/)
    assert.match(fs.readFileSync(path.join(wp, 'plugins', 'mine', 'index.ts'), 'utf8'), /ctx\.wp\.forms/)
    assert.equal(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), 'node_modules\n.workpad/\n')

    const again = run()
    assert.equal(again.status, 0, again.stderr)
    assert.match(again.stdout, /nothing to migrate/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(home, { recursive: true, force: true })
  }
})
