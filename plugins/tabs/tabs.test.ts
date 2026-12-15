// Tabs are wide when they say so, and only then: a wide block in an item doesn't widen them (the
// width is the parent's to give).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import tabs from './index.ts'
import windowPlugin from '../window/index.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'

const blocks = { ...tabs().blocks, ...windowPlugin().blocks } as Record<string, { html: (ctx: any) => unknown; attrs?: string[] }>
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
/** The class of the tabs' window. */
const tabsClass = async (source: string) => {
  const { html, problems } = await render(source)
  assert.deepEqual(problems, [])
  const m = /<div class="(wp-window[^"]*wp-tabs-window[^"]*)"/.exec(html)
  assert.ok(m, html)
  return m[1]!
}

test('tabs: wide when written so; a wide block in an item leaves them the text column', async () => {
  const block = (wide: string) => `:::window[W]{height=200${wide}}\nText.\n:::`
  assert.match(await tabsClass(`::::tabs{wide}\n:::item[A]\nText.\n:::\n::::\n`), /\bwp-wide\b/)
  assert.doesNotMatch(
    await tabsClass(`:::::tabs\n::::item[A]\n${block('')}\n::::\n::::item[B]\n${block(' wide')}\n::::\n:::::\n`),
    /\bwp-wide\b/,
    'a wide item does not widen them',
  )
  assert.doesNotMatch(await tabsClass(`:::::tabs\n::::item[A]\n${block('')}\n::::\n:::::\n`), /\bwp-wide\b/)
})
