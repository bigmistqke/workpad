import { test } from 'node:test'
import assert from 'node:assert/strict'
import iframe, { HEIGHT_SCRIPT, safeSrc, sketchDocument, workpadRefs } from './index.ts'
import { rootRule, themeCss } from '../../src/pages/theme.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'
import { keptDocument } from '../../src/pages/sandbox.ts'

test('iframe: a src is a web URL or a path, never a script', () => {
  for (const ok of [
    'http://localhost:5173',
    'https://example.com/x',
    '//cdn.example.com',
    'demo.html',
    '/demo.html',
    'sub/a.html?x=1#y',
  ])
    assert.ok(safeSrc(ok), ok)
  for (const bad of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<b>x</b>',
    'file:///etc/passwd',
    'vbscript:x',
  ])
    assert.ok(!safeSrc(bad), bad)
})

test("iframe: a height written is the frame's; without one it fits what it shows; max-height caps it", async () => {
  const frame = async (source: string) => /<div class="wp-iframe-frame[^>]*>/.exec((await render(source)).html)![0]
  assert.match(await frame('::iframe{src="a.html" height=600}\n'), /data-wp-fills style="height: 600px"/)
  assert.match(await frame('::iframe{src="a.html" height=70vh}\n'), /style="height: 70vh"/)
  for (const none of ['', ' height=auto', ' height="100%; background: red"'])
    assert.match(await frame(`::iframe{src="a.html"${none}}\n`), /data-wp-fills data-wp-fit>/, none)
  assert.match(await frame('::iframe{src="a.html" max-height=100vh}\n'), /data-wp-fit style="max-height: 100vh"/)
  assert.match(await frame('::iframe{src="a.html" height=300 max-height=50vh}\n'), /style="height: 300px; max-height: 50vh"/)
  // composed: the window around it takes the height, the frame fills it
  assert.match(await frame('::iframe{src="a.html" height=300 compose=window}\n'), /data-wp-fills data-wp-fit>/)
  // a sketch is composed in a window unless it says compose=""; one that fits says its height
  assert.match(await frame(':::iframe{height=300}\n<p>x</p>\n:::\n'), /data-wp-fit>/)
  assert.match(await frame(':::iframe{height=300 compose=""}\n<p>x</p>\n:::\n'), /style="height: 300px"/)
  assert.ok(sketch((await render(':::iframe\n<p>x</p>\n:::\n')).html).endsWith(`\n${HEIGHT_SCRIPT}`))
  assert.doesNotMatch(sketch((await render(':::iframe{height=300 compose=""}\n<p>x</p>\n:::\n')).html), /<script>/)
})

// ---- a sketch: `:::iframe` around HTML ----

const blocks = iframe().blocks as Record<string, { html: (ctx: any) => unknown; attrs?: string[] }>
const resolve = (name: string) =>
  blocks[name]
    ? ({
        name,
        code: false,
        fences: false,
        alerts: false,
        attrs: blocks[name].attrs ?? null,
        props: null,
        html: blocks[name].html,
        open: null,
        client: null,
        style: null,
        source: 'test',
      } as any)
    : null
const render = (source: string, workpadUrl?: (name: string) => string | null) =>
  renderMarkdown(source, { page: 'p', file: '', resolve, workpadUrl })

/**
 * The document of the first sketch's frame, as the server serves it at the frame's address, less
 * the `<base>` put first in it (the page's folder: `/` for page `p`).
 */
function sketch(out: string): string {
  const m = /<iframe src="\/_\/sandbox\/([0-9a-f]+)\.html" sandbox="([^"]*)" title="([^"]*)"><\/iframe>/.exec(out)
  assert.ok(m, `a sketch's frame in ${out}`)
  const doc = keptDocument(m[1]!)
  assert.ok(doc != null, 'kept, to be served')
  return doc.replace('<base href="/">', '')
}

test('iframe: a sketch is the HTML in the container as written, at an address of its own, sandboxed without the origin', async () => {
  const body = `<div class="dock" title='a "quoted" & <b>'>\n\n  <p>10:30 &amp; *not markdown*</p>\n\n</div>\n<script>document.title = "x < y"</script>`
  const { html, problems } = await render(`:::iframe[Chat dock]{height=300}\n${body}\n:::\n`)
  assert.deepEqual(problems, [])
  const doc = sketch(html)
  assert.ok(doc.includes(body), 'the HTML exactly as written: not read as markdown')
  assert.doesNotMatch(html, /srcdoc/, "not in the page, whose policy runs no inline script")
  assert.match(html, /sandbox="allow-scripts allow-popups allow-forms"/)
  assert.doesNotMatch(html, /allow-same-origin/)
  assert.match(html, /title="Chat dock"/)
  assert.match(html, /data-wp-sketch/)
})

test("iframe: a sketch's relative addresses resolve from its page's folder, as in the page", async () => {
  const at = async (page: string) => {
    const { html } = await renderMarkdown(':::iframe{height=300 compose=""}\n<img src="shot.png">\n:::\n', { page, file: '', resolve })
    return keptDocument(/\/_\/sandbox\/([0-9a-f]+)\.html/.exec(html)![1]!)!
  }
  assert.equal(await at('p'), '<!doctype html><base href="/"><meta charset="utf-8">\n<img src="shot.png">')
  assert.ok((await at('design/a b')).includes('<base href="/design/">'))
  assert.ok((await at('-/docs/guide.md')).includes('<base href="/-/docs/">'))
})

test('iframe: a fragment gets a doctype and its charset, and nothing else; a whole document stays as written', async () => {
  // (with a height of its own: one without ends with the script that says its height)
  const doc = sketch((await render(':::iframe{height=300 compose=""}\n<button popovertarget="m">Menu</button>\n:::\n')).html)
  assert.equal(doc, '<!doctype html><meta charset="utf-8">\n<button popovertarget="m">Menu</button>')
  const whole = '<!-- a sketch -->\n<!DOCTYPE html>\n<html lang="en"><head></head><body>x</body></html>'
  assert.equal(sketch((await render(`:::iframe{height=300 compose=""}\n${whole}\n:::\n`)).html), whole)
  assert.equal(sketchDocument('<html><body>y</body></html>'), '<html><body>y</body></html>')
})

test("iframe: @workpad/ in an href or src points at workpad's file, the project's base included", async () => {
  const body = `<link rel="stylesheet" href="@workpad/theme.css">\n<link rel=stylesheet href='@workpad/base.css?v=1'>\n<img alt="x" src=@workpad/theme.css>`
  // under a server of the root's base, as render.ts hands it on
  const { html, problems } = await render(`:::iframe\n${body}\n:::\n`, name =>
    ['theme.css', 'base.css'].includes(name) ? `/rg/develop/_/${name}` : null,
  )
  assert.deepEqual(problems, [])
  const doc = sketch(html)
  assert.ok(doc.includes('<link rel="stylesheet" href="/rg/develop/_/theme.css">'), doc)
  assert.ok(
    doc.includes(`<link rel=stylesheet href='/rg/develop/_/base.css?v=1'>`),
    'single quotes kept, and what follows the name',
  )
  assert.ok(doc.includes('<img alt="x" src="/rg/develop/_/theme.css">'), 'a bare value, quoted')
  // a server of its own: /_/
  assert.ok(
    sketch((await render(`:::iframe\n<link href="@workpad/theme.css">\n:::\n`)).html).includes('href="/_/theme.css"'),
  )
})

test('iframe: only attributes of tags are rewritten, never text', () => {
  const url = (name: string) => `/_/${name}`
  const text = `<p>Link @workpad/theme.css with href="@workpad/theme.css".</p>`
  assert.equal(workpadRefs(text, url), text, 'text that mentions one')
  const other = `<a title='href="@workpad/theme.css"' data-src="@workpad/theme.css" href="x">`
  assert.equal(workpadRefs(other, url), other, 'in another attribute, or one only named like src')
  assert.equal(
    workpadRefs('<A HREF = "@workpad/base.css">', url),
    '<A HREF = "/_/base.css">',
    'any case, spaces around =',
  )
  assert.equal(
    workpadRefs('<p>a < b and <br/><script src="@workpad/theme.css"></script>', url),
    '<p>a < b and <br/><script src="/_/theme.css"></script>',
  )
  // no backtracking: a long tag that never closes is quick
  const started = Date.now()
  workpadRefs('<' + 'a'.repeat(5000) + ' b'.repeat(5000), url)
  assert.ok(Date.now() - started < 500)
})

test('iframe: workpad check flags an @workpad/ file workpad has not, and leaves it as written', async () => {
  const { html, problems } = await render(':::iframe\n<link rel="stylesheet" href="@workpad/theme.cs">\n:::\n')
  assert.deepEqual(problems, [
    '`@workpad/theme.cs` in `:::iframe`: workpad has no such file, only `@workpad/theme.css` and `@workpad/base.css`',
  ])
  assert.ok(sketch(html).includes('href="@workpad/theme.cs"'))
})

test("iframe: theme.css is base.css's variables, light and dark, and the page on html and body", () => {
  const css = themeCss()
  assert.ok(css.startsWith(':root{color-scheme:light dark}\n:root {'))
  for (const v of [
    '--bg',
    '--surface',
    '--text',
    '--muted',
    '--border',
    '--accent',
    '--accent-text',
    '--code-bg',
    '--serif',
    '--sans',
    '--mono',
    '--radius-sm',
    '--shadow-pop',
  ])
    assert.ok(css.includes(`${v}:`), v)
  assert.match(css, /--bg: light-dark\(/)
  assert.match(css, /html,body\{margin:0;background:var\(--bg\);color:var\(--text\);font:[^}]*var\(--sans\)\}/)
  assert.doesNotMatch(css, /\/\*/, 'no comments')
  assert.equal(css.match(/color-scheme/g)?.length, 1, "base.css's own color-scheme left out")
})

test("iframe: a sketch in a list item loses the item's indent; a line of colons in it needs more colons outside", async () => {
  const doc = sketch((await render('- a\n\n  :::iframe\n  <p>one</p>\n\n  <p>two</p>\n  :::\n')).html)
  assert.ok(doc.includes('\n<p>one</p>\n\n<p>two</p>\n'), doc)
  const four = sketch((await render('::::iframe\n<pre>\n:::\n</pre>\n::::\n')).html)
  assert.ok(four.includes('<pre>\n:::\n</pre>'), 'a ::: line inside a ::::iframe is its content')
})

test("iframe: workpad check reads a sketch's attributes; ::iframe{src} stays a page", async () => {
  let out = await render(':::iframe[A]{height=600 compose=window wide title="T"}\n<p>x</p>\n:::\n')
  assert.deepEqual(out.problems, [])
  out = await render(':::iframe{height=600 colour=red}\n<p>x</p>\n:::\n')
  assert.deepEqual(out.problems, ["`:::iframe` doesn't read `colour`: it does nothing there"])
  out = await render(':::iframe{src="demo.html"}\n<p>x</p>\n:::\n')
  assert.equal(out.problems.length, 1)
  assert.match(out.problems[0]!, /src/)
  out = await render('::iframe{src="demo.html" height=200}\n')
  assert.match(out.html, /<iframe src="demo.html" title="demo.html" loading="lazy"/)
  assert.doesNotMatch(out.html, /srcdoc|sandbox/)
})

test('iframe: a sketch is in a window unless it says otherwise', async () => {
  const composers = new Map([
    ['window', ({ children }: { children: unknown }) => `<section class="win">${children}</section>`],
  ])
  const out = (source: string) =>
    renderMarkdown(source, { page: 'p', file: '', resolve, composers: composers as any }).then(r => r.html)
  assert.match(
    await out(':::iframe[A]\n<p>x</p>\n:::\n'),
    /^<section class="win"><div class="wp-iframe-frame" data-wp-sketch/,
  )
  assert.doesNotMatch(await out(':::iframe{compose=""}\n<p>x</p>\n:::\n'), /class="win"/, 'compose="": no window')
  assert.doesNotMatch(await out('::iframe{src="demo.html"}\n'), /class="win"/, 'a page at an address: as before')
})

test("iframe: the theme rule is base.css's :root, on one line, without comments", () => {
  assert.equal(
    rootRule(
      '/* x */\n:root {\n  color-scheme: light dark;\n  --a: 1; /* y */\n  --b: 2;\n}\n:root[data-theme] {\n}\n',
    ),
    ':root {--a: 1;--b: 2;}',
  )
})

test('iframe: `wide` makes the frame wider than the text column; in a window, the window reads it', async () => {
  const bare = await render('::iframe[A]{src="a.html" wide}\n')
  assert.match(bare.html, /class="wp-iframe-frame wp-wide"/)
  assert.doesNotMatch((await render('::iframe[A]{src="a.html"}\n')).html, /wp-wide/)
})
