// `::tasklist{id=…}`: a leaf block that says where a task list shows on its page. Its anchor is
// `#tasklist:<id>`; its island (block.ts) draws the task list in the browser. `workpad check` reads it
// as a block it knows, and flags it written inline, as a container, or without a good id. And
// `workpad task new` without a page says how to make one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CommandContext } from '../../src/define.ts'
import { anchorsOf } from '../../src/anchors.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'
import task from './index.ts'

const blocks = (task().blocks ?? {}) as Record<string, any>
const resolve = (name: string) =>
  blocks[name]
    ? ({
        name,
        code: false,
        fences: false,
        alerts: false,
        attrs: blocks[name].attrs ?? null,
        props: blocks[name].props ?? null,
        html: blocks[name].html,
        open: null,
        client: blocks[name].client ?? null,
        style: null,
        quiet: !!blocks[name].quiet,
        source: 'task',
      } as any)
    : null
const render = (source: string) => renderMarkdown(source, { page: 'goldens', file: '', resolve })

test('tasklist: a leaf block, anchored #tasklist:<id>, holding the island that draws the task list', async () => {
  const { html, problems, islands } = await render('# Goldens\n\n::tasklist{id=faster}\n\nThen the release.\n')
  assert.deepEqual(problems, [])
  assert.match(html, /<section class="wp-tasklist" data-task="faster" id="tasklist:faster">/)
  const list = Object.values(islands) as { block: string; client: string; props: unknown }[]
  assert.equal(list.length, 1)
  assert.equal(list[0]!.block, 'tasklist-view')
  assert.equal(list[0]!.client, 'block.js')
  assert.deepEqual(list[0]!.props, { id: 'faster' })
  // quiet: what it shows changes with the log, not the page's text
  assert.match(html, /data-wp-island="[^"]+"[^>]*data-wp-quiet/)
  // `workpad anchors` lists it
  assert.deepEqual(
    anchorsOf(html).filter(a => a.kind === 'tasklist'),
    [{ id: 'tasklist:faster', kind: 'tasklist', label: 'faster' }],
  )
  // nothing of the task list is in the page's text: the block is the same whatever the log holds
  assert.doesNotMatch(html, /faster tests|task:plan/i)
})

test('tasklist: a second block of the same id has no anchor of its own, and says so', async () => {
  const { html } = await render('::tasklist{id=faster}\n\n::tasklist{id=faster}\n')
  assert.equal(html.match(/id="tasklist:faster"/g)?.length, 1)
  assert.match(html, /another tasklist on this page is named "faster" already/)
})

test('tasklist: workpad check knows it; inline, a container, no id or a bad one are flagged', async () => {
  // known: no "no block" problem, and it reads no attribute but its id
  assert.deepEqual((await render('::tasklist{id=faster}\n')).problems, [])
  assert.deepEqual((await render('::tasklist{id=faster colour=red}\n')).problems, [
    "`::tasklist` doesn't read `colour`: it does nothing there",
  ])
  const inline = await render('The work :tasklist{id=faster} runs.\n')
  assert.deepEqual(inline.problems, ['`:tasklist` is a block, on a line of its own: `::tasklist{id=<id>}`'])
  assert.doesNotMatch(inline.html, /wp-tasklist/)
  const container = await render(':::tasklist{id=faster}\n- [ ] One\n:::\n')
  assert.match(container.problems.join('\n'), /`:::tasklist` holds nothing: its steps are events/)
  assert.deepEqual((await render('::tasklist\n')).problems, [
    '`::tasklist` needs the id of its task list: `::tasklist{id=<id>}`',
  ])
  assert.deepEqual((await render('::tasklist{id="a b"}\n')).problems, [
    '`::tasklist`: task list id "a b": letters, digits, - and _',
  ])
})

/** A project folder with a page `goldens`. */
function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-tasklist-'))
  const wp = path.join(dir, '.workpad')
  fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
  fs.writeFileSync(path.join(wp, 'pages', 'goldens.md'), '# Goldens\n')
  return { dir, wp, file: path.join(wp, 'events.ndjson') }
}

const taskNew = async (p: ReturnType<typeof tempProject>, args: string[]) => {
  await task().commands!.new!.run({
    options: { file: '-' },
    positionals: args,
    rest: [],
    project: { name: 'test', dir: p.dir, wp: p.wp },
    eventsFile: p.file,
    agent: 'agent-1',
    page: (s: string) => s,
  } as unknown as CommandContext)
}

test('task new: without a page it fails, and says how to make one: workpad new, then the block', async () => {
  const p = tempProject()
  await assert.rejects(
    taskNew(p, ['faster']),
    (err: Error) =>
      err.message.includes('a task list needs a page to show on: make one with `workpad new <topic>`') &&
      err.message.includes('put `::tasklist{id=faster}` in it'),
  )
  await assert.rejects(
    taskNew(p, ['nowhere', 'faster']),
    (err: Error) =>
      err.message.startsWith('no page nowhere; a task list needs a page') &&
      err.message.includes('`::tasklist{id=faster}`'),
  )
  assert.equal(fs.existsSync(p.file), false, 'nothing written')
})
