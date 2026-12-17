import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatNames, formDetails, formNames, formsIn, headingTitle, pageAsks, renderMarkdown, parseAttrs, slug } from './markdown.ts'

test('a title as text: a badge leaves it, another inline directive keeps its label, spaces run together', () => {
  assert.deepEqual(headingTitle('workspace · rt/3111860b :badge[lost]{color=red}'), {
    text: 'workspace · rt/3111860b',
    badges: [{ label: 'lost', attrs: { color: 'red' } }],
  })
  assert.deepEqual(headingTitle('Plain'), { text: 'Plain', badges: [] })
  // a badge anywhere, more than one, in order; emphasis and code said as words
  assert.deepEqual(headingTitle('  :badge[new]  The *big*   `plan` :badge[blocked]{preset=x} '), {
    text: 'The big plan',
    badges: [
      { label: 'new', attrs: {} },
      { label: 'blocked', attrs: { preset: 'x' } },
    ],
  })
  // another directive: its label, its attributes not; without a label, as written
  assert.equal(headingTitle('Press :kbd[Enter]{size=big} to go').text, 'Press Enter to go')
  assert.equal(headingTitle('Standup at 19:59').text, 'Standup at 19:59')
  assert.equal(headingTitle('Due :when{date=2026-12-04} soon').text, 'Due soon')
  // only badges: no words
  assert.equal(headingTitle(':badge[lost]').text, '')
})

test("a page's title (the tab's) is its heading as text: no badge, the label of another directive", async () => {
  const badge = { name: 'badge', html: () => '<span class="wp-badge">x</span>' } as any
  const kbd = { name: 'kbd', html: (ctx: any) => `<kbd>${ctx.label}</kbd>` } as any
  const { title } = await renderMarkdown('# Deploy :kbd[now] :badge[lost]{color=red}\n\nText.\n', {
    page: 'p',
    file: '',
    resolve: name => (name === 'badge' ? badge : name === 'kbd' ? kbd : null),
  })
  assert.equal(title, 'Deploy now')
})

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

test("a page's asks, from one parse, are its form names, chats and form details", () => {
  const page =
    ':::form{name=pick}\nWhich one?\n:radio[A]{name=x}\n:::\n\n:::form{name=quiet chat=false parked}\n:button[Go]\n:::\n\n:::chat{name=notes}\n:::\n'
  assert.deepEqual(pageAsks(page), { questions: formNames(page), chats: chatNames(page), forms: formDetails(page) })
  assert.deepEqual(pageAsks(page).chats, ['pick', 'notes'])
  // a parked form is still one of its questions, marked so
  assert.deepEqual(
    pageAsks(page).forms.map(f => [f.name, f.parked]),
    [
      ['pick', false],
      ['quiet', true],
    ],
  )
})

test('a page or message asked about again is not parsed again', () => {
  // a status asks about every page and every agent message, again after the config reloads
  const page = ':::form{name=again}\n:button[Go]\n:::\n'
  assert.equal(pageAsks(page), pageAsks(page.slice()), 'the answer kept for the same text')
  assert.equal(formsIn(page), formsIn(page))
  assert.notEqual(pageAsks(page), pageAsks(page + '\n'), 'not for another')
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

test('items: each :::item is one, its label the title; headings in it are content; a form or a details is one as it is', async () => {
  let got: any[] = []
  const block = (name: string) =>
    ({
      name,
      code: false,
      fences: false,
      props: null,
      html: async (ctx: any) => {
        if (name === 'list') {
          got = (await ctx.items()).map((i: any) => [
            i.text,
            i.key,
            i.title,
            i.block,
            i.html.replace(/\s+/g, ' ').trim(),
          ])
          return '<i></i>'
        }
        if (ctx.kind === 'textDirective') return `<b>${ctx.labelText}</b>`
        return `<${name}>${ctx.label}|${await ctx.toHtml(ctx.children)}</${name}>`
      },
      open: null,
      client: null,
      style: null,
      source: 'test',
    }) as any
  const items = async (body: string) => {
    const { problems } = await renderMarkdown(`::::list\n${body}\n::::\n`, { page: 'p', file: '', resolve: block })
    return { items: got, problems }
  }
  const one = await items(
    ':::item[One]\nA.\n\n## Any level\nStill one.\n\n---\n\nAnd this.\n:::\n\n:::item\nUntitled.\n:::',
  )
  assert.deepEqual(one.items, [
    ['One', 'one', 'One', null, '<p>A.</p> <h2 id="any-level">Any level</h2> <p>Still one.</p> <hr> <p>And this.</p>'],
    [null, '2', null, null, '<p>Untitled.</p>'],
  ])
  assert.deepEqual(one.problems, [], 'only items: nothing wrong')

  const badge = await items(':::item[Parser :badge[done]]\nRewritten.\n:::')
  assert.equal(badge.items[0][0], 'Parser', 'a badge ending the label is not in its text, nor in its key')
  assert.equal(badge.items[0][1], 'parser')
  assert.equal(badge.items[0][2], '<span class="wp-title-end"><b>done</b></span>Parser', 'the badge sits at the title end')

  const marked = await items(':::item[:when[2026-11-30] The :badge[new] parser]\nB.\n:::')
  assert.deepEqual(marked.items[0].slice(0, 2), ['The parser', 'the-parser'], 'no inline block in it is in its text or key: its own words')

  const blocks = await items(':::form[Docs :badge[todo]]{name=docs}\nStart?\n:::\n\n:::details[More]\nHidden.\n:::')
  assert.deepEqual(
    blocks.items.map(i => [i[0], i[1], i[3]]),
    [
      ['Docs', 'docs', 'form'],
      ['More', 'more', 'details'],
    ],
    'a form and a details directly in the block are items as they are, titled by their labels',
  )
  assert.match(
    blocks.items[0][4],
    /^<form><span class="wp-title-end"><b>todo<\/b><\/span>Docs\|<p>Start\?<\/p><\/form>$/,
    'the item is the form itself, its label too',
  )

  const loose = await items('### Old heading\nText.\n\n---\n\n:::item[New]\nB.\n:::')
  assert.deepEqual(
    loose.items.map(i => [i[0], i[4]]),
    [
      [null, '<h3 id="old-heading">Old heading</h3> <p>Text.</p> <hr>'],
      ['New', '<p>B.</p>'],
    ],
    'what is outside an item shows as one untitled item: a heading or a --- starts none',
  )
  assert.equal(loose.problems.length, 1)
  assert.match(loose.problems[0], /`:::list` takes its items as `:::item\[Title\]` containers/)

  assert.deepEqual(
    (await items(':::item[Same]\na\n:::\n\n:::item[Same]\nb\n:::')).items.map(i => i[1]),
    ['same', 'same-2'],
    'keys stay apart',
  )

  const outside = await renderMarkdown(':::item[Alone]\nText.\n:::\n', {
    page: 'p',
    file: '',
    resolve: name => (name === 'item' ? null : block(name)),
  })
  assert.match(outside.html, /Text\./, 'an item outside a block that takes items shows its content')
  assert.match(outside.problems[0], /`:::item` is an item of a grid, tabs or a timeline, directly inside one/)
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
  const { html } = await renderMarkdown('# Top\n\n## Tables\n\n## Tables\n\n## wp main\n', opts)
  assert.match(html, /<h1 id="top">Top<\/h1>/)
  assert.match(html, /<h2 id="tables">Tables<\/h2>\n<h2 id="tables-1">Tables<\/h2>/)
  assert.match(html, /<h2>wp main<\/h2>/, "the page's own ids stay its own")
  const message = await renderMarkdown('## Tables\n', { ...opts, message: true })
  assert.match(message.html, /<h2>Tables<\/h2>/)
})

test("a heading's anchor is its own words: the inline blocks in it (a badge, a when) are left out", async () => {
  const mark = (name: string) => ({ name, html: (ctx: any) => `<span class="${name}">${ctx.labelText}</span>` })
  const blocks: Record<string, any> = { badge: mark('badge'), when: mark('when') }
  const opts = { page: 'p', file: '/x/p.md', resolve: (name: string) => blocks[name] ?? null }
  const ids = async (src: string) =>
    [...(await renderMarkdown(src, opts)).html.matchAll(/<h\d id="([^"]*)"/g)].map(m => m[1])
  assert.deepEqual(
    await ids(
      [
        '## Slice 4, the bucket :badge[done]',
        '## :when[2026-11-30] Release',
        '## :when[19:59] Parser :badge[waiting]',
        '## The :badge[new] parser',
        '## Meeting at 19:59',
        '## Slice 4, the bucket :badge[parked]',
      ].join('\n\n'),
    ),
    ['slice-4-the-bucket', 'release', 'parser', 'the-parser', 'meeting-at-1959', 'slice-4-the-bucket-1'],
  )
  // a heading of a badge alone has no words: no anchor
  assert.match((await renderMarkdown('## :badge[done]\n', opts)).html, /<h2>/)
  // a link to it by its words holds; one with the badge in it goes nowhere, and the page says so
  const { problems } = await renderMarkdown('## Parser :badge[done]\n\n[it](#parser), [it](#parser-done)\n', opts)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /a link to `#parser-done`, which this page doesn't have/)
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

test("chatNames: the chats written in a form are named in it; a bare one is the form's own", () => {
  assert.deepEqual(
    chatNames(
      ':::form{name=logger}\n**Which?**\n\n::chat{name=pick}\n\nMore.\n\n::chat\n:::\n\n:::form{name=go chat=false}\n::chat{name=why}\n:::\n\n::chat{name=notes}\n',
    ),
    ['logger', 'logger/pick', 'go/why', 'notes'],
  )
})

test("a block reports what is wrong with it as written: among the page's problems, once", async () => {
  const block = {
    name: 'probe',
    html: (ctx: any) => {
      ctx.problem(`\`:probe\` has no colour \`${ctx.attrs.color}\``)
      return '<span>probe</span>'
    },
  } as any
  const md = ':probe[a]{color=purple} and :probe[b]{color=purple}\n'
  const page = await renderMarkdown(md, { page: 'p', file: '', resolve: n => (n === 'probe' ? block : null) })
  assert.deepEqual(page.problems, ['`:probe` has no colour `purple`'], 'said once')
  assert.match(page.html, /<span>probe<\/span>/, 'the block still renders')
})

test("raw HTML shows as the text it is, on a page, in an agent's message and in a reader's: workpad's own blocks still render", async () => {
  const details = {
    name: 'details',
    html: async (ctx: any) => `<details><summary>${ctx.label}</summary>${await ctx.toHtml(ctx.children)}</details>`,
  } as any
  const resolve = (name: string) => (name === 'details' ? details : null)
  const src = [
    '<script>alert(1)</script>',
    '',
    'An image <img src=x onerror="alert(2)"> inline, a <b>bold</b> word.',
    '',
    '<details><summary>Raw</summary>',
    '',
    'Inside.',
    '',
    '</details>',
    '',
    '<!-- a note --><script>alert(3)</script>',
    '',
    ':::details[Folded]',
    'Content.',
    ':::',
    '',
  ].join('\n')
  for (const [where, opts] of [
    ['a page', { page: 'p', file: '', resolve }],
    ["an agent's message", { page: 'p', file: '', resolve, chat: { name: 'c', first: 1, prefix: 'm-' } }],
    ["a reader's message", { page: '', file: '', resolve, message: true }],
  ] as const) {
    const { html } = await renderMarkdown(src, opts as any)
    assert.doesNotMatch(html, /<script|<img|<b>|<!--|<details><summary>Raw/, `${where}: no raw tag gets through`)
    assert.match(html, /&#x3C;script>alert\(1\)&#x3C;\/script>/, `${where}: a script shows as written`)
    assert.match(html, /&#x3C;img src=x onerror="alert\(2\)">/, `${where}: an image's handler shows as written`)
    assert.match(html, /a &#x3C;b>bold&#x3C;\/b> word/, `${where}: inline tags show where they were written`)
    if (where !== "a reader's message")
      assert.match(html, /<details><summary>Folded<\/summary><p>Content.<\/p>\s*<\/details>/, `${where}: a block renders`)
  }
})

test('raw HTML on a page is a problem, naming the block or the markdown to write instead, or saying there is none', async () => {
  const { problems } = await renderMarkdown(
    [
      '<details><summary>More</summary>',
      '',
      'Body.',
      '',
      '</details>',
      '',
      'Press <kbd>Enter</kbd>, see <a href="x">x</a> and <img src="y.png">.',
      '',
      'The <id> in a path.',
      '',
      '<!-- a note -->',
      '',
      '<script>alert(1)</script>',
      '',
      '`<code>` and a fence are fine:',
      '',
      '```html',
      '<div>example</div>',
      '```',
      '',
    ].join('\n'),
    { page: 'p', file: '', resolve: () => null },
  )
  const about = (tag: string) => problems.filter(p => p.startsWith(`\`${tag}\``))
  assert.equal(about('<details>').length, 1, 'one problem per tag, its closing tag none of its own')
  assert.match(about('<details>')[0]!, /raw HTML and shows as text: write `:::details\[…\]` instead/)
  assert.match(about('<summary>')[0]!, /`:::details\[…\]`/)
  assert.match(about('<a>')[0]!, /`\[text\]\(address\)`/)
  assert.match(about('<img>')[0]!, /`::image\{src=…\}`/)
  assert.match(about('<kbd>')[0]!, /no block for it/)
  assert.match(about('<id>')[0]!, /no block for it.*`\\<`/)
  assert.match(about('<!--')[0]!, /comment/)
  assert.match(about('<script>')[0]!, /`:::iframe`/)
  assert.ok(!problems.some(p => /<code>|<div>/.test(p)), 'nothing in code')
  // a message has none: nobody there can fix it
  const message = await renderMarkdown('<kbd>x</kbd>', { page: '', file: '', resolve: () => null, message: true })
  assert.deepEqual(message.problems, [])
})

test('links and images go only to http(s), mailto and addresses on this server: any other shows as its text', async () => {
  const src = [
    '[web](https://example.com) [mail](mailto:a@b.c) [here](#top) [page](other.md) [root](/x) [up](../y)',
    '',
    '[js](javascript:alert(1)) [tab](java\tscript:alert(2)) [data](data:text/html,<b>x</b>) <javascript:alert(3)> [ref][r]',
    '',
    '![shot](shot.png) ![remote](https://example.com/a.png) ![bad](javascript:alert(4)) ![inline](data:image/svg+xml,<svg/>)',
    '',
    '[r]: vbscript:alert(5)',
    '',
  ].join('\n')
  for (const opts of [
    { page: 'p', file: '', resolve: () => null },
    { page: '', file: '', resolve: () => null, message: true },
  ]) {
    const { html } = await renderMarkdown(src, opts)
    for (const href of ['https://example.com', 'mailto:a@b.c', '#top', 'other.md', '/x', '../y'])
      assert.ok(html.includes(`href="${href}"`), `${href} is a link`)
    assert.doesNotMatch(html, /href="[^"]*(script|data):/i, 'no link to script or data')
    assert.doesNotMatch(html, /src="[^"]*(script|data):/i, 'no image from script or data')
    assert.match(html, /<img src="shot.png" alt="shot">/)
    assert.match(html, /<img src="https:\/\/example.com\/a.png" alt="remote">/)
    assert.match(html, /\bjs\b.*\btab\b.*\bdata\b.*javascript:alert\(3\).*\[ref\]\[r\]/s, 'each shows its text')
    assert.match(html, /\bbad\b.*\binline\b/, "an image shows its alt")
  }
})

test("raw HTML is named as a problem with the plugins' text links on, and is no text link", async () => {
  const links = [{ pattern: /#(\d+)/, href: (m: RegExpExecArray) => `https://x/issues/${m[1]}` }]
  const { html, problems } = await renderMarkdown('See #12 and <kbd title="#13">x</kbd>.\n', {
    page: 'p',
    file: '',
    resolve: () => null,
    textLinks: links as any,
  })
  assert.match(html, /<a href="https:\/\/x\/issues\/12">#12<\/a>/)
  assert.doesNotMatch(html, /issues\/13/)
  assert.equal(problems.filter(p => p.startsWith('`<kbd>`')).length, 1)
})
