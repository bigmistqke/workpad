// `workpad set`: a page's block replaced by its anchor, the rest of the page byte for byte as it was.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hostRun } from '../test/host-run.ts'
import { stopServer } from '../test/servers.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  addBlock,
  answeredText,
  answersLost,
  blocksOf,
  droppedWith,
  findBlock,
  getBlock,
  moveBlock,
  removeBlock,
  replaceInBlock,
  setBlock,
  tickStep,
  ticksLost,
} from './set.ts'
import { appendEvent } from './events.ts'
import type { WpEvent } from './define.ts'


const PAGE = `# Plan

Some intro, with \`:::form{name=logger}\` in code.

## Logger

Which logger?

:::form{name=logger}
:radio[pino]{name=pick} :radio[winston]{name=pick}
:::

\`\`\`md
:::form{name=logger}
an example, not the form
:::
\`\`\`

### Logger details

Deep.

## Open questions :badge[2]

::::details[Why not mdx]
Because.
::::

:::chat{name=notes}
Talk here.
:::

::::grid
:::item[Parser :badge[done]]
Parses.
:::
::::

## Open questions

Again.
`

test('the blocks of a page, named as its anchors: sections, forms, chats, details, items', () => {
  const ids = blocksOf(PAGE).map(b => `${b.kind} ${b.id}`)
  assert.deepEqual(ids, [
    'heading plan',
    'heading logger',
    'form form:logger',
    'heading logger-details',
    'heading open-questions',
    'details details:why-not-mdx',
    'chat chat:notes',
    'item item:parser',
    'heading open-questions-1',
  ])
})

test('a form replaced by name: the rest of the page byte for byte, the example in code untouched', () => {
  const out = setBlock(PAGE, 'form:logger', '**Decided:** pino.\n\n')
  const at = PAGE.indexOf(':::form{name=logger}\n:radio')
  const after = PAGE.indexOf(':::\n\n```md') + 3
  assert.equal(out, PAGE.slice(0, at) + '**Decided:** pino.' + PAGE.slice(after))
  // as a link writes it too; the bare `logger` fits both the section and the form, so it is refused
  assert.equal(setBlock(PAGE, '#form:logger', '**Decided:** pino.'), out)
  assert.throws(() => setBlock(PAGE, 'logger', 'x'), /logger fits 2 blocks/)
  // a bare name only one block has is enough
  assert.equal(setBlock(PAGE, 'notes', 'gone'), PAGE.replace(':::chat{name=notes}\nTalk here.\n:::', 'gone'))
})

test('a bare name that fits two blocks is refused, naming each', () => {
  const page = '## Logger\n\ntext\n\n:::chat{name=logger}\n:::\n'
  assert.throws(
    () => findBlock(page, 'logger'),
    /logger fits 2 blocks[\s\S]*#logger {2}heading[\s\S]*#chat:logger {2}chat/,
  )
})

test("a heading's section: what follows it up to the next heading of the same or a higher level", () => {
  const out = setBlock(PAGE, '#logger', '## Logger\n\npino, decided.\n')
  const from = PAGE.indexOf('## Logger\n')
  const to = PAGE.indexOf('\n\n## Open questions :badge')
  assert.equal(out, PAGE.slice(0, from) + '## Logger\n\npino, decided.' + PAGE.slice(to))
  // the second heading of the same words, by its numbered slug
  const last = setBlock(PAGE, 'open-questions-1', '## Open questions\n\nNone.')
  assert.equal(last, PAGE.slice(0, PAGE.lastIndexOf('## Open questions')) + '## Open questions\n\nNone.\n')
})

test('a chat by name; a missing name lists what the page has', () => {
  const out = setBlock(PAGE, 'chat:notes', ':::chat{name=notes}\nTalk on.\n:::')
  assert.equal(out, PAGE.replace(':::chat{name=notes}\nTalk here.\n:::', ':::chat{name=notes}\nTalk on.\n:::'))
  assert.throws(
    () => findBlock(PAGE, 'form:whiteboard-docker-mr'),
    /no block #form:whiteboard-docker-mr on the page; it has:\n {2}#plan {2}heading[\s\S]*#chat:notes {2}chat/,
  )
})

/** A project in a temporary folder, and the command line run in it. */
function project() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-set-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-set-home-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_AGENT: 'tester' }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  const run = (args: string[], input?: string) =>
    hostRun(args, dir, env, input)
  // a command may have started its server (a chat message is checked on one)
  const close = async () => {
    await stopServer(dir)
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(home, { recursive: true, force: true })
  }
  return { dir, run, close, file: path.join(dir, '.workpad', 'pages', 'plan.md') }
}

test('workpad set: a form, a section and a chat replaced from a file or stdin; a missing name exits 1', async () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, PAGE)
    const decided = path.join(p.dir, 'decided.md')
    fs.writeFileSync(decided, '**Decided:** pino, as it\'s `fast` and "small" — $(not run).\n')
    const form = p.run(['set', 'plan', 'form:logger', '--file', decided])
    assert.equal(form.status, 0, form.stderr)
    assert.match(form.stdout, /replaced #form:logger \(form\)/)
    const afterForm = setBlock(PAGE, 'form:logger', fs.readFileSync(decided, 'utf8'))
    assert.equal(fs.readFileSync(p.file, 'utf8'), afterForm)

    const chat = p.run(
      ['set', '.workpad/pages/plan.md', '#chat:notes', '--file', '-'],
      ':::chat{name=notes}\nOn.\n:::\n',
    )
    assert.equal(chat.status, 0, chat.stderr)
    const afterChat = setBlock(afterForm, 'chat:notes', ':::chat{name=notes}\nOn.\n:::')
    assert.equal(fs.readFileSync(p.file, 'utf8'), afterChat)

    const section = p.run(['set', 'plan', 'logger-details', '--file', '-'], '### Logger details\n\nShallow.\n')
    assert.equal(section.status, 0, section.stderr)
    assert.match(section.stdout, /replaced #logger-details \(its section\)/)
    assert.equal(
      fs.readFileSync(p.file, 'utf8'),
      afterChat.replace('### Logger details\n\nDeep.', '### Logger details\n\nShallow.'),
    )

    const before = fs.readFileSync(p.file, 'utf8')
    const missing = p.run(['set', 'plan', 'form:nope', '--file', decided])
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /no block #form:nope on the page; it has:\n {2}#plan {2}heading/)
    assert.match(missing.stderr, /#chat:notes {2}chat/)
    assert.equal(fs.readFileSync(p.file, 'utf8'), before, 'nothing written')

    const usage = p.run(['set', 'plan', 'form:logger'])
    assert.equal(usage.status, 1)
    assert.match(usage.stderr, /usage: workpad set/)
  } finally {
    await p.close()
  }
})

test('a block read by name is what set would replace, as written', () => {
  const at = PAGE.indexOf(':::form{name=logger}\n:radio')
  const after = PAGE.indexOf(':::\n\n```md') + 3
  assert.equal(getBlock(PAGE, '#form:logger'), PAGE.slice(at, after))
  assert.equal(getBlock(PAGE, 'notes'), ':::chat{name=notes}\nTalk here.\n:::')
  assert.throws(() => getBlock(PAGE, 'logger'), /logger fits 2 blocks/)
  assert.throws(() => getBlock(PAGE, 'nothing'), /no block #nothing/)
})

const BOARD = `# Board

Intro.

::::grid{name=tools}
:::item[One]
First.
:::
::::

## Notes

:::form{name=pick}
:radio[a]{name=x}
:::

End.
`

test('add: after, before and into a block, at the end of the page, each with a blank line around it', () => {
  // into a ::::grid: before its closing fence, the fence right after it
  assert.equal(
    addBlock(BOARD, ':::item[Two]\nSecond.\n:::\n', { where: 'into', anchor: 'tools' }),
    BOARD.replace(':::\n::::', ':::\n\n:::item[Two]\nSecond.\n:::\n::::'),
  )
  assert.equal(
    addBlock(BOARD, '\n\nA line.\n\n', { where: 'after', anchor: 'form:pick' }),
    BOARD.replace(':::\n\nEnd.', ':::\n\nA line.\n\nEnd.'),
  )
  assert.equal(addBlock(BOARD, 'A line.', { where: 'before', anchor: 'notes' }), BOARD.replace('## Notes', 'A line.\n\n## Notes'))
  // the first block of the page, and the end of the page (a page's own chat is the plugin's, not in its file)
  assert.equal(addBlock(BOARD, 'Top.', { where: 'before', anchor: 'board' }), `Top.\n\n${BOARD}`)
  assert.equal(addBlock(BOARD, 'Last.'), `${BOARD}\nLast.\n`)
  assert.equal(addBlock('Text', 'Last.'), 'Text\n\nLast.\n')
  assert.equal(addBlock('', '# New'), '# New\n')
  // after a heading: after its whole section
  assert.equal(addBlock(BOARD, '## More', { where: 'after', anchor: 'notes' }), `${BOARD}\n## More\n`)
})

test('add refuses a taken anchor, a heading or leaf to go into, and markdown that does not stand alone', () => {
  assert.throws(
    () => addBlock(BOARD, ':::form{name=pick}\n:::\n\n## Notes'),
    /the page has #form:pick, #notes already/,
  )
  assert.throws(() => addBlock(BOARD, 'x', { where: 'into', anchor: 'notes' }), /#notes is a heading/)
  assert.throws(
    () => addBlock('::chat{name=c}\n', 'x', { where: 'into', anchor: 'chat:c' }),
    /#chat:c is a chat with nothing inside it/,
  )
  // a container left open would take in the rest of the page
  assert.throws(
    () => addBlock(BOARD, ':::form{name=other}\nopen', { where: 'after', anchor: 'board' }),
    /doesn't stand as a block of its own there/,
  )
  // as many colons as the grid's fence: its close would end the grid
  assert.throws(
    () => addBlock(BOARD, '::::item[Two]\nSecond.\n::::', { where: 'into', anchor: 'tools' }),
    /doesn't stand as a block of its own there[\s\S]*fewer colons/,
  )
  assert.throws(() => addBlock(BOARD, '  \n'), /nothing to add/)
})

test('remove: a block and the blank lines after it; the last block of the page, the blank lines before it', () => {
  assert.equal(removeBlock(BOARD, 'form:pick').source, BOARD.replace(':::form{name=pick}\n:radio[a]{name=x}\n:::\n\n', ''))
  assert.equal(removeBlock(BOARD, 'item:one').source, BOARD.replace(':::item[One]\nFirst.\n:::\n', ''))
  assert.equal(removeBlock(BOARD, 'notes').source, BOARD.slice(0, BOARD.indexOf('## Notes') - 1))
  assert.equal(removeBlock(BOARD, 'board').source, '')
  const { source, block } = removeBlock(BOARD, 'tools')
  assert.equal(block.id, 'grid:tools')
  assert.equal(source, BOARD.replace('::::grid{name=tools}\n:::item[One]\nFirst.\n:::\n::::\n\n', ''))
  // a code fence's form is never a block
  assert.throws(() => removeBlock('```md\n:::form{name=x}\n:::\n```\n', 'form:x'), /no block #form:x/)
})

test('move: the text as it was, at its new place; never into or next to itself', () => {
  const moved = moveBlock(BOARD, 'form:pick', { where: 'before', anchor: 'board' })
  assert.equal(moved, `:::form{name=pick}\n:radio[a]{name=x}\n:::\n\n${removeBlock(BOARD, 'form:pick').source}`)
  // into the ::::grid, after its item
  assert.equal(
    moveBlock(BOARD, 'form:pick', { where: 'into', anchor: 'tools' }),
    BOARD.replace(':::form{name=pick}\n:radio[a]{name=x}\n:::\n\n', '').replace(
      'First.\n:::\n::::',
      'First.\n:::\n\n:::form{name=pick}\n:radio[a]{name=x}\n:::\n::::',
    ),
  )
  // into the :::item, its fence as long as the item's: it would close the item, so nothing moves
  assert.throws(
    () => moveBlock(BOARD, 'form:pick', { where: 'into', anchor: 'item:one' }),
    /doesn't stand as a block of its own there/,
  )
  assert.throws(() => moveBlock(BOARD, 'tools', { where: 'into', anchor: 'item:one' }), /#item:one is inside #grid:tools/)
  assert.throws(() => moveBlock(BOARD, 'notes', { where: 'after', anchor: 'form:pick' }), /inside #notes/)
  assert.throws(() => moveBlock(BOARD, 'pick', { where: 'after', anchor: 'pick' }), /the block itself/)
})

test('set --replace: one text inside one block, refused unless it is there exactly once', () => {
  assert.equal(replaceInBlock(BOARD, 'item:one', 'First', 'Firstly'), BOARD.replace('First.', 'Firstly.'))
  assert.throws(() => replaceInBlock(BOARD, 'item:one', 'End', 'x'), /#item:one has the text to replace nowhere/)
  assert.throws(() => replaceInBlock(BOARD, 'board', ':::', 'x'), /#board has the text to replace 6 times/)
})

test('the answers a change loses: forms and chats gone by name, with what the log holds of them', () => {
  const ev = (type: string, data: Record<string, unknown> = {}, from?: 'cli') =>
    ({ id: `${type}-${JSON.stringify(data)}-${from}`, ts: '', page: 'p', type, action: null, data, ...(from ? { from } : {}) }) as WpEvent
  const events = [
    ev('pick', { x: 'a' }),
    ev('chat:message', { chat: 'pick', text: 'why' }),
    ev('chat:message', { chat: 'pick', text: 'because' }, 'cli'),
    ev('pick/1', { y: 'b' }),
    ev('chat:message', { chat: 'talk', text: 'hi' }),
  ]
  const page = `${BOARD}\n:::chat{name=talk}\n:::\n\n:::form{name=quiet}\n:::\n`
  const without = removeBlock(removeBlock(removeBlock(page, 'form:pick').source, 'chat:talk').source, 'form:quiet').source
  assert.deepEqual(answersLost(page, without, events), [
    { name: 'pick', kind: 'form', answers: 2, messages: 2 },
    { name: 'talk', kind: 'chat', answers: 0, messages: 1 },
  ])
  assert.equal(
    answeredText(answersLost(page, without, events)),
    'the form pick (2 answers, 2 chat messages), the chat talk (1 chat message)',
  )
  // moved, it keeps its name
  assert.deepEqual(answersLost(page, moveBlock(page, 'form:pick', { where: 'before', anchor: 'board' }), events), [])
  // what goes with them: their events, and the marks of those
  const dropped = droppedWith(['pick'], events)
  assert.deepEqual(
    events.filter(dropped).map(e => e.type),
    ['pick', 'chat:message', 'chat:message', 'pick/1'],
  )
  assert.equal(dropped(ev('workpad:handled', { event: events[0]!.id }, 'cli')), true)
  assert.equal(dropped(ev('workpad:handled', { event: events[4]!.id }, 'cli')), false)
  assert.equal(dropped(ev('workpad:settle', { forms: ['pick'] }, 'cli')), true)
  assert.equal(dropped(ev('workpad:settle', { forms: ['pick', 'other'] }, 'cli')), false)
})

test('workpad add, remove, move and set --replace on a page; answers are explicit', async () => {
  const p = project()
  const log = path.join(p.dir, '.workpad', 'events.ndjson')
  try {
    fs.writeFileSync(p.file, BOARD)
    const add = p.run(['add', 'plan', '--into', '#grid:tools', '--file', '-'], ':::item[Two]\nSecond.\n:::\n')
    assert.equal(add.status, 0, add.stderr)
    assert.match(add.stdout, /added into #grid:tools/)
    const afterAdd = addBlock(BOARD, ':::item[Two]\nSecond.\n:::', { where: 'into', anchor: 'tools' })
    assert.equal(fs.readFileSync(p.file, 'utf8'), afterAdd)

    const taken = p.run(['add', 'plan', '--file', '-'], ':::form{name=pick}\n:::\n')
    assert.equal(taken.status, 1)
    assert.match(taken.stderr, /the page has #form:pick already/)
    const both = p.run(['add', 'plan', '--after', 'notes', '--before', 'notes', '--file', '-'], 'x')
    assert.equal(both.status, 1)
    assert.match(both.stderr, /--after or --before, not both/)

    const move = p.run(['move', 'plan', 'form:pick', '--before', '#notes'])
    assert.equal(move.status, 0, move.stderr)
    assert.match(move.stdout, /moved #form:pick before #notes/)
    const afterMove = moveBlock(afterAdd, 'form:pick', { where: 'before', anchor: '#notes' })
    assert.equal(fs.readFileSync(p.file, 'utf8'), afterMove)

    const replace = p.run(['set', 'plan', 'item:two', '--replace', 'Second', 'Next'])
    assert.equal(replace.status, 0, replace.stderr)
    assert.match(replace.stdout, /changed #item:two \(item\)/)
    const twice = p.run(['set', 'plan', 'tools', '--replace', ':::', 'x'])
    assert.equal(twice.status, 1)
    assert.match(twice.stderr, /#grid:tools has the text to replace 6 times/)

    // the form has an answer and a chat message: removing it says so, and writes nothing
    appendEvent(log, { page: 'plan', type: 'pick', data: { x: 'a' } })
    appendEvent(log, { page: 'plan', type: 'chat:message', data: { chat: 'pick', text: 'why a?' } })
    appendEvent(log, { page: 'plan', type: 'chat:message', data: { chat: 'page', text: 'other talk' } })
    const before = fs.readFileSync(p.file, 'utf8')
    const refused = p.run(['remove', 'plan', 'form:pick'])
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /the form pick \(1 answer, 1 chat message\)[\s\S]*Nothing was written[\s\S]*--drop-answers/)
    assert.equal(fs.readFileSync(p.file, 'utf8'), before)
    // set dropping it is refused the same way
    const set = p.run(['set', 'plan', 'form:pick', '--file', '-'], 'Decided: a.\n')
    assert.equal(set.status, 1)
    assert.match(set.stderr, /the form pick/)

    const kept = p.run(['remove', 'plan', 'form:pick', '--keep-answers'])
    assert.equal(kept.status, 0, kept.stderr)
    assert.match(kept.stdout, /removed #form:pick \(form\).*kept what the log holds of the form pick/)
    // the three events, and the subscription of the agent that set a block on the page nobody followed
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l))
    assert.deepEqual(
      lines.filter(e => e.type === 'workpad:subscribe').map(e => e.by),
      ['tester'],
    )
    assert.equal(lines.length, 4)

    // back, then dropped: its events leave the log, the page's other talk stays
    fs.writeFileSync(p.file, before)
    const dropped = p.run(['remove', 'plan', 'form:pick', '--drop-answers'])
    assert.equal(dropped.status, 0, dropped.stderr)
    assert.match(dropped.stdout, /dropped 2 events of the form pick/)
    const left = fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l))
    assert.deepEqual(left.filter(e => e.type !== 'workpad:subscribe').map(e => e.data.text), ['other talk'])

    // a form nobody answered goes without a flag
    fs.writeFileSync(p.file, `${BOARD}\n:::form{name=quiet}\n:::\n`)
    const quiet = p.run(['remove', 'plan', 'form:quiet'])
    assert.equal(quiet.status, 0, quiet.stderr)
  } finally {
    await p.close()
  }
})

test("workpad append --page: a page's path from the pages folder is that page; a page with no file is refused", async () => {
  const p = project()
  try {
    fs.mkdirSync(path.join(p.dir, '.workpad', 'pages', 'design'))
    fs.writeFileSync(path.join(p.dir, '.workpad', 'pages', 'design', 'docking.md'), '# Docking\n')
    const data = ['--type', 'chat:message', '--data', '{"chat":"page","text":"hi"}']
    const ok = p.run(['append', '--page', 'design/docking.md', ...data])
    assert.equal(ok.status, 0, ok.stderr)
    const log = fs.readFileSync(path.join(p.dir, '.workpad', 'events.ndjson'), 'utf8')
    assert.equal(JSON.parse(log).page, 'design/docking')
    const missing = p.run(['append', '--page', 'design/dockin', ...data])
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /no page design\/dockin .*nearest: design\/docking/)
    assert.equal(fs.readFileSync(path.join(p.dir, '.workpad', 'events.ndjson'), 'utf8'), log, 'nothing appended')
    // get and set read it the same way
    const got = p.run(['get', 'design/docking.md'])
    assert.equal(got.stdout, '# Docking\n')
  } finally {
    await p.close()
  }
})

const STEPS = `# Faster tests

:::timeline
- [x] Baseline :when[2026-12-07 18:40]

  Time the whole suite.
- [ ] Sleeps
  - [x] The form tests
  - [ ] The chat tests
- [ ] The slowest 15
:::

:::form{name=logger}
- [ ] Pino
- ( ) Winston

:checkbox[Also structured]{name=structured}
:::
`

test("a timeline's steps are blocks: #step:<title slug>, without the box and the :when", () => {
  assert.deepEqual(
    blocksOf(STEPS)
      .filter(b => b.kind === 'step')
      .map(b => `${b.id} ${b.checked}`),
    [
      'step:baseline true',
      'step:sleeps false',
      'step:the-form-tests true',
      'step:the-chat-tests false',
      'step:the-slowest-15 false',
    ],
  )
  assert.equal(getBlock(STEPS, '#step:sleeps'), '- [ ] Sleeps\n  - [x] The form tests\n  - [ ] The chat tests')
  // a list outside a timeline, and a form's choices, are no steps
  assert.ok(!blocksOf('- [ ] Pino\n').some(b => b.kind === 'step'))
})

test('steps changed one at a time: set, add, move and remove leave every other step byte for byte', () => {
  // set: a sub step's lines after the first go in at its depth
  const set = setBlock(STEPS, '#step:the-chat-tests', '- [ ] The chat tests\n\n  Fake timers.')
  assert.equal(set, STEPS.replace('  - [ ] The chat tests\n', '  - [ ] The chat tests\n\n    Fake timers.\n'))
  // add: next to a step, as a list item at its depth, no blank line in a tight list
  const added = addBlock(STEPS, '- [ ] Server start\n\n  Once per file.\n', {
    where: 'after',
    anchor: '#step:the-form-tests',
  })
  assert.equal(
    added,
    STEPS.replace('  - [x] The form tests\n', '  - [x] The form tests\n  - [ ] Server start\n\n    Once per file.\n'),
  )
  const before = addBlock(STEPS, '- [ ] Warm up', { where: 'before', anchor: '#step:baseline' })
  assert.equal(before, STEPS.replace('- [x] Baseline', '- [ ] Warm up\n- [x] Baseline'))
  // a taken title, and markdown that isn't a step, are refused
  assert.throws(() => addBlock(STEPS, '- [ ] Sleeps', { where: 'after', anchor: '#step:baseline' }), /#step:sleeps already/)
  assert.throws(
    () => addBlock(STEPS, 'A paragraph.', { where: 'after', anchor: '#step:baseline' }),
    /a step too, a list item/,
  )
  // move: among the steps, its text as it was
  const moved = moveBlock(STEPS, '#step:the-slowest-15', { where: 'before', anchor: '#step:sleeps' })
  assert.equal(
    moved,
    STEPS.replace('- [ ] The slowest 15\n:::', ':::').replace('- [ ] Sleeps\n', '- [ ] The slowest 15\n- [ ] Sleeps\n'),
  )
  assert.throws(() => moveBlock(STEPS, '#step:sleeps', { where: 'after', anchor: '#faster-tests' }), /next to another step/)
  // remove: the item and its line
  assert.equal(removeBlock(STEPS, '#step:the-chat-tests').source, STEPS.replace('  - [ ] The chat tests\n', ''))
})

test('tick: a step ticked and unticked, its box and nothing else; a form choice never', () => {
  const ticked = tickStep(STEPS, '#step:sleeps', true)
  assert.equal(ticked.changed, true)
  assert.equal(ticked.source, STEPS.replace('- [ ] Sleeps', '- [x] Sleeps'))
  assert.equal(tickStep(ticked.source, 'step:sleeps', true).changed, false, 'ticked already')
  const unticked = tickStep(ticked.source, '#step:sleeps', false)
  assert.equal(unticked.source, STEPS, '--untick: as it was, byte for byte')
  assert.equal(tickStep(STEPS, '#step:baseline', false).source, STEPS.replace('- [x] Baseline', '- [ ] Baseline'))
  // a form, a choice in it, a :checkbox: the reader's
  for (const name of ['#form:logger', 'logger', 'pino', 'winston', 'structured'])
    assert.throws(
      () => tickStep(STEPS, name, true),
      /the form #form:logger: a form's choices .* are the reader's to tick/,
      name,
    )
  assert.throws(() => tickStep(STEPS, '#faster-tests', true), /a heading, not a step/)
  assert.throws(() => tickStep(':::timeline\n- Plain\n:::\n', '#step:plain', true), /no box to tick/)
})

test('the ticked steps a change takes off: by title, so one moved is not lost', () => {
  assert.deepEqual(
    ticksLost(STEPS, removeBlock(STEPS, '#step:baseline').source).map(b => b.id),
    ['step:baseline'],
  )
  assert.deepEqual(ticksLost(STEPS, removeBlock(STEPS, '#step:the-chat-tests').source), [])
  assert.deepEqual(
    ticksLost(STEPS, moveBlock(STEPS, '#step:baseline', { where: 'after', anchor: '#step:the-slowest-15' })),
    [],
  )
  // the whole timeline gone: every ticked step with it
  assert.deepEqual(
    ticksLost(STEPS, '').map(b => b.id),
    ['step:baseline', 'step:the-form-tests'],
  )
})

test('workpad tick and remove on steps: ticked, unticked, a form refused, a ticked step kept unless --drop-answers', async () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, STEPS)
    const tick = p.run(['tick', 'plan', '#step:sleeps'])
    assert.equal(tick.status, 0, tick.stderr)
    assert.match(tick.stdout, /ticked #step:sleeps in/)
    assert.equal(fs.readFileSync(p.file, 'utf8'), STEPS.replace('- [ ] Sleeps', '- [x] Sleeps'))
    const untick = p.run(['tick', 'plan', '#step:sleeps', '--untick'])
    assert.equal(untick.status, 0, untick.stderr)
    assert.match(untick.stdout, /unticked #step:sleeps in/)
    assert.equal(fs.readFileSync(p.file, 'utf8'), STEPS)

    const choice = p.run(['tick', 'plan', 'pino'])
    assert.equal(choice.status, 1)
    assert.match(choice.stderr, /pino is a choice in the form #form:logger: .*the reader's to tick/)
    assert.equal(fs.readFileSync(p.file, 'utf8'), STEPS)

    const refused = p.run(['remove', 'plan', '#step:baseline'])
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /takes the ticked step #step:baseline off plan[\s\S]*Nothing was written[\s\S]*--drop-answers/)
    assert.equal(fs.readFileSync(p.file, 'utf8'), STEPS)
    const dry = p.run(['remove', 'plan', '#step:baseline', '--dry-run'])
    assert.match(dry.stdout, /refused as it stands: it takes the ticked step #step:baseline off/)
    const open = p.run(['remove', 'plan', '#step:the-chat-tests'])
    assert.equal(open.status, 0, open.stderr)
    const dropped = p.run(['remove', 'plan', '#step:baseline', '--drop-answers'])
    assert.equal(dropped.status, 0, dropped.stderr)
    assert.ok(!fs.readFileSync(p.file, 'utf8').includes('Baseline'))

    const help = p.run(['tick', '--help'])
    assert.match(help.stdout, /tick <page\|file> <anchor> \[--untick\]/)
    assert.match(p.run(['help']).stdout, /\btick\b.*a step of a timeline/)
  } finally {
    await p.close()
  }
})
