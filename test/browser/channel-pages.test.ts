// The Claude Code channel (`workpad claude channel`): the pages it takes on beyond its own, every
// page (`listen --channel`), those no one follows (`listen --unfollowed --channel`), and one a show
// or check follows, and the answers waiting there it brings.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { START, project, still, until } from './project.ts'
import { CONFIG, SOLO, FORM, ROUND, pageOf, answer, channel, listeners, pushed, pingpong } from './channel.ts'

test('listen --channel: refused without a confirmed channel; with one, every page is the session’s, also later ones, whatever its role', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  pageOf(proj, 's2', 'theirs')
  const env = { CLAUDE_CODE_SESSION_ID: 's1', ...SOLO }
  const ch = await channel(proj, 's1')

  // unconfirmed: nothing taken on, and it says what to do
  const early = proj.run(['listen', '--channel'], { env })
  assert.equal(early.status, 1)
  assert.match(early.stderr, /no confirmed channel .*workpad agent ping/)
  assert.ok(!proj.events().some(e => e.type === 'workpad:subscribe' && e.by === 's1'), 'nothing taken on')

  await pingpong(proj, ch, 's1', SOLO)
  // the ping says what the channel covers: none of the pages yet, and which wait elsewhere
  const before = proj.run(['agent', 'ping'], { env }).stdout
  assert.match(before, /You hear what your role solo hears: own: 0 pages now\./)
  assert.match(before, /Not yours, with questions waiting: theirs\. `workpad listen --channel --page <page>`/)
  // the past on their page: another session's message, which a third one received; one no one
  // received; and the reader's answer, still waiting
  proj.run(['append', '--page', 'theirs', '--type', 'chat:message', '--data', '{"chat":"page","text":"old"}'], {
    env: { CLAUDE_CODE_SESSION_ID: 's2' },
  })
  proj.run(['listen', '--wait', '--page', 'theirs', '--timeout', '3'], { env: { CLAUDE_CODE_SESSION_ID: 's3' } })
  proj.run(['append', '--page', 'theirs', '--type', 'chat:message', '--data', '{"chat":"page","text":"unread"}'], {
    env: { CLAUDE_CODE_SESSION_ID: 's2' },
  })
  const old = proj.events().find(e => e.type === 'chat:message' && e.data.text === 'old')!
  const unread = proj.events().find(e => e.type === 'chat:message' && e.data.text === 'unread')!
  answer(proj.dir, 'theirs', 'b0')
  const handed = proj.run(['listen', '--channel'], { env })
  assert.equal(handed.status, 0, handed.stderr)
  assert.match(handed.stdout, /every page, also those made later/)
  assert.match(handed.stdout, /2 earlier messages from other agents not brought \(on theirs\): `workpad thread <id>` or `workpad events --page <page>` reads them/)
  // the reader's answer comes; other agents' messages from before don't, received by someone or not
  // the catch-up hands the page's past out in the log's order, at once: the two messages before b0
  // would have come before it
  await until('the waiting answer pushed', () => pushed(ch).find(m => m.meta.id === 'b0'))
  assert.ok(!pushed(ch).some(m => m.meta.id === old.id), 'the old message is not brought')
  assert.ok(!pushed(ch).some(m => m.meta.id === unread.id), 'nor the one no one received')
  const after = proj.run(['agent', 'ping'], { env }).stdout
  assert.match(after, /: 1 page now: theirs\./)
  assert.doesNotMatch(after, /Not yours/)

  // another session's page, and one made after it: the channel brings their answers
  await until('it listens on their page', async () => ((await listeners(proj, 'theirs')).length >= 1 ? true : null))
  answer(proj.dir, 'theirs', 'b1')
  await until('an answer on their page pushed', () => pushed(ch).find(m => m.meta.id === 'b1'))
  pageOf(proj, 's2', 'later')
  answer(proj.dir, 'later', 'c1')
  await until('an answer on a page made later pushed', () => pushed(ch).find(m => m.meta.id === 'c1'))

  // with --wait it is refused, and so is the --follow that listen no longer takes
  assert.equal(proj.run(['listen', '--channel', '--wait'], { env }).status, 1)
})

test('listen --unfollowed --channel: the channel brings the answers on pages no one follows, while no one does', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  pageOf(proj, 's1', 'mine')
  // a page whose session is gone: it subscribed, and listens nowhere
  pageOf(proj, 's2', 'theirs')
  const env = { CLAUDE_CODE_SESSION_ID: 's1' }
  const ch = await channel(proj, 's1')
  const early = proj.run(['listen', '--unfollowed', '--channel'], { env })
  assert.equal(early.status, 1, 'refused without a confirmed channel')
  assert.match(early.stderr, /no confirmed channel/)

  // a role that hears its own pages: theirs is no one's
  await pingpong(proj, ch, 's1', SOLO)
  answer(proj.dir, 'theirs', 'b0')
  const taken = proj.run(['listen', '--unfollowed', '--channel'], { env })
  assert.equal(taken.status, 0, taken.stderr)
  assert.match(taken.stdout, /the channel brings the answers on the pages no one follows/)
  const note = await until('the waiting answer pushed', () => pushed(ch).find(m => m.meta.id === 'b0'))
  assert.equal(
    note.content,
    'theirs: form q: "Pears" (id b0; `workpad thread b0` shows it with its question), on a page no one follows',
  )
  await until('received by the session', () =>
    proj.events().some(e => e.type === 'workpad:received' && e.data.event === 'b0' && e.by === 's1'),
  )
  // its own page is followed by its channel already: it isn't taken a second time
  answer(proj.dir, 'mine', 'a1')
  await until('its own answer pushed', () => pushed(ch).find(m => m.meta.id === 'a1'))
  // the pages no one follows were taken before b0 came, each listened on: mine has its channel's listener alone
  assert.equal((await listeners(proj, 'mine')).length, 1, 'not taken as no one’s')
  assert.equal(pushed(ch).filter(m => m.meta.id === 'a1').length, 1, 'once')
  // the page doesn't become the session's: no subscriber added
  const status = (await (await fetch(proj.url('api/wp/status?page=theirs'))).json()) as { subscribers: string[] }[]
  assert.deepEqual(status[0]!.subscribers, ['s2'])

  // its session comes back and listens: the page drops out, and the answer is its alone
  assert.equal(proj.run(['handled', 'b0'], { env }).status, 0)
  const back = proj.spawn('listen', '--wait', '--page', 'theirs', '--agent', 's2')
  // a process started: it may take START to listen
  await until('only s2 listens on theirs', async () => {
    const l = (await listeners(proj, 'theirs')) as unknown as { agent: string }[]
    return l.length === 1 && l[0]!.agent === 's2' ? true : null
  }, START)
  answer(proj.dir, 'theirs', 'b1')
  await until('s2 got it', () => back.output() || null)
  // it goes again: the page joins again
  await until('the channel takes theirs again', async () =>
    ((await listeners(proj, 'theirs')) as unknown as { agent: string }[]).some(l => l.agent === 's1') ? true : null,
  )
  answer(proj.dir, 'theirs', 'b2')
  await until('brought again', () => pushed(ch).find(m => m.meta.id === 'b2'))
  // b1 is before b2 in the log: had the channel brought it, it would have come first
  assert.ok(!pushed(ch).some(m => m.meta.id === 'b1'), 'not brought to the channel')
})

for (const via of ['show', 'check'])
  test(
    `a page written directly and answered before anyone follows it: ${via} follows it, and the channel of a role that hears its own brings the answer that waited, once`,
    { timeout: 60000 },
    async t => {
      const proj = await project({ config: CONFIG })
      t.after(() => proj.close())
      const env = { CLAUDE_CODE_SESSION_ID: 's1' }
      const ch = await channel(proj, 's1')
      await pingpong(proj, ch, 's1', SOLO)
      // written, not made with `workpad new`: nobody follows it, and the reader answers all the same
      proj.page('written', FORM)
      answer(proj.dir, 'written', 'w1')
      // a round starts within ROUND after the answer and takes on what the session hears; two of them
      await still(2 * ROUND)
      assert.ok(!pushed(ch).some(m => m.meta.id === 'w1'), 'not followed: not brought')

      const first = proj.run([via, 'written'], { env })
      assert.equal(first.status, 0, first.stderr)
      assert.equal(
        first.stderr,
        'you follow written now; your channel brings what the reader sends there, the 1 answer waiting there first\n',
      )
      const note = await until('the waiting answer pushed', () => pushed(ch).find(m => m.meta.id === 'w1'))
      assert.equal(note.content, 'written: form q: "Pears" (id w1; `workpad thread w1` shows it with its question)')

      // followed already: a second time adds nothing, and nothing comes twice, over the channel's next rounds
      assert.match(proj.run([via, 'written'], { env }).stderr, /^you follow written; your channel brings/)
      assert.equal(
        proj.events().filter(e => e.type === 'workpad:subscribe' && e.page === 'written' && e.by === 's1').length,
        1,
      )
      await still(ROUND + 1000)
      assert.equal(pushed(ch).filter(m => m.meta.id === 'w1').length, 1, 'once')
      assert.equal(
        proj.events().filter(e => e.type === 'workpad:received' && e.data.event === 'w1' && e.by === 's1').length,
        1,
      )
      // a new answer comes as it is sent
      answer(proj.dir, 'written', 'w2')
      await until('the next answer pushed', () => pushed(ch).find(m => m.meta.id === 'w2'))
    },
  )
