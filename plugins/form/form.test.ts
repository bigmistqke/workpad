import { test } from 'node:test'
import assert from 'node:assert/strict'
import form from './index.ts'
import iframe from '../iframe/index.ts'
import { formDetails, renderMarkdown } from '../../src/pages/markdown.ts'

const blocks: Record<string, any> = {
  ...(form().blocks as Record<string, any>),
  ...(iframe().blocks as Record<string, any>),
  // a project's own block drawing its own submit buttons (the processor pad's card)
  card: { html: () => '<div class="card"><button name="action" value="admit">Admit</button><button name="action" value="reject">Reject</button></div>' },
}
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

test("form: a block that draws its own submit buttons gets no Send button besides", async () => {
  const { html } = await render(`:::form[Submission]{name=s chat=false}\n::card\n:::\n`)
  assert.doesNotMatch(html, />Send<\/button>/)
  assert.match(html, /<button class="wp-primary" name="action" value="admit">Admit<\/button>/, 'the first is the primary one')
})

test("form: a button written in a sketch is the sketch's text, so the form still has its Send button", async () => {
  const { html } = await render(
    `:::::form[Pick?]{name=q chat=false}\n::::iframe[Sketch]{height=200}\n<pre>\n:button[Decide]\n</pre>\n::::\n\n- :radio[A]{name=go}\n- :radio[B]{name=go}\n:::::\n`,
  )
  assert.match(html, /<button class="wp-primary">Send<\/button>/)
})

test("form: a button in a sketch's HTML that markdown would read (after a blank line) is still the sketch's text", async () => {
  const { html } = await render(
    `::::form{name=q chat=false}\n:::iframe[Sketch]\n<div>\n\n:button[Decide]\n\n</div>\n:::\n\n:radio[A]{name=go}\n::::\n`,
  )
  assert.match(html, /<button class="wp-primary">Send<\/button>/)
  assert.doesNotMatch(html, /<button name="action"/)
})

test("form: what a form asks leaves out the buttons and options written in a sketch", () => {
  const [detail] = formDetails(
    `::::form{name=q}\n:::iframe\n<div>\n\n:button[Decide]\n:radio[X]{name=ghost}\n\n</div>\n:::\n\n:radio[A]{name=go}\n::::\n`,
  )
  assert.deepEqual(detail!.buttons, [])
  assert.deepEqual(detail!.options.map(o => o.label), ['A'])
})

test('form: `wide` makes the form wide, past the text column, for the sketches in it', async () => {
  const form = async (attrs: string) => /<form [^>]*>/.exec((await render(`:::form[Pick?]{name=q chat=false${attrs}}\n- :radio[A]{name=go}\n:::\n`)).html)![0]
  assert.match(await form(' wide'), /class="wp-form wp-window wp-wide"/)
  assert.match(await form(''), /class="wp-form wp-window"/)
})
