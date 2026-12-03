import { test } from 'node:test'
import assert from 'node:assert/strict'
import iframe, { height, rootRule, safeSrc, sketchDocument } from './index.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'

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

test('iframe: a height in pixels or a CSS length, else the default', () => {
  assert.equal(height('600'), '600px')
  assert.equal(height('70vh'), '70vh')
  assert.equal(height('20rem'), '20rem')
  assert.equal(height(undefined), '480px')
  assert.equal(height('100%; background: red'), '480px')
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
const render = (source: string) => renderMarkdown(source, { page: 'p', file: '', resolve })

/** The srcdoc of the first frame, unescaped as the browser reads the attribute. */
function srcdoc(out: string): string {
  const m = /<iframe srcdoc="([^"]*)" sandbox="([^"]*)" title="([^"]*)"><\/iframe>/.exec(out)
  assert.ok(m, `a sketch's frame in ${out}`)
  return m[1]!
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

test('iframe: a sketch is the HTML in the container as written, escaped into srcdoc, sandboxed without the origin', async () => {
  const body = `<div class="dock" title='a "quoted" & <b>'>\n\n  <p>10:30 &amp; *not markdown*</p>\n\n</div>\n<script>document.title = "x < y"</script>`
  const { html, problems } = await render(`:::iframe[Chat dock]{height=300}\n${body}\n:::\n`)
  assert.deepEqual(problems, [])
  assert.doesNotMatch(html.split('srcdoc="')[1]!.split('" sandbox')[0]!, /[<>"]/, 'nothing in the attribute unescaped')
  const doc = srcdoc(html)
  assert.ok(doc.includes(body), 'the HTML exactly as written: not read as markdown')
  assert.match(html, /sandbox="allow-scripts allow-popups allow-forms"/)
  assert.doesNotMatch(html, /allow-same-origin/)
  assert.match(html, /title="Chat dock"/)
  assert.match(html, /style="height: 300px"/)
  assert.match(html, /data-wp-sketch/)
})

test('iframe: a fragment goes in a document of its own, the theme before it', async () => {
  const doc = srcdoc((await render(':::iframe\n<button popovertarget="m">Menu</button>\n:::\n')).html)
  assert.match(
    doc,
    /^<!doctype html><html><head><meta charset="utf-8"><style data-wp-theme>:root\{color-scheme:light dark\}:root \{/,
  )
  assert.match(doc, /<\/style><\/head><body><button popovertarget="m">Menu<\/button><\/body><\/html>$/)
  // the page's variables, as base.css has them, each for both themes
  for (const v of [
    '--bg',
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
    assert.ok(doc.includes(`${v}:`), v)
  assert.match(doc, /--bg: light-dark\(/)
  assert.match(doc, /html,body\{margin:0;background:var\(--bg\);color:var\(--text\)/)
  assert.doesNotMatch(doc, /\/\*/, 'no comments')
})

test('iframe: a whole document gets the theme first in its head, so its own styles win', async () => {
  const whole =
    '<!DOCTYPE html>\n<html lang="en">\n<head><style>body{background:red}</style></head>\n<body>x</body>\n</html>'
  let doc = srcdoc((await render(`:::iframe\n${whole}\n:::\n`)).html)
  assert.ok(doc.startsWith('<!DOCTYPE html>\n<html lang="en">\n<head><style data-wp-theme>'))
  assert.ok(doc.indexOf('data-wp-theme') < doc.indexOf('background:red'))
  assert.ok(doc.endsWith('<body>x</body>\n</html>'))
  doc = srcdoc((await render(':::iframe\n<html><body>y</body></html>\n:::\n')).html)
  assert.ok(doc.startsWith('<html><head><style data-wp-theme>'), 'no head: one made for it')
  assert.equal(sketchDocument('<!doctype html><p>z</p>').indexOf('<style data-wp-theme>'), '<!doctype html>'.length)
})

test("iframe: a sketch in a list item loses the item's indent; a line of colons in it needs more colons outside", async () => {
  const doc = srcdoc((await render('- a\n\n  :::iframe\n  <p>one</p>\n\n  <p>two</p>\n  :::\n')).html)
  assert.ok(doc.includes('<body><p>one</p>\n\n<p>two</p></body>'), doc)
  const four = srcdoc((await render('::::iframe\n<pre>\n:::\n</pre>\n::::\n')).html)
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
  const composers = new Map([['window', ({ children }: { children: unknown }) => `<section class="win">${children}</section>`]])
  const out = (source: string) =>
    renderMarkdown(source, { page: 'p', file: '', resolve, composers: composers as any }).then(r => r.html)
  assert.match(await out(':::iframe[A]\n<p>x</p>\n:::\n'), /^<section class="win"><div class="wp-iframe-frame" data-wp-sketch/)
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
