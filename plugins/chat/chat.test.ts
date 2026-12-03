import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PluginContext } from '../../src/define.ts'
import chat, { MAX_HEIGHT, maxHeight } from './index.ts'

test('a chat’s greatest height: pixels or a CSS length, false or none for no limit; anything else is an error', () => {
  assert.equal(maxHeight(600, 'h'), '600px')
  assert.equal(maxHeight('600', 'h'), '600px')
  assert.equal(maxHeight('40rem', 'h'), '40rem')
  assert.equal(maxHeight('50vh', 'h'), '50vh')
  assert.equal(maxHeight(false, 'h'), 'none')
  assert.equal(maxHeight('none', 'h'), 'none')
  assert.throws(() => maxHeight('tall', 'max-height'), /max-height "tall" is no height/)
  // nothing that could end the rule it is written into
  assert.throws(() => maxHeight('1px}body{display:none', 'h'), /is no height/)
})

/** The custom property the plugin puts on every page, as its head slot has it. */
async function head(options?: Parameters<typeof chat>[0]) {
  const hooks = await chat(options).setup!({} as PluginContext)
  const slots = await hooks.slots!(null)
  return String(slots?.head)
}

test('the plugin says the project’s height on every page, the default without one', async () => {
  assert.equal(await head(), `<style>:root{--wp-chat-max-height:${MAX_HEIGHT}}</style>`)
  assert.match(await head({ maxHeight: '40rem' }), /--wp-chat-max-height:40rem\}/)
  assert.match(await head({ maxHeight: 500 }), /--wp-chat-max-height:500px\}/)
  assert.match(await head({ maxHeight: false }), /--wp-chat-max-height:none\}/)
  assert.throws(() => chat({ maxHeight: 'big' }), /chat: maxHeight "big" is no height/)
})
