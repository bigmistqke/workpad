// A block's version: its anchor and a hash of its markdown, worked out from the page's source and
// put on its blocks as it renders: what is new to the reader is told by it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { versionsOf } from './set.ts'
import { renderMarkdown } from './pages/markdown.ts'

const page = `# Plan

Intro.

## Open questions

A paragraph.

:::form{name=logger}
Which logger?
:::

<!-- a note -->

- one
- two
`

test('versionsOf: each top-level block named by its own anchor, else its section, with a hash of its text', () => {
  const v = versionsOf(page)
  assert.equal(v.length, 7)
  const [title, intro, heading, para, form, comment, list] = v
  assert.match(title!, /^plan@[0-9a-f]{6}$/)
  assert.match(intro!, /^plan@/)
  assert.match(heading!, /^open-questions@/)
  assert.match(para!, /^open-questions@/)
  assert.match(form!, /^form:logger@/)
  assert.equal(comment, null, 'a comment shows nothing')
  assert.match(list!, /^open-questions@/)
  // an edit changes the version of that block only; moving one keeps it
  const edited = versionsOf(page.replace('A paragraph.', 'A changed paragraph.'))
  assert.deepEqual(
    v.map((x, i) => x === edited[i]),
    [true, true, true, false, true, true, true],
  )
  const moved = versionsOf(page.replace('Intro.\n\n', '').replace('A paragraph.', 'Intro.\n\nA paragraph.'))
  assert.notEqual(moved[1], intro, 'in another section it is another version: its anchor changed')
  assert.ok(versionsOf(page).every((x, i) => x === v[i]), 'the same text, the same versions')
})

test('renderMarkdown marks the first element of each top-level block with its version', async () => {
  const form = { name: 'form', html: () => '<form name="logger">x</form>' } as any
  const versions = versionsOf(page)
  const { html } = await renderMarkdown(page, { page: 'p', file: '', resolve: n => (n === 'form' ? form : null), versions })
  const marked = [...String(html).matchAll(/<(\w+)[^>]*data-wp-version="([^"]+)"/g)].map(m => [m[1], m[2]])
  assert.deepEqual(
    marked,
    versions.flatMap((v, i) => (v ? [[['h1', 'p', 'h2', 'p', 'form', '', 'ul'][i], v]] : [])),
  )
  // without versions, nothing is marked (a message, a plugin's blocks)
  const plain = await renderMarkdown(page, { page: 'p', file: '', resolve: n => (n === 'form' ? form : null) })
  assert.doesNotMatch(String(plain.html), /data-wp-version/)
})

test('versionsOf: HTML that opens no element of its own (the end of one opened before) has no version', async () => {
  const source = `# W\n\n<section id="notes">\n<div class="body">\n\n:::form{name=pick}\nWhich?\n:::\n\n</div>\n</section>\n\nAfter.\n`
  const versions = versionsOf(source)
  const [title, open, form, close, after] = versions
  assert.match(title!, /^w@/)
  assert.match(open!, /^w@/)
  assert.match(form!, /^form:pick@/)
  assert.equal(close, null, 'the closing tags: nothing to carry a version')
  assert.match(after!, /^w@/)
  // every version there is is on the page, for the reader to see it
  const pick = { name: 'form', html: () => '<form name="pick">x</form>' } as any
  const { html } = await renderMarkdown(source, { page: 'p', file: '', resolve: n => (n === 'form' ? pick : null), versions })
  const marked = [...String(html).matchAll(/data-wp-version="([^"]+)"/g)].map(m => m[1])
  assert.deepEqual(marked, versions.filter(Boolean))
})
