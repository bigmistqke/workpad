import { test } from 'node:test'
import assert from 'node:assert/strict'
import { configCommands, duration, pluginCommands } from './plugins.ts'

const where = { taken: new Set<string>(), plugins: [], where: 'config.ts' }
const run = () => undefined

test('duration: a time as written, in milliseconds', () => {
  assert.equal(duration('30s'), 30_000)
  assert.equal(duration('5m'), 300_000)
  assert.equal(duration('1h30m'), 5_400_000)
  assert.equal(duration('500ms'), 500)
  for (const wrong of ['', '30', 'soon', '5 m', '1h x', 30]) assert.equal(duration(wrong), null, String(wrong))
})

test("a config's command may be live, with an every of at least a second; every without live is refused", () => {
  const [c] = configCommands({ mrs: { description: 'open MRs', live: true, every: '60s', run } }, where)
  assert.equal(c!.command.every, '60s')
  assert.throws(() => configCommands({ x: { description: '', every: '60s', run } }, where), /every is for a live command/)
  assert.throws(
    () => configCommands({ x: { description: '', live: true, every: 'often', run } }, where),
    /a time like 30s/,
  )
  assert.throws(() => configCommands({ x: { description: '', live: true, every: '500ms', run } }, where), /at least 1s/)
  assert.throws(
    () => configCommands({ x: { description: '', live: 'yes' as any, run } }, where),
    /live is true or false/,
  )
})

test("a plugin's command can't be live: live blocks run the config's own", () => {
  assert.throws(
    () => pluginCommands({ name: 'p', commands: { '': { description: '', live: true, run } } }),
    /live and every are for the config's own commands/,
  )
})
