import { test } from 'node:test'
import assert from 'node:assert/strict'
import timeline, { renderWhen, when } from './index.ts'
import badge from '../badge/index.ts'
import details from '../details/index.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'
import { anchorsOf } from '../../src/anchors.ts'
import { blocksOf } from '../../src/set.ts'

// the timeline's blocks and a badge, as the renderer resolves them
const blocks = { ...timeline().blocks, ...badge().blocks, ...details().blocks } as Record<string, { html: (ctx: any) => unknown }>
const resolve = (name: string) =>
  blocks[name]
    ? ({
        name,
        code: false,
        fences: false,
        alerts: false,
        attrs: null,
        props: null,
        html: blocks[name].html,
        open: null,
        client: null,
        style: null,
        source: 'test',
      } as any)
    : null
const render = (source: string) => renderMarkdown(source, { page: 'p', file: '', resolve })
const titles = (out: string) => [...out.matchAll(/<div class="wp-tl-title" data-wp-title>([\s\S]*?)<\/div>/g)].map(m => m[1])
const steps = (out: string) => out.match(/<li class="wp-tl-step"[^>]*>/g)?.length ?? 0

test('timeline: each :::item is a step, its label the title; one without a label is untitled', async () => {
  const { html, problems } = await render(':::timeline\n### Not an item\nText.\n:::\n')
  assert.equal(steps(html), 1, 'loose content is one untitled step')
  assert.equal(problems.length, 1, 'and a problem')

  const out = await render('::::timeline\n:::item[A]\na\n:::\n\n:::item\nb\n:::\n::::\n')
  assert.equal(steps(out.html), 2)
  assert.deepEqual(titles(out.html), ['A'])
  assert.deepEqual(out.problems, [])
})

test("timeline: headings in a step are its own, at any level; they start no step", async () => {
  const { html } = await render('::::timeline\n:::item[5a]\n## What it does\na\n\n### Detail\n:::\n::::\n')
  assert.equal(steps(html), 1)
  assert.match(html, /<div class="wp-tl-body"><h2 id="what-it-does">What it does<\/h2>/)
})

test('timeline: a :when in a label is when the step happened, out of its title; a badge ending it at its right', async () => {
  const { html } = await render('::::timeline\n:::item[:when[2026-11-21 10:43] Made a repro :badge[done]]\nText.\n:::\n::::\n')
  assert.match(html, /<time class="wp-tl-when">2026-11-21 10:43<\/time>/)
  const [title] = titles(html)
  assert.match(title, /^<span class="wp-title-end"><span class="wp-badge" data-badge="done" data-color="green" data-dot>done<\/span><\/span>/)
  assert.match(title, /Made a repro$/)
  assert.doesNotMatch(title, /wp-when/)
})

test('timeline: a timeline in a step is its sub steps', async () => {
  const { html } = await render(
    '::::::timeline\n:::::item[Outer]\n::::timeline\n:::item[Inner]\nx\n:::\n::::\n:::::\n::::::\n',
  )
  assert.equal(steps(html), 2)
  assert.deepEqual(titles(html), ['Outer', 'Inner'])
})

// a step's tag without its anchor (tested on its own below)
const stepTags = (out: string) =>
  [...out.matchAll(/<li class="wp-tl-step"[^>]*>/g)].map(m => m[0].replace(/ id="[^"]*"/, ''))

test("timeline: a list in it is its steps: an item's first line its title, the rest its body", async () => {
  const { html, problems } = await render(
    ':::timeline\n- Baseline\n  Time the suite on main.\n\n  425 s, 284 tests.\n- Sleeps :when[2026-12-07 18:40]\n\n  Replace fixed sleeps.\n- Untouched\n:::\n',
  )
  assert.deepEqual(problems, [])
  assert.equal(steps(html), 3)
  assert.deepEqual(titles(html), ['Baseline', 'Sleeps', 'Untouched'])
  assert.match(html, /<div class="wp-tl-body"><p>Time the suite on main.<\/p>\n<p>425 s, 284 tests.<\/p><\/div>/)
  assert.match(html, /<time class="wp-tl-when">2026-12-07 18:40<\/time>\s*<div class="wp-tl-title" data-wp-title>Sleeps<\/div>/)
  assert.match(html, /<div class="wp-tl-body"><p>Replace fixed sleeps.<\/p><\/div>/)
  // a plain list: no step is done or current
  assert.doesNotMatch(html, /data-done|aria-current/)
})

test('timeline: in a task list [x] fills the dot, and the first [ ] is the current step', async () => {
  const { html } = await render(':::timeline\n- [x] One\n- [x] Two\n- [ ] Three\n- [ ] Four\n- Plain\n:::\n')
  assert.deepEqual(titles(html), ['One', 'Two', 'Three', 'Four', 'Plain'])
  assert.deepEqual(stepTags(html), [
    '<li class="wp-tl-step" data-done>',
    '<li class="wp-tl-step" data-done>',
    '<li class="wp-tl-step" aria-current="step">',
    '<li class="wp-tl-step">',
    '<li class="wp-tl-step">',
  ])
  assert.doesNotMatch(html, /type="checkbox"/, 'no box: the dot says it')
})

test("timeline: a list in a list's item is its sub steps; a current one only under the current step", async () => {
  const { html } = await render(
    ':::timeline\n- [x] Done\n  - [x] a\n- [ ] Now\n  - [x] b\n  - [ ] c\n- [ ] Later\n  - [ ] d\n:::\n',
  )
  assert.deepEqual(titles(html), ['Done', 'a', 'Now', 'b', 'c', 'Later', 'd'])
  assert.equal((html.match(/<div class="wp-timeline">/g) ?? []).length, 4, 'a timeline for each list')
  assert.deepEqual(stepTags(html), [
    '<li class="wp-tl-step" data-done>',
    '<li class="wp-tl-step" data-done>',
    '<li class="wp-tl-step" aria-current="step">',
    '<li class="wp-tl-step" data-done>',
    '<li class="wp-tl-step" aria-current="step">',
    '<li class="wp-tl-step">',
    '<li class="wp-tl-step">',
  ])
})

test('timeline: a step body takes any markdown, a :::details too', async () => {
  const { html, problems } = await render(
    '::::timeline\n- [x] Setup\n\n  What it does.\n\n  :::details[How it went]\n  **Happened:** faster.\n  :::\n- [ ] Next\n::::\n',
  )
  assert.deepEqual(problems, [])
  assert.match(
    html,
    /<div class="wp-tl-body"><p>What it does.<\/p>\n<details[^>]*>\s*<summary>How it went<\/summary>\s*<div class="wp-details-body"><p><strong>Happened:<\/strong> faster.<\/p><\/div>/,
  )
})

test('timeline: a :when in a heading comes out of the title, a time written with colons as written', () => {
  const title = [
    {
      type: 'textDirective',
      name: 'when',
      children: [
        { type: 'text', value: '2026-11-21 10' },
        { type: 'textDirective', name: '43' },
      ],
    },
    { type: 'text', value: ' Made a repro' },
  ]
  const split = when(title)
  assert.equal(split.when, '2026-11-21 10:43')
  assert.deepEqual(split.title, [{ type: 'text', value: 'Made a repro' }])
})

test('timeline: a :when in any other heading renders as a time, written with colons as written', () => {
  const node = {
    type: 'textDirective',
    name: 'when',
    children: [{ type: 'text', value: '2026-11-24 19' }, { type: 'textDirective', name: '59' }],
  }
  assert.equal(String(renderWhen({ node, children: [] } as any)), '<time class="wp-when">2026-11-24 19:59</time>')
})

test("timeline: each list step's anchor is #step:<its title's slug>, numbered on a repeat as the block commands number it", async () => {
  const source = `# Plan

:::timeline
- [x] Baseline :when[2026-12-07 18:40]

  Time it.
- [ ] Sleeps :badge[slow]
  - [x] The form tests
  - [ ] Sleeps
- Sleeps
:::

::::timeline
:::item[An item]
Not a list step.
:::
::::
`
  const { html, problems } = await render(source)
  assert.deepEqual(problems, [])
  const ids = [...html.matchAll(/<li class="wp-tl-step" id="([^"]*)"/g)].map(m => m[1])
  assert.deepEqual(ids, ['step:baseline', 'step:sleeps', 'step:the-form-tests', 'step:sleeps-1', 'step:sleeps-2'])
  // the page's anchors, each labelled by its step's title; the same ids `workpad set` and the rest find
  assert.deepEqual(
    anchorsOf(html)
      .filter(a => a.kind === 'step')
      .map(a => `${a.id} ${a.label}`),
    [
      'step:baseline Baseline',
      'step:sleeps Sleeps slow',
      'step:the-form-tests The form tests',
      'step:sleeps-1 Sleeps',
      'step:sleeps-2 Sleeps',
    ],
  )
  assert.deepEqual(
    blocksOf(source)
      .filter(b => b.kind === 'step')
      .map(b => b.id),
    ids,
  )
})
