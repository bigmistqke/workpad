import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatNames, formNames, renderMarkdown, parseAttrs, slug } from './markdown.ts'

test('a code fence inside a container keeps its ::: lines, and the container stays open around it', async () => {
  const fences: string[] = []
  const code = {
    name: 'code',
    html: (ctx: { text: string }) => {
      fences.push(ctx.text)
      return `<pre>${ctx.text}</pre>`
    },
  } as any
  const md = ':::details[Example]\n```md\n:::callout\nhi\n:::\n```\n:::\n\nAfter.\n'
  const { html } = await renderMarkdown(md, {
    page: 'p',
    file: '',
    resolve: name =>
      name === 'details'
        ? ({ name, html: async (ctx: any) => `<details>${await ctx.toHtml(ctx.children)}</details>` } as any)
        : null,
    code,
  })
  assert.deepEqual(fences, [':::callout\nhi\n:::'], "the fence's text as written")
  assert.match(
    html,
    /^<details><pre>:::callout\nhi\n:::<\/pre><\/details>\n<p>After.<\/p>$/,
    'After. is outside the container',
  )
})

test('a form shown in a fence inside a container asks nothing; one after it does', () => {
  assert.deepEqual(
    formNames(':::details\n````md\n:::form{name=example}\n:::\n````\n:::\n\n:::form{name=real}\n:::\n'),
    ['real'],
  )
})

test("a page's chats: every form's, and the chat blocks, not one in a fence", () => {
  assert.deepEqual(
    chatNames(
      ':::form{name=pick}\n:::\n\n:::chat{name=notes}\n:::\n\n:::chat\n:::\n\n::chat{name=bare}\n\n```md\n:::chat{name=example}\n:::\n```\n',
    ),
    ['pick', 'notes', 'chat', 'bare'],
  )
})

test('blocks that share a stylesheet link it once', async () => {
  const style = '/p/public/form.css'
  const block = (name: string) =>
    ({
      name,
      code: false,
      fences: false,
      props: null,
      html: () => '<i></i>',
      client: null,
      style,
      source: 'form',
    }) as any
  const { styles } = await renderMarkdown(':::one\n:::\n\n:::two\n:::\n', {
    page: 'p',
    file: '',
    resolve: name => block(name),
  })
  assert.deepEqual(styles, [style])
})

test('parseAttrs: a fence attributes, in braces too; an unquoted value ends at the closing brace', () => {
  assert.deepEqual(parseAttrs('cols=3 open title="a b"'), { cols: '3', open: '', title: 'a b' })
  assert.deepEqual(parseAttrs('{compose=window}'), { compose: 'window' })
  assert.deepEqual(parseAttrs('{compose=lightbox,window title="A b"}'), { compose: 'lightbox,window', title: 'A b' })
})

test('items: a heading at the shallowest level, or a ---, starts one; content with neither is one', async () => {
  let got: any[] = []
  const block = (name: string) =>
    ({
      name,
      code: false,
      fences: false,
      props: null,
      html: async (ctx: any) => {
        got = (await ctx.items()).map((i: any) => [i.text, i.key, i.html.replace(/\s+/g, ' ').trim()])
        return '<i></i>'
      },
      open: null,
      client: null,
      style: null,
      source: 'test',
    }) as any
  const items = async (body: string) => {
    await renderMarkdown(`:::list\n${body}\n:::\n`, { page: 'p', file: '', resolve: block })
    return got
  }
  assert.deepEqual(
    await items('Before.\n\n### One\nA.\n\n#### Deeper\nStill one.\n\n### Two\nB.\n\n---\n\nAfter a rule.'),
    [
      [null, '1', '<p>Before.</p>'],
      ['One', 'one', '<p>A.</p> <h4 id="deeper">Deeper</h4> <p>Still one.</p>'],
      ['Two', 'two', '<p>B.</p>'],
      [null, '4', '<p>After a rule.</p>'],
    ],
    'what comes before the first heading is an untitled item; deeper headings stay inside',
  )
  assert.deepEqual(await items('One.\n\n---\n\nTwo.\n\nStill two.'), [
    [null, '1', '<p>One.</p>'],
    [null, '2', '<p>Two.</p> <p>Still two.</p>'],
  ])
  assert.deepEqual(
    await items('Just this.\n\nAnd this.'),
    [[null, '1', '<p>Just this.</p> <p>And this.</p>']],
    'neither: one item',
  )
  assert.deepEqual(
    (await items('### Same\na\n\n---\n\n### Same\nb')).map(i => i[1]),
    ['same', 'same-2'],
    'a --- right before a heading starts no empty item; keys stay apart',
  )
})

test("slug: a heading's anchor as a forge makes it; a repeat numbered", () => {
  const taken = new Map<string, number>()
  assert.equal(slug('Heading anchors', taken), 'heading-anchors')
  assert.equal(slug('What’s next? (v2.0)', taken), 'whats-next-v20')
  assert.equal(slug('Ünïcode  stays', taken), 'ünïcode--stays')
  assert.equal(slug('Heading anchors', taken), 'heading-anchors-1')
  assert.equal(slug('Heading anchors', taken), 'heading-anchors-2')
  assert.equal(slug('heading-anchors-1', taken), 'heading-anchors-1-1')
})

test("a page's headings get anchors, inside a container too; a message's do not", async () => {
  const opts = { page: 'p', file: '/x/p.md', resolve: () => null }
  const { html } = await renderMarkdown('# Top\n\n## Tables\n\n## Tables\n\n## wb main\n', opts)
  assert.match(html, /<h1 id="top">Top<\/h1>/)
  assert.match(html, /<h2 id="tables">Tables<\/h2>\n<h2 id="tables-1">Tables<\/h2>/)
  assert.match(html, /<h2>wb main<\/h2>/, "the page's own ids stay its own")
  const message = await renderMarkdown('## Tables\n', { ...opts, message: true })
  assert.match(message.html, /<h2>Tables<\/h2>/)
})

test('a block asks for its id: <type>:<name>; a written name repeated gets none, a derived one is numbered', async () => {
  const ids: (string | null)[] = []
  const block = {
    name: 'probe',
    html: (ctx: any) => {
      ids.push(ctx.anchor(ctx.attrs.type, ctx.attrs.name, { numbered: 'numbered' in ctx.attrs }))
      return ''
    },
  }
  const resolve = (name: string) => (name === 'probe' ? (block as any) : null)
  await renderMarkdown(
    [
      '::probe{type=form name=pick}',
      '::probe{type=form name=pick}',
      '::probe{type=chat name=pick}',
      '::probe{type=tab name=intro numbered}',
      '::probe{type=tab name=intro numbered}',
    ].join('\n\n'),
    { page: 'p', file: '/x/p.md', resolve },
  )
  assert.deepEqual(ids, ['form:pick', null, 'chat:pick', 'tab:intro', 'tab:intro-1'])
})

test("chatNames: a form's chat, unless the form leaves it out (chat=false)", () => {
  assert.deepEqual(
    chatNames(':::form{name=ask}\n:radio[A]{name=x}\n:::\n\n:::form{name=go chat=false}\n:button[Start]\n:::\n'),
    ['ask'],
  )
})
