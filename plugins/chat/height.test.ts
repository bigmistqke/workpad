// A chat's `height`, with CSS's meanings: none (the glimpse), `auto`, `stretch`, or a length as
// every block reads one. The page's own chat, `page`, is `auto` when it is the page's last block,
// whether the chat plugin adds it (its `end`) or the page writes it there itself.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import chatPlugin, { chatHeight } from './index.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'

const plugin = chatPlugin()
const blocks = plugin.blocks as Record<string, any>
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
        source: 'chat',
      } as any)
    : null

/** The page rendered as the server does, what the chat plugin adds at its end included: each chat's height, by name, and the problems. */
async function heights(body: string) {
  const end = plugin.end!({ id: 'p', body, frontmatter: {} } as any)
  const source = end ? `${body.trimEnd()}\n\n${end}\n` : body
  const { islands, problems } = await renderMarkdown(source, { page: 'p', file: '', resolve })
  const out: Record<string, string | null> = {}
  for (const island of Object.values(islands)) {
    const props = island.props as { chat?: string; height?: string | null }
    if (island.block === 'chat-thread') out[props.chat!] = props.height ?? null
  }
  return { heights: out, problems }
}

test('chatHeight: auto, stretch, or a length; else none', () => {
  assert.equal(chatHeight('auto'), 'auto')
  assert.equal(chatHeight('stretch'), 'stretch')
  assert.equal(chatHeight('24rem'), '24rem')
  assert.equal(chatHeight('60vh'), '60vh')
  assert.equal(chatHeight('300'), '300px')
  assert.equal(chatHeight('fill'), undefined)
  assert.equal(chatHeight('100%'), undefined)
  assert.equal(chatHeight(undefined), undefined)
})

test('a chat says its height; without one it is the glimpse', async () => {
  const { heights: h, problems } = await heights(
    '# P\n\n::chat{name=a height=auto}\n\n::chat{name=b height=stretch}\n\n::chat{name=c height=24rem}\n\n::chat{name=d height=400}\n\n::chat{name=e}\n\nThe end.\n',
  )
  assert.deepEqual(
    { a: h.a, b: h.b, c: h.c, d: h.d, e: h.e },
    { a: 'auto', b: 'stretch', c: '24rem', d: '400px', e: null },
  )
  assert.deepEqual(problems, [])
})

test("the page's own chat the plugin adds at the end grows", async () => {
  const { heights: h } = await heights('# P\n\nSome text.\n')
  assert.equal(h.page, 'auto')
})

test("a page chat written as the page's last block grows, unless it says otherwise", async () => {
  assert.equal((await heights('# P\n\nText.\n\n::chat{name=page}\n')).heights.page, 'auto')
  assert.equal((await heights('# P\n\nText.\n\n:::chat[Talk]{name=page}\nAbove it.\n:::\n\n')).heights.page, 'auto')
  // what draws nothing after it: a comment, a link's definition
  assert.equal(
    (await heights('# P\n\n::chat{name=page}\n\n<!-- a note -->\n\n[a]: https://example.com\n')).heights.page,
    'auto',
  )
  // its own height wins
  assert.equal((await heights('# P\n\n::chat{name=page height=20rem}\n')).heights.page, '20rem')
})

test('a page chat elsewhere, another chat at the end, and a form chat keep the glimpse', async () => {
  assert.equal((await heights('# P\n\n::chat{name=page}\n\nText after it.\n')).heights.page, null)
  assert.equal((await heights('# P\n\nText.\n\n::chat{name=talk}\n')).heights.talk, null)
  // inside another block: not the page's last block
  assert.equal((await heights('# P\n\n:::details[More]\n::chat{name=page}\n:::\n')).heights.page, null)
})

test('expand and fill are gone: a height it cannot read, and the old words, are problems', async () => {
  const bad = await heights('# P\n\n::chat{name=a height=tall}\n\n::chat{name=b expand}\n\n::chat{name=c fill}\n')
  assert.deepEqual([bad.heights.a, bad.heights.b, bad.heights.c], [null, null, null])
  assert.equal(bad.problems.length, 3, bad.problems.join('\n'))
  assert.match(bad.problems.join('\n'), /height=tall/)
  assert.match(bad.problems.join('\n'), /doesn't read `expand`/)
  assert.match(bad.problems.join('\n'), /doesn't read `fill`/)
})
