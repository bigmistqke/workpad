// `workpad check`: what is wrong on the pages, as they render, a line each under its page; exit 1
// when there is any, else a line saying so and exit 0. Every page, or those named.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { project } from './project.ts'

test('check: each problem under its page, a block error too; exit 1; a right page, exit 0', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      right: '# Right\n\n:::details[Why]\nBecause.\n:::\n',
      wrong: '# Wrong\n\n:::tabz\na\n:::\n\n```mermaid\nflowchart LR\n  A -->\n```\n',
      html: '# HTML\n\n<details><summary>Why</summary>\n\nBecause.\n\n</details>\n\nPress <kbd>Enter</kbd>.\n',
    },
  })
  t.after(() => proj.close())
  const all = proj.run(['check'])
  assert.equal(all.status, 1)
  assert.match(all.stdout, /^wrong\n {2}no block `:::tabz` here[^\n]*\n {2}mermaid: Parse error/m)
  assert.doesNotMatch(all.stdout, /^right$/m, 'a right page says nothing')
  // raw HTML shows as text: the directive to write instead, or that there is none
  assert.match(all.stdout, /^html\n {2}`<details>` is raw HTML and shows as text: write `:::details\[…\]` instead$/m)
  assert.match(all.stdout, /^ {2}`<kbd>` is raw HTML and shows as text: workpad has no block for it/m)
  const one = proj.run(['check', 'right'])
  assert.equal(one.status, 0)
  assert.equal(one.stdout.trim(), 'nothing wrong on right')
})

test('check: a chat nothing on the page shows any more, until it is back or pruned', { timeout: 60000 }, async t => {
  const FORM = ':::form{name=pick}\n:radio[A]{name=x}\n:::\n'
  const proj = await project({ pages: { q: `# Q\n\n${FORM}\n:::chat{name=notes}\n:::\n` } })
  t.after(() => proj.close())
  const say = (chat: string, text: string) =>
    proj.cli('append', '--page', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat, text }))
  say('pick', 'one')
  say('pick', 'two')
  say('notes', 'one')
  // the chat at the bottom of every page is on it too
  say('page', 'one')
  const shown = proj.run(['check', 'q'])
  assert.equal(shown.status, 0, shown.stdout)

  // the page rewritten without them
  proj.page('q', '# Q\n\nRewritten.\n')
  const gone = proj.run(['check', 'q'])
  assert.equal(gone.status, 1)
  assert.equal(
    gone.stdout,
    'q\n' +
      '  chat `pick` (2 messages) has no form or chat block on this page any more: restore the form, put `:::chat{name=pick}` where it belongs, or `workpad chat prune q pick` (`--gone` instead of the name: every such chat)\n' +
      '  chat `notes` (1 message) has no form or chat block on this page any more: restore the form, put `:::chat{name=notes}` where it belongs, or `workpad chat prune q notes` (`--gone` instead of the name: every such chat)\n',
  )

  // one back as a chat block, the other pruned: nothing wrong
  proj.page('q', '# Q\n\nRewritten.\n\n::chat{name=notes}\n')
  proj.cli('chat', 'prune', 'q', 'pick')
  const back = proj.run(['check', 'q'])
  assert.equal(back.status, 0, back.stdout)
})
