// `workpad append` and `workpad edit` taking an event's data from a file or standard input, and a
// chat reply's markdown as its text, so none of it passes through the shell's quoting.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hostRun } from '../test/host-run.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'


/** A project in a temporary folder, and the command line run in it. */
function project() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-append-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-append-home-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_AGENT: 'tester' }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  const run = (args: string[], input?: string) =>
    hostRun(args, dir, env, input)
  const close = () => {
    // a chat message is checked as it renders, by the project's server, which the first one starts
    try {
      process.kill(JSON.parse(fs.readFileSync(path.join(dir, '.workpad', 'server.json'), 'utf8')).pid)
    } catch {
      /* none started */
    }
    // the server may still write as it stops: retry while the folder fills again
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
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
    const fromFile = p.run(['append', '--pad', 'plan', '--type', 'chat:message', '--file', json])
    assert.equal(fromFile.status, 0, fromFile.stderr)
    // only its id comes back: the agent just wrote the rest
    assert.match(fromFile.stdout, /^appended [\w-]+\n$/)
    assert.deepEqual(p.logged(fromFile.stdout).data, { chat: 'page', text })

    const fromStdin = p.run(
      ['append', '--pad', 'plan', '--type', 'chat:message', '--file', '-'],
      JSON.stringify({ chat: 'page', text }),
    )
    assert.equal(fromStdin.status, 0, fromStdin.stderr)
    assert.deepEqual(p.logged(fromStdin.stdout).data, { chat: 'page', text })

    const md = path.join(p.dir, 'reply.md')
    fs.writeFileSync(md, text)
    const textFile = p.run([
      'append',
      '--pad',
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
      ['append', '--pad', 'plan', '--type', 'chat:message', '--data', '{"chat":"page"}', '--text-file', '-'],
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

    const both = p.run(['append', '--pad', 'plan', '--type', 'x', '--data', '{}', '--file', json])
    assert.equal(both.status, 1)
    assert.match(both.stderr, /--data or --file, not both/)
    const bad = p.run(['append', '--pad', 'plan', '--type', 'x', '--file', md])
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
        ['append', '--pad', 'plan', '--type', 'chat:message', '--data', JSON.stringify({ chat }), '--text-file', '-', ...rest],
        'Pino it is.\n',
      )

    // bare: the form whose chat it is in, recorded with the message that settled it
    const bare = p.run(
      ['append', '--pad', 'plan', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--settles', '--text-file', '-'],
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

test("a form in an agent's reply in a comment's thread: a question of the page in `workpad status`, settled by a reply with --settles", () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, '# Plan\n\nUse pino for the logs.\n')
    // the reader's comment and its thread's birth, as the page writes them (plugins/comments)
    const line = (e: Record<string, unknown>) => JSON.stringify({ action: null, ...e }) + '\n'
    fs.writeFileSync(
      path.join(p.dir, '.workpad', 'events.ndjson'),
      line({ id: 'c1', ts: '2026-01-01T00:00:00Z', page: 'plan', type: 'comments:new', data: { quote: 'pino', text: 'why pino?' } }) +
        line({ id: 'b1', ts: '2026-01-01T00:00:00Z', page: 'plan', type: 'chat:new', data: { chat: 'comment-c1', source: 'comments', about: 'c1' } }),
    )
    const say = (text: string, ...rest: string[]) =>
      p.run(['append', '--pad', 'plan', '--type', 'chat:message', '--data', '{"chat":"comment-c1"}', '--text-file', '-', ...rest], text)
    const asked = say(':::form{name=logger}\n:radio[Pino]{name=x} :radio[Winston]{name=x}\n:::\n')
    assert.equal(asked.status, 0, asked.stdout + asked.stderr)

    const status = p.run(['status', 'plan'])
    assert.equal(status.status, 0, status.stderr)
    assert.match(status.stdout, /comment-c1\/logger/, status.stdout)

    const settled = say('Pino it is.\n', '--settles', 'comment-c1/logger')
    assert.equal(settled.status, 0, settled.stdout + settled.stderr)
    assert.match(settled.stdout, /\nsettled comment-c1\/logger\n$/)
  } finally {
    p.close()
  }
})

// a sequence message with a `;` in it, which mermaid can't parse: the reader would see its error
const BROKEN = '```mermaid\nsequenceDiagram\n  A->>B: one; two\n```\n'
const DRAWN = '```mermaid\nsequenceDiagram\n  A->>B: one, two\n```\n'

test('workpad append: a chat message with problems is refused, printed, and nothing appended, in a comment\'s thread too', () => {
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
        .filter(e => e.type === 'chat:message')
    const send = (type: string, data: object, text: string) =>
      p.run(['append', '--pad', 'plan', '--type', type, '--data', JSON.stringify(data), '--text-file', '-'], text)

    const broken = send('chat:message', { chat: 'page' }, `${BROKEN}\nSee [the steps](#steps) and [this](#nowhere).\n`)
    assert.equal(broken.status, 1, broken.stdout + broken.stderr)
    assert.match(broken.stdout, /^plan: the message in page\n {2}mermaid: Parse error/)
    assert.match(broken.stdout, /\n {2}a link to `#nowhere`, which plan doesn't have/)
    assert.doesNotMatch(broken.stdout, /`#steps`,/, 'a place the page has is no problem')
    assert.match(broken.stderr, /the message has problems; nothing was appended/)
    assert.equal(said().length, 0)

    const good = send('chat:message', { chat: 'page' }, `${DRAWN}\nSee [the steps](#steps).\n`)
    // a placeholder written as it is, `<id>` bare in the text: no problem, appended as written
    const placeholder = send('chat:message', { chat: 'page' }, 'Run workpad thread <id> to see it.\n')
    assert.equal(placeholder.status, 0, placeholder.stdout + placeholder.stderr)
    assert.equal(good.status, 0, good.stdout + good.stderr)
    assert.match(good.stdout, /^appended [\w-]+\n$/)
    assert.equal(said().length, 2)
    assert.equal(said()[1].data.text, 'Run workpad thread <id> to see it.')

    // a reply in a comment's thread: a message in its chat, checked as any
    const reply = send('chat:message', { chat: 'comment-c1' }, 'Done, see [this](#nowhere).\n')
    assert.equal(reply.status, 1, reply.stdout + reply.stderr)
    assert.match(reply.stdout, /^plan: the message in comment-c1\n {2}a link to `#nowhere`, which plan doesn't have/)
    assert.equal(said().length, 2)
    const fixed = send('chat:message', { chat: 'comment-c1' }, 'Done, see [the steps](#steps).\n')
    assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr)
    assert.equal(said().length, 3)
  } finally {
    p.close()
  }
})

test("workpad edit: a message's new text with problems is refused, the message left as it was", () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, '# Plan\n')
    const sent = p.run(
      ['append', '--pad', 'plan', '--type', 'chat:message', '--data', '{"chat":"page"}', '--text-file', '-'],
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

test('workpad append --quiet: a chat message flagged quiet, kept through an edit; not with --settles, nor on another type', () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, '# Plan\n\n:::form{name=logger}\n:radio[Yes]{name=x} :radio[No]{name=x}\n:::\n')
    const events = () =>
      fs
        .readFileSync(path.join(p.dir, '.workpad', 'events.ndjson'), 'utf8')
        .trim()
        .split('\n')
        .map(l => JSON.parse(l))
        .filter(e => e.type !== 'chat:new')
    const quiet = p.run(
      ['append', '--pad', 'plan', '--type', 'chat:message', '--data', '{"chat":"page"}', '--quiet', '--text-file', '-'],
      'Read src/a.ts\n',
    )
    assert.equal(quiet.status, 0, quiet.stderr)
    const appended = p.logged(quiet.stdout)
    assert.deepEqual(appended.data, { chat: 'page', text: 'Read src/a.ts', quiet: true })
    const edited = p.run(['edit', appended.id, '--text-file', '-'], 'Read src/a.ts and src/b.ts\n')
    assert.equal(edited.status, 0, edited.stderr)
    assert.deepEqual(p.logged(edited.stdout).data, { chat: 'page', text: 'Read src/a.ts and src/b.ts', quiet: true })

    const before = events().length
    const settles = p.run(
      ['append', '--pad', 'plan', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--quiet', '--settles', '--text-file', '-'],
      'Pino it is.\n',
    )
    assert.equal(settles.status, 1)
    assert.match(settles.stderr, /--quiet.*--settles|--settles.*quiet/)
    // the flag written in the data is the same flag
    const inData = p.run(
      ['append', '--pad', 'plan', '--type', 'chat:message', '--data', '{"chat":"logger","quiet":true}', '--settles', '--text-file', '-'],
      'Pino it is.\n',
    )
    assert.equal(inData.status, 1)
    const other = p.run(['append', '--pad', 'plan', '--type', 'comments:new', '--data', '{"text":"x","quote":"Plan"}', '--quiet'])
    assert.equal(other.status, 1)
    assert.match(other.stderr, /--quiet goes with a chat message/)
    assert.equal(events().length, before, 'nothing appended')
  } finally {
    p.close()
  }
})

test('--page and `workpad root` are gone: --pad and `workpad where` in their place, the old ones refused', () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, '# Plan\n')
    const old = p.run(['append', '--page', 'plan', '--type', 'note', '--data', '{}'])
    assert.equal(old.status, 1)
    assert.match(old.stderr, /Unknown option '--page'/)
    assert.equal(p.run(['status', '--page', 'plan']).status, 1)
    assert.equal(p.run(['status', '--pad', 'plan']).status, 0)

    const where = p.run(['where'])
    assert.equal(where.status, 0, where.stderr)
    assert.equal(where.stdout.trim(), path.join(p.dir, '.workpad', 'pages'))
    assert.notEqual(p.run(['root']).status, 0)
  } finally {
    p.close()
  }
})
