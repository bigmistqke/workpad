// Selectors on a page: `workpad get`, `set` and `remove` over many blocks at once, one write, all or
// nothing, and `--dry-run` showing what would change without writing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findBlock, getBlock, selectBlocks, setBlocks } from './set.ts'
import { appendEvent } from './events.ts'
import { run as workpad } from './cli.ts'

const FORMS = `# Plan

:::form{name=start-docker}
:radio[a]{name=pick} :button[Start it]
:::

:::form{name=start-mr parked}
:button[Start it]
:::

:::form{name=other}
:button[Stop]
:::

:::chat{name=notes}
Talk.
:::
`

// every write of a page's plan.md, counted by the project folder it is in (the commands run in this
// process, as the command host runs them, so what a process's preload counted is counted here)
const writes = new Map<string, number>()
let running = false // the test's own writes of the page are not the command's
const realWrite = fs.writeFileSync
fs.writeFileSync = ((f: fs.PathOrFileDescriptor, ...rest: any[]) => {
  if (running)
    for (const dir of writes.keys())
      if (String(f).startsWith(dir) && String(f).endsWith('plan.md')) writes.set(dir, writes.get(dir)! + 1)
  return (realWrite as any)(f, ...rest)
}) as typeof fs.writeFileSync

const sink = () => {
  const chunks: Buffer[] = []
  const stream = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(Buffer.from(chunk))
      done()
    },
  })
  return { stream, text: () => Buffer.concat(chunks).toString('utf8') }
}

/** A project in a temporary folder; `run` is the command line in it, `written` the writes of plan.md so far. */
function project() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-select-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-select-home-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_AGENT: 'tester' }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  const file = path.join(dir, '.workpad', 'pages', 'plan.md')
  writes.set(dir, 0)
  const run = async (args: string[], input?: string) => {
    const [stdout, stderr] = [sink(), sink()]
    running = true
    const status = await workpad(args, {
      cwd: dir,
      env,
      stdin: input,
      stdout: stdout.stream,
      stderr: stderr.stream,
    }).finally(() => (running = false))
    return { status, stdout: stdout.text(), stderr: stderr.text() }
  }
  const written = () => writes.get(dir)!
  const close = () => {
    writes.delete(dir)
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(home, { recursive: true, force: true })
  }
  return { dir, run, written, close, file }
}

test('selectBlocks: a type, attributes, and what a bare word means', () => {
  const names = (t: string) => selectBlocks(FORMS, t).blocks.map(b => b.id)
  assert.deepEqual(names('form'), ['form:start-docker', 'form:start-mr', 'form:other'])
  assert.deepEqual(names('form[name^=start-]'), ['form:start-docker', 'form:start-mr'])
  assert.deepEqual(names('form[parked]'), ['form:start-mr'])
  assert.deepEqual(names('[name$=r]'), ['form:start-docker', 'form:start-mr', 'form:other'])
  assert.deepEqual(names('form[name^=start-][parked]'), ['form:start-mr'])
  assert.deepEqual(names('heading'), ['plan'])
  assert.deepEqual(names('chat'), ['chat:notes'])
  // an anchor and a bare name are as they were: one block, not many
  assert.deepEqual(selectBlocks(FORMS, '#form:other'), { blocks: [findBlock(FORMS, 'form:other')], many: false })
  assert.equal(selectBlocks(FORMS, 'other').many, false)
  assert.throws(
    () => selectBlocks(FORMS, 'form[name=nope]'),
    /no block on the page fits "form\[name=nope\]"[\s\S]*#form:other/,
  )
  assert.throws(() => selectBlocks(FORMS, 'form[name'), /can't read the selector/)
  assert.throws(() => selectBlocks(FORMS, 'nope'), /no block #nope on the page/)
  assert.deepEqual(selectBlocks(FORMS, 'form[parked]').blocks[0].attrs, { name: 'start-mr', parked: '' })
})

test('set --replace over many blocks: skips counted, one write, a block with the text twice refuses all', async () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, FORMS)
    const done = await p.run([
      'set',
      'plan',
      'form[name^=start-]',
      '--replace',
      ':button[Start it]',
      ':button[Start it] :button[Drop it]',
    ])
    assert.equal(done.status, 0, done.stderr)
    assert.match(done.stdout, /changed 2 of 2 forms \(0 without the text\) in /)
    assert.equal(p.written(), 1, 'one write for two blocks')
    assert.equal(
      fs.readFileSync(p.file, 'utf8'),
      FORMS.replaceAll(':button[Start it]', ':button[Start it] :button[Drop it]'),
    )

    // all forms: one lacks the text, is left alone and counted, and the exit is 0
    const some = await p.run(['set', 'plan', 'form', '--replace', ':button[Drop it]', ':button[Drop it]!'])
    assert.equal(some.status, 0, some.stderr)
    assert.match(some.stdout, /changed 2 of 3 forms \(1 without the text\)/)
    assert.equal(p.written(), 2)

    // one anchor: the text missing is still exit 1
    const one = await p.run(['set', 'plan', '#form:other', '--replace', 'nowhere', 'x'])
    assert.equal(one.status, 1)
    assert.match(one.stderr, /#form:other has the text to replace nowhere/)

    // a block with the text twice: nothing is written, though others would change
    const before = fs.readFileSync(p.file, 'utf8')
    const count = p.written()
    const twice = await p.run(['set', 'plan', 'form', '--replace', ':button', ':radio'])
    assert.equal(twice.status, 1)
    assert.match(twice.stderr, /#form:start-docker has the text to replace 2 times[\s\S]*Nothing was written/)
    assert.equal(fs.readFileSync(p.file, 'utf8'), before)
    assert.equal(p.written(), count)

    // a selector that doesn't parse is an error that shows the forms
    const bad = await p.run(['set', 'plan', 'form[name^', '--replace', 'a', 'b'])
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /accepted forms:/)
  } finally {
    p.close()
  }
})

test('set --file over many blocks needs --all; get prints each match; --dry-run writes nothing', async () => {
  const p = project()
  try {
    fs.writeFileSync(p.file, FORMS)
    const got = await p.run(['get', 'plan', 'form[name^=start-]'])
    assert.equal(got.status, 0, got.stderr)
    assert.equal(got.stdout, `${getBlock(FORMS, 'form:start-docker')}\n\n${getBlock(FORMS, 'form:start-mr')}\n`)

    const refused = await p.run(['set', 'plan', 'form[name^=start-]', '--file', '-'], 'Decided.\n')
    assert.equal(refused.status, 1)
    assert.match(
      refused.stderr,
      /fits 2 blocks[\s\S]*#form:start-docker {2}form[\s\S]*#form:start-mr {2}form[\s\S]*Nothing was written[\s\S]*--all/,
    )
    assert.equal(fs.readFileSync(p.file, 'utf8'), FORMS)

    // a dry run: a diff for each changed block under its anchor, a summary, and the file as it was
    const dry = await p.run(['set', 'plan', 'form[name^=start-]', '--file', '-', '--all', '--dry-run'], 'Decided.\n')
    assert.equal(dry.status, 0, dry.stderr)
    assert.match(
      dry.stdout,
      /--- #form:start-docker\n\+\+\+ #form:start-docker\n@@[\s\S]*\+Decided\.[\s\S]*--- #form:start-mr/,
    )
    assert.match(dry.stdout, /would replace 2 forms in .*; nothing was written/)
    const dryReplace = await p.run(['set', 'plan', 'form', '--replace', 'Stop', 'Go', '--dry-run'])
    assert.match(
      dryReplace.stdout,
      /--- #form:other[\s\S]*-:button\[Stop\][\s\S]*\+:button\[Go\][\s\S]*would change 1 of 3 forms \(2 without the text\)/,
    )
    assert.equal(fs.readFileSync(p.file, 'utf8'), FORMS)
    assert.equal(p.written(), 0)

    const all = await p.run(['set', 'plan', 'form[name^=start-]', '--file', '-', '--all'], 'Decided.\n')
    assert.equal(all.status, 0, all.stderr)
    assert.match(all.stdout, /replaced 2 forms in /)
    assert.equal(
      fs.readFileSync(p.file, 'utf8'),
      setBlocks(FORMS, selectBlocks(FORMS, 'form[name^=start-]').blocks, 'Decided.').source,
    )
    assert.equal((fs.readFileSync(p.file, 'utf8').match(/^Decided\.$/gm) ?? []).length, 2)
    assert.equal(p.written(), 1)

    // a selector with one match needs no --all
    const single = await p.run(['set', 'plan', 'form[name=other]', '--file', '-'], 'Only.\n')
    assert.equal(single.status, 0, single.stderr)
    assert.match(single.stdout, /replaced 1 form in /)
  } finally {
    p.close()
  }
})

test('remove over many blocks: one write, answers judged for the set, a dry run writes nothing', async () => {
  const p = project()
  const log = path.join(p.dir, '.workpad', 'events.ndjson')
  try {
    fs.writeFileSync(p.file, FORMS)
    appendEvent(log, { page: 'plan', type: 'start-mr', data: { x: 'a' } })
    appendEvent(log, { page: 'plan', type: 'start-docker', data: { x: 'b' } })
    appendEvent(log, { page: 'plan', type: 'start-docker', data: { x: 'c' } })

    const dry = await p.run(['remove', 'plan', 'form[name^=start-]', '--dry-run'])
    assert.equal(dry.status, 0, dry.stderr)
    assert.match(dry.stdout, /--- #form:start-docker[\s\S]*--- #form:start-mr/)
    assert.match(
      dry.stdout,
      /would remove 2 forms from .*the log holds what was said in the form start-docker \(2 answers\), the form start-mr \(1 answer\), so it needs --drop-answers or --keep-answers; nothing was written/,
    )
    assert.equal(fs.readFileSync(p.file, 'utf8'), FORMS)
    assert.equal(p.written(), 0)

    const refused = await p.run(['remove', 'plan', 'form[name^=start-]'])
    assert.equal(refused.status, 1)
    assert.match(
      refused.stderr,
      /the form start-docker \(2 answers\), the form start-mr \(1 answer\)[\s\S]*Nothing was written/,
    )
    assert.equal(fs.readFileSync(p.file, 'utf8'), FORMS)

    // the form nobody answered goes with the others; the flag covers the set
    const kept = await p.run(['remove', 'plan', 'form', '--keep-answers'])
    assert.equal(kept.status, 0, kept.stderr)
    assert.match(kept.stdout, /removed 3 forms from .*kept what the log holds/)
    assert.equal(fs.readFileSync(p.file, 'utf8'), '# Plan\n\n:::chat{name=notes}\nTalk.\n:::\n')
    assert.equal(p.written(), 1)
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 3)

    // the last block of the page goes without a stray blank line
    fs.writeFileSync(p.file, FORMS)
    const chats = await p.run(['remove', 'plan', 'chat'])
    assert.equal(chats.status, 0, chats.stderr)
    assert.equal(fs.readFileSync(p.file, 'utf8'), FORMS.slice(0, FORMS.indexOf(':::chat')).replace(/\n+$/, '\n'))
    const none = await p.run(['remove', 'plan', 'form[name=nope]'])
    assert.equal(none.status, 1)
    assert.match(none.stderr, /no block on the page fits/)
  } finally {
    p.close()
  }
})
