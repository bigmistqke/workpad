// `workpad docs`: the menu, a line per block under what an agent wants to do; a block's or a
// plugin's name prints that plugin's docs, a topic's the core's topic; --all prints them all.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { project } from './project.ts'

test('docs: the menu by what an agent wants to do, a block by its name, everything with --all', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n' } })
  t.after(() => proj.close())

  const menu = proj.cli('docs')
  // the four groups, in order, each block under its own, though one plugin brings image and window
  const heads = ['Ask:', 'Show:', 'Arrange:', 'Mark:'].map(h => menu.indexOf(`\n${h}`))
  assert.ok(heads.every(i => i > 0), 'every group is there')
  assert.deepEqual(heads, heads.toSorted((a, b) => a - b), 'in order')
  const under = (block: string) => {
    const at = menu.search(new RegExp(`\\n  ${block} +\\S`))
    assert.ok(at > 0, `${block} is on the menu`)
    return ['Ask', 'Show', 'Arrange', 'Mark'][heads.filter(h => h < at).length - 1]
  }
  assert.equal(under('form'), 'Ask')
  assert.equal(under('image'), 'Show')
  assert.equal(under('window'), 'Arrange')
  assert.equal(under('tabs'), 'Arrange')
  assert.equal(under('columns'), 'Arrange')
  assert.equal(under('badge'), 'Mark')
  // a form's inputs are in its docs, not on the menu; no plugin's docs either
  assert.doesNotMatch(menu, /\n {2}radio /)
  assert.doesNotMatch(menu, /# Plugin:/)
  assert.match(menu, /Plugins with nothing on the menu: .*\btoc\b/)
  assert.ok(menu.split('\n').length < 60, 'short enough to read whole')

  // a block by its name: the plugin that brings it; a plugin by its own
  assert.match(proj.cli('docs', 'image'), /^<!-- plugin: window -->/)
  assert.match(proj.cli('docs', 'form'), /^<!-- plugin: form -->/)
  const unknown = proj.run(['docs', 'tabz'])
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /no topic, block or plugin named "tabz"/)

  // a topic of the core's, named on the menu, read without asking the server
  assert.match(menu, /workpad docs <topic>, the topics .*\blisten\b/)
  for (const topic of ['agents', 'browser', 'listen', 'review', 'status'])
    assert.match(proj.cli('docs', topic), /^# /, `${topic} is a topic`)

  // everything
  const all = proj.cli('docs', '--all')
  assert.match(all, /\n {2}form +questions/)
  for (const plugin of ['form', 'window', 'tabs', 'toc']) assert.match(all, new RegExp(`# Plugin: ${plugin}\\n`))
  assert.match(all, /<!-- topic: listen -->\n# Listening for answers/)
})
