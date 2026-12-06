// `workpad set`: a page's block replaced by its anchor, the rest of the page byte for byte as it was.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { blocksOf, findBlock, getBlock, setBlock } from './set.ts'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))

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
    spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env, input })
  const close = () => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(home, { recursive: true, force: true })
  }
  return { dir, run, close, file: path.join(dir, '.workpad', 'pages', 'plan.md') }
}

test('workpad set: a form, a section and a chat replaced from a file or stdin; a missing name exits 1', () => {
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
    p.close()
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

test("workpad append --page: a page's path from the pages folder is that page; a page with no file is refused", () => {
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
    p.close()
  }
})
