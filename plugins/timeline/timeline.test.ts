import { test } from 'node:test'
import assert from 'node:assert/strict'
import timeline, { renderWhen, when } from './index.ts'
import badge from '../badge/index.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'

// the timeline's blocks and a badge, as the renderer resolves them
const blocks = { ...timeline().blocks, ...badge().blocks } as Record<string, { html: (ctx: any) => unknown }>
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
const steps = (out: string) => out.match(/<li class="wp-tl-step">/g)?.length ?? 0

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
