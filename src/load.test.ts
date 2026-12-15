// What the config loader imports afresh.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { engineChanged, importFresh, importOwn } from './load.ts'
import { createConfigLoader } from './loader.ts'
import { project } from './config.ts'

test('a part of the package loaded for a config loads once, and afresh when the engine changed', async () => {
  const one = await importOwn('plugins')
  const two = await importOwn('plugins')
  assert.equal(typeof one.builtins, 'function')
  assert.equal(one, two, 'two loads are one module instance')
  engineChanged()
  const three = await importOwn('plugins')
  assert.notEqual(three, one, 'after a change to the engine, a new instance')
  assert.equal(await importOwn('plugins'), three)
})

test("a config's import of a part of the package is the instance the core loads: loaded once, not with every load of the config", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-own-'))
  const file = path.join(dir, 'config.ts')
  fs.writeFileSync(file, "export * as plugins from '@bigmistqke/workpad/plugins'\nexport default {}\n")
  const own = await importOwn('plugins')
  const [a, b] = [await importFresh(file), await importFresh(file)]
  assert.notEqual(a, b, 'the config itself loads afresh')
  assert.equal(a.plugins.builtins, own.builtins)
  assert.equal(b.plugins.builtins, own.builtins)
})

test('an unknown part is refused', () => {
  assert.throws(() => importOwn('nope'), /no part "nope"/)
})

test('a config importing a part the package has not: the error names the part, and the parts there are', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-load-'))
  const file = path.join(dir, 'config.ts')
  fs.writeFileSync(file, "import claude from '@bigmistqke/workpad/claude-code'\nexport default {}\n")
  await assert.rejects(importFresh(file), /@bigmistqke\/workpad has no part "claude-code"; its parts: .*\bclaude\b/)
})

test('a config that failed for a reason outside its file is tried again, without the file changing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-retry-'))
  fs.mkdirSync(path.join(dir, '.workpad'))
  fs.writeFileSync(path.join(dir, '.workpad', 'config.ts'), "import extra from './extra.ts'\nexport default { style: extra }\n")
  // the retry wait (a few seconds in the product) set to 300 ms, as the browser tests set the waits
  process.env.WORKPAD_TIMERS = 'configRetry=300'
  const loader = createConfigLoader(project(dir)!, { pages: false })
  assert.equal((await loader.config()).errors.length, 1, 'its import is missing')
  // the missing piece appears; the config file stays as it was
  fs.writeFileSync(path.join(dir, '.workpad', 'extra.ts'), "export default ''\n")
  assert.equal((await loader.config()).errors.length, 1, 'not tried again at once')
  await new Promise(r => setTimeout(r, 350))
  assert.deepEqual((await loader.config()).errors, [], 'tried again a while later, and it loads')
  delete process.env.WORKPAD_TIMERS
})
