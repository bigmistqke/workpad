// What the config loader imports afresh.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { importFresh, importOwn } from './load.ts'
import { createConfigLoader } from './loader.ts'
import { project } from './config.ts'

test('a part of the package loaded for a config comes afresh each time, so it reloads with it', async () => {
  const one = await importOwn('plugins')
  const two = await importOwn('plugins')
  assert.equal(typeof one.builtins, 'function')
  assert.notEqual(one, two, 'two loads are two module instances')
})

test('an unknown part is refused', () => {
  assert.throws(() => importOwn('nope'), /no part "nope"/)
})

test('a config importing a part the package has not: the error names the part, and the parts there are', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-load-'))
  const file = path.join(dir, 'config.ts')
  fs.writeFileSync(file, "import claude from '@bigmistqke/whiteboard/claude-code'\nexport default {}\n")
  await assert.rejects(importFresh(file), /@bigmistqke\/whiteboard has no part "claude-code"; its parts: .*\bclaude\b/)
})

test('a config that failed for a reason outside its file is tried again, without the file changing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-retry-'))
  fs.mkdirSync(path.join(dir, '.whiteboard'))
  fs.writeFileSync(path.join(dir, '.whiteboard', 'config.ts'), "import extra from './extra.ts'\nexport default { style: extra }\n")
  const loader = createConfigLoader(project(dir)!, { pages: false })
  assert.equal((await loader.config()).errors.length, 1, 'its import is missing')
  // the missing piece appears; the config file stays as it was
  fs.writeFileSync(path.join(dir, '.whiteboard', 'extra.ts'), "export default ''\n")
  assert.equal((await loader.config()).errors.length, 1, 'not tried again at once')
  await new Promise(r => setTimeout(r, 5200))
  assert.deepEqual((await loader.config()).errors, [], 'tried again a few seconds later, and it loads')
})
