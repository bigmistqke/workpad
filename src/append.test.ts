// `workpad append` and `workpad edit` taking an event's data from a file or standard input, and a
// chat reply's markdown as its text, so none of it passes through the shell's quoting.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))

/** A project in a temporary folder, and the command line run in it. */
function project() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-append-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-append-home-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_AGENT: 'tester' }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  const run = (args: string[], input?: string) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env, input })
  const close = () => {
    // a chat message is checked as it renders, by the project's server, which the first one starts
    try {
      process.kill(JSON.parse(fs.readFileSync(path.join(dir, '.workpad', 'server.json'), 'utf8')).pid)
    } catch {
      /* none started */
    }
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(home, { recursive: true, force: true })
  }
  /** The event a command named by its id (`appended <id>`), as the log has it. */
  const logged = (stdout: string) => {
    const id = stdout.trim().split(' ').at(-1)
    const events = fs.readFileSync(path.join(dir, '.workpad', 'events.ndjson'), 'utf8').trim().split('\n')
    return events.map(l => JSON.parse(l)).find(e => e.id === id)
  }
  return { dir, run, close, logged, file: path.join(dir, '.workpad', 'pages', 'plan.md') }
}

test("workpad append: the data from a file or stdin, a chat reply's text from a file", () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, '# Plan\n')
    const text = 'It\'s `done` — "quoted", $HOME and a\nsecond line.\n'
    const json = path.join(p.dir, 'reply.json')
    fs.writeFileSync(json, JSON.stringify({ chat: 'page', text }))
    const fromFile = p.run(['append', '--page', 'plan', '--type', 'chat:message', '--file', json])
    assert.equal(fromFile.status, 0, fromFile.stderr)
    // only its id comes back: the agent just wrote the rest
    assert.match(fromFile.stdout, /^appended [\w-]+\n$/)
    assert.deepEqual(p.logged(fromFile.stdout).data, { chat: 'page', text })

    const fromStdin = p.run(
      ['append', '--page', 'plan', '--type', 'chat:message', '--file', '-'],
      JSON.stringify({ chat: 'page', text }),
    )
    assert.equal(fromStdin.status, 0, fromStdin.stderr)
    assert.deepEqual(p.logged(fromStdin.stdout).data, { chat: 'page', text })

    const md = path.join(p.dir, 'reply.md')
    fs.writeFileSync(md, text)
    const textFile = p.run([
      'append',
      '--page',
      'plan',
      '--type',
      'chat:message',
      '--data',
      '{"chat":"page"}',
      '--text-file',
      md,
    ])
    assert.equal(textFile.status, 0, textFile.stderr)
    assert.deepEqual(p.logged(textFile.stdout).data, { chat: 'page', text: text.trimEnd() })

    const textStdin = p.run(
      ['append', '--page', 'plan', '--type', 'chat:message', '--data', '{"chat":"page"}', '--text-file', '-'],
      text,
    )
    assert.equal(textStdin.status, 0, textStdin.stderr)
    const appended = p.logged(textStdin.stdout)
    assert.deepEqual(appended.data, { chat: 'page', text: text.trimEnd() })

    // edit takes it the same way
    const edited = p.run(['edit', appended.id, '--text-file', '-'], 'Reworked.\n')
    assert.equal(edited.status, 0, edited.stderr)
    assert.equal(edited.stdout, `edited ${appended.id}\n`)
    assert.deepEqual(p.logged(edited.stdout).data, { chat: 'page', text: 'Reworked.' })

    const both = p.run(['append', '--page', 'plan', '--type', 'x', '--data', '{}', '--file', json])
    assert.equal(both.status, 1)
    assert.match(both.stderr, /--data or --file, not both/)
    const bad = p.run(['append', '--page', 'plan', '--type', 'x', '--file', md])
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /must be JSON/)
  } finally {
    p.close()
  }
})

test('workpad append --settles: the reply settles its form, or the forms named; an unknown name appends nothing', () => {
  const p = project()
  try {
    const form = (name: string) => `:::form{name=${name}}\n:radio[Yes]{name=x} :radio[No]{name=x}\n:::\n`
    fs.writeFileSync(p.file, `# Plan\n\n${form('logger')}\n${form('storage')}\n${form('db')}`)
    // what was said and settled: not the chats' births, which the server writes as it renders
    const log = () =>
      fs
        .readFileSync(path.join(p.dir, '.workpad', 'events.ndjson'), 'utf8')
        .trim()
        .split('\n')
        .map(l => JSON.parse(l))
        .filter(e => e.type !== 'chat:new')
    const reply = (chat: string, ...rest: string[]) =>
      p.run(
        ['append', '--page', 'plan', '--type', 'chat:message', '--data', JSON.stringify({ chat }), '--text-file', '-', ...rest],
        'Pino it is.\n',
      )

    // bare: the form whose chat it is in, recorded with the message that settled it
    const bare = p.run(
      ['append', '--page', 'plan', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--settles', '--text-file', '-'],
      'Pino it is.\n',
    )
    assert.equal(bare.status, 0, bare.stderr)
    const [appended, settled] = bare.stdout.trim().split('\n')
    assert.match(appended!, /^appended [\w-]+$/)
    assert.equal(settled, 'settled logger')
    const id = appended!.split(' ')[1]
    const settle = log().findLast(e => e.type === 'workpad:settle')
    assert.deepEqual(settle.data, { forms: ['logger'], message: id })
    assert.equal(settle.from, 'cli')

    // named, from another chat: those forms
    const named = reply('page', '--settles', 'storage,db')
    assert.equal(named.status, 0, named.stderr)
    assert.match(named.stdout, /\nsettled storage, db\n$/)

    // bare in a chat that is no form's: refused, nothing appended
    const before = log().length
    const notForm = reply('page', '--settles')
    assert.equal(notForm.status, 1)
    assert.match(notForm.stderr, /page is no form's chat on plan/)
    // a name the page lacks: refused, listing the open forms, nothing appended
    fs.writeFileSync(p.file, `# Plan\n\n${form('logger')}\n${form('cache')}`)
    const unknown = reply('logger', '--settles', 'cache,nope')
    assert.equal(unknown.status, 1)
    assert.match(unknown.stderr, /no form nope on plan: open on plan are cache\. Nothing was appended\./)
    assert.equal(log().length, before)
  } finally {
    p.close()
  }
})

// a sequence message with a `;` in it, which mermaid can't parse: the reader would see its error
const BROKEN = '```mermaid\nsequenceDiagram\n  A->>B: one; two\n```\n'
const DRAWN = '```mermaid\nsequenceDiagram\n  A->>B: one, two\n```\n'

test('workpad append: a chat message or a reply with problems is refused, printed, and nothing appended', () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, '# Plan\n\n## Steps\n\nFirst.\n')
    const said = () =>
      fs
        .readFileSync(path.join(p.dir, '.workpad', 'events.ndjson'), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(l => JSON.parse(l))
        .filter(e => e.type === 'chat:message' || e.type === 'comments:reply')
    const send = (type: string, data: object, text: string) =>
      p.run(['append', '--page', 'plan', '--type', type, '--data', JSON.stringify(data), '--text-file', '-'], text)

    const broken = send('chat:message', { chat: 'page' }, `${BROKEN}\nSee [the steps](#steps) and [this](#nowhere).\n`)
    assert.equal(broken.status, 1, broken.stdout + broken.stderr)
    assert.match(broken.stdout, /^plan: the message in page\n {2}mermaid: Parse error/)
    assert.match(broken.stdout, /\n {2}a link to `#nowhere`, which plan doesn't have/)
    assert.doesNotMatch(broken.stdout, /`#steps`,/, 'a place the page has is no problem')
    assert.match(broken.stderr, /the message has problems; nothing was appended/)
    assert.equal(said().length, 0)

    const good = send('chat:message', { chat: 'page' }, `${DRAWN}\nSee [the steps](#steps).\n`)
    assert.equal(good.status, 0, good.stdout + good.stderr)
    assert.match(good.stdout, /^appended [\w-]+\n$/)
    assert.equal(said().length, 1)

    // a comment's reply: rendered as the reader's messages are, its links looked for on the page
    const reply = send('comments:reply', { replyTo: 'c1' }, 'Done, see [this](#nowhere).\n')
    assert.equal(reply.status, 1, reply.stdout + reply.stderr)
    assert.match(reply.stdout, /^plan: the reply to c1\n {2}a link to `#nowhere`, which plan doesn't have/)
    assert.equal(said().length, 1)
    const fixed = send('comments:reply', { replyTo: 'c1' }, 'Done, see [the steps](#steps).\n')
    assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr)
    assert.equal(said().length, 2)
  } finally {
    p.close()
  }
})

test("workpad edit: a message's new text with problems is refused, the message left as it was", () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, '# Plan\n')
    const sent = p.run(
      ['append', '--page', 'plan', '--type', 'chat:message', '--data', '{"chat":"page"}', '--text-file', '-'],
      DRAWN,
    )
    assert.equal(sent.status, 0, sent.stdout + sent.stderr)
    const id = p.logged(sent.stdout).id

    const broken = p.run(['edit', id, '--text-file', '-'], BROKEN)
    assert.equal(broken.status, 1, broken.stdout + broken.stderr)
    assert.match(broken.stdout, new RegExp(`^plan: the message ${id}\\n {2}mermaid: Parse error`))
    assert.match(broken.stderr, /the message has problems; it was left as it was/)
    assert.equal(p.logged(`appended ${id}`).data.text, DRAWN.trimEnd())

    const fixed = p.run(['edit', id, '--text-file', '-'], `${DRAWN}\nAnd more.\n`)
    assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr)
    assert.equal(p.logged(fixed.stdout).data.text, `${DRAWN}\nAnd more.`)
  } finally {
    p.close()
  }
})
