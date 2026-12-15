// The product's own waits (timers.ts): their real lengths, and WORKPAD_TIMERS setting them otherwise.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TIMERS, parseTimers, serially, timer } from './timers.ts'

test('without WORKPAD_TIMERS each wait is its real length', () => {
  assert.equal(timer('channelRound', {}), 5000)
  assert.equal(timer('pingPoll', {}), 1000)
  assert.equal(timer('serverAnswer', {}), 15_000)
  assert.equal(timer('health', {}), 5000)
  assert.equal(timer('health', { WORKPAD_TIMERS: '' }), TIMERS.health)
})

test('WORKPAD_TIMERS sets the waits it names; the others keep their real length', () => {
  const env = { WORKPAD_TIMERS: 'channelRound=500, pingPoll = 100,' }
  assert.equal(timer('channelRound', env), 500)
  assert.equal(timer('pingPoll', env), 100)
  assert.equal(timer('health', env), 5000)
  // read again when it changes (a command run in-process with an environment of its own)
  assert.equal(timer('channelRound', { WORKPAD_TIMERS: 'channelRound=0' }), 0)
  assert.equal(timer('channelRound', {}), 5000)
})

test('a name WORKPAD_TIMERS has no timer for, or a length that is none, is an error that says so', () => {
  assert.throws(() => parseTimers('round=500'), /no timer "round"; there are channelRound, pingPoll, serverAnswer, health/)
  for (const bad of ['pingPoll', 'pingPoll=', 'pingPoll=fast', 'pingPoll=-1', 'pingPoll=1=2'])
    assert.throws(() => parseTimers(bad), /pingPoll takes a length in ms/, bad)
})

test('serially: never two runs at once; calls meanwhile make one more run after', async () => {
  let runs = 0
  let at = 0
  let most = 0
  const round = serially(async () => {
    runs++
    most = Math.max(most, ++at)
    await new Promise(r => setTimeout(r, 20))
    at--
  })
  const first = round()
  void round()
  void round()
  await first
  await new Promise(r => setTimeout(r, 60))
  assert.equal(runs, 2)
  assert.equal(most, 1)
  // a failing run doesn't stop the next
  const failing = serially(async () => {
    runs++
    throw new Error('no')
  })
  await failing()
  await failing()
  assert.equal(runs, 4)
})
