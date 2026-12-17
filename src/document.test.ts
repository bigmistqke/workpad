// A page as the browser gets it, put together without a server: the plugins' parts and the document.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { pageDocument, pagePolicy, pluginParts, type SetUp } from './document.ts'
import { raw } from './html.ts'
import type { PageSource } from './define.ts'

const hook = (name: string, extra: Partial<SetUp> = {}): SetUp =>
  ({ name, table: [], plugin: { name }, ...extra }) as SetUp

const hooks = [
  hook('drawer', { slots: req => ({ bottom: `<aside>${req ? 'served' : 'built'}</aside>` }), client: '/p/drawer.js' }),
  hook('broken', { error: new Error('no setup') }),
  hook('throws', {
    slots: () => {
      throw new Error('oops')
    },
  }),
  hook('skipped', { slots: () => ({ head: '<meta name=skipped>' }), client: '/p/skipped.js' }),
]

test("pluginParts: each plugin's markup and module; one that fails is told, one left out is quiet", async () => {
  const failed: string[] = []
  const parts = await pluginParts(hooks, null, {
    asset: ref => `addr:${ref}`,
    leaveOut: new Set(['skipped']),
    failed: m => failed.push(m),
  })
  assert.deepEqual(
    parts.slots.bottom.map(x => [x.name, String(x.html)]),
    [['drawer', '<aside>built</aside>']],
  )
  assert.equal(parts.head.map(String).join(''), '', 'the skipped plugin adds nothing')
  assert.deepEqual(parts.clients, [{ name: 'drawer', client: 'addr:/p/drawer.js' }])
  assert.deepEqual(failed, ['plugin "broken" failed to start: no setup', 'plugin "throws" failed on this page: oops'])
})

test('pageDocument: the render, the parts and a handoff saying how the page is put out', () => {
  const page: PageSource = {
    kind: 'page',
    id: 'plan',
    file: '/p/plan.md',
    mtime: 1,
    source: '',
    body: '',
    frontmatter: { toc: true },
  }
  const doc = (live: boolean) =>
    pageDocument(
      page,
      { page: true, out: { html: '<h1>Plan</h1>', title: 'Plan' }, notices: ['a notice'] },
      { head: [], clients: [], handedOut: [], slots: { aside: [], bottom: [], overlay: [], corner: [] } },
      {
        live,
        base: live ? '/rg' : '',
        asset: ref => `addr:${ref}`,
        runtime: live ? '/rg/_/runtime.js' : '_/runtime.js',
        title: 'project',
        ...(live && { stamps: { code: 'c', style: 's' } }),
      },
    )
  const handoff = (html: string) =>
    JSON.parse(/<script type="application\/json" id="wp-page">([\s\S]*?)<\/script>/.exec(html)![1]!)
  const served = doc(true)
  assert.match(served, /<title>Plan<\/title>/)
  assert.match(served, /<pre class="wp-error" role="alert">a notice<\/pre>/)
  assert.match(served, /<script type="module" src="\/rg\/_\/runtime.js">/)
  // the page's own style is written as it is: a `>` stays a combinator, not `&gt;`
  assert.match(served, /\[data-wp-slot\]>\[data-plugin\]\{display:contents\}/)
  assert.doesNotMatch(/<style>([\s\S]*?)<\/style>/.exec(served)![1]!, /&gt;/)
  assert.deepEqual((({ live, base, frontmatter, stamps }) => ({ live, base, frontmatter, stamps }))(handoff(served)), {
    live: true,
    base: '/rg',
    frontmatter: { toc: true },
    stamps: { code: 'c', style: 's' },
  })
  const built = handoff(doc(false))
  assert.equal(built.live, false)
  assert.equal(built.stamps, undefined, 'a built page has nothing to compare with')
})

test("pluginParts: a plugin's slot markup, in its own element in each slot, in plugin order; head in <head>", async () => {
  const parts = await pluginParts(
    [
      hook('a', {
        slots: () => ({ head: '<meta name=a>', bottom: '<aside id=a-drawer></aside>', corner: '<b>a</b>' }),
      }),
      hook('b', { slots: () => ({ bottom: '<aside id=b-drawer></aside>' }) }),
    ],
    null,
    { asset: String, failed: () => {} },
  )
  const doc = pageDocument(
    { kind: 'page', id: 'p', file: '/p.md', mtime: 1, source: '', body: '', frontmatter: {} },
    { page: true, out: { html: '' }, notices: [] },
    parts,
    { live: true, base: '', asset: String, runtime: '/_/runtime.js', title: 'x' },
  )
  assert.match(doc, /<meta name=a>[\s\S]*<\/head>/)
  assert.match(
    doc,
    /<div data-wp-slot="bottom"><div data-plugin="a"><aside id=a-drawer><\/aside><\/div><div data-plugin="b"><aside id=b-drawer><\/aside><\/div><\/div>/,
  )
  assert.match(doc, /<div id="wp-corner" data-wp-slot="corner"><div data-plugin="a"><b>a<\/b><\/div><\/div>/)
  assert.match(doc, /<div data-wp-slot="aside"><\/div>/, 'a slot nobody filled is there, empty')
})

test("pagePolicy: scripts only from the server, and the inline ones workpad and its plugins put in the page's frame, by hash", () => {
  const sha = (text: string) => `'sha256-${crypto.createHash('sha256').update(text).digest('base64')}'`
  const policy = pagePolicy(
    {
      page: true,
      out: {
        html: '<main><script>alert("the page")</script></main>',
        head: '<script>theme()</script> <script type="module" src="/x.js"></script>',
      },
      notices: [],
    },
    {
      head: [raw('<script type="application/json">{}</script>')],
      clients: [],
      handedOut: [],
      slots: { aside: [], bottom: [{ name: 'drawer', html: raw('<aside></aside><script>\n  drawer()\n</script>') }], overlay: [], corner: [] },
    },
  )
  const directives = Object.fromEntries(policy.split(/;\s*/).map(d => [d.split(' ')[0], d.split(' ').slice(1)]))
  assert.deepEqual(directives['script-src'], ["'self'", sha('theme()'), sha('\n  drawer()\n')])
  assert.ok(!policy.includes(sha('alert("the page")')), "nothing of the page's content")
  assert.deepEqual(directives['object-src'], ["'none'"])
  assert.deepEqual(directives['base-uri'], ["'none'"])
  assert.deepEqual(directives['form-action'], ["'self'"])
  assert.deepEqual(directives['frame-ancestors'], ["'self'"])
})
