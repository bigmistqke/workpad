// `whiteboard check`: what is wrong on the pages, as they render, a line each under its page; exit 1
// when there is any, else a line saying so and exit 0. Every page, or those named.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { project } from './project.ts'

test('check: each problem under its page, a block error too; exit 1; a right page, exit 0', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      right: '# Right\n\n:::details[Why]\nBecause.\n:::\n',
      wrong: '# Wrong\n\n:::tabz\na\n:::\n\n```mermaid\nflowchart LR\n  A -->\n```\n',
    },
  })
  t.after(() => proj.close())
  const all = proj.run(['check'])
  assert.equal(all.status, 1)
  assert.match(all.stdout, /^wrong\n {2}no block `:::tabz` here[^\n]*\n {2}mermaid: Parse error/m)
  assert.doesNotMatch(all.stdout, /^right$/m, 'a right page says nothing')
  const one = proj.run(['check', 'right'])
  assert.equal(one.status, 0)
  assert.equal(one.stdout.trim(), 'nothing wrong on right')
})
