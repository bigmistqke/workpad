import { test } from 'node:test'
import assert from 'node:assert/strict'
import form from './index.ts'
import iframe from '../iframe/index.ts'
import { formDetails, renderMarkdown } from '../../src/pages/markdown.ts'
import { thread } from '../../src/thread.ts'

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

test('form: `- ( )` items are radio choices of one group named by the form, `(x)` preselected', async () => {
  const src = `:::form[Pick?]{name=q chat=false}\n- ( ) One\n- (x) Two with \`code\` and [a link](https://a.b)\n- ( ) Three\n:::\n`
  const [detail] = formDetails(src)
  assert.deepEqual(detail!.options.map(o => [o.field, o.kind, o.label, o.value]), [
    ['q', 'radio', 'One', 'One'],
    ['q', 'radio', 'Two with code and a link', 'Two with code and a link'],
    ['q', 'radio', 'Three', 'Three'],
  ])
  const { html } = await render(src)
  assert.match(html, /<input type="radio" name="q" value="One"\s*\/>/)
  assert.match(html, /value="Two with code and a link"\s+checked/)
  assert.match(html, /<code>code<\/code> and <a href="https:\/\/a.b">a link<\/a>/)
  assert.doesNotMatch(html, /\( \)|\(x\)/)
})

test('form: `- [ ]` items are checkbox choices, `[x]` preselected, a list of its own named after the form', async () => {
  const src = `:::form{name=q chat=false}\n- [ ] Android\n- [x] **iOS**\n:::\n`
  const [detail] = formDetails(src)
  assert.deepEqual(detail!.options.map(o => [o.field, o.kind, o.value]), [
    ['q', 'checkbox', 'Android'],
    ['q', 'checkbox', 'iOS'],
  ])
  const { html } = await render(src)
  assert.match(html, /<input type="checkbox" name="q" value="iOS"\s+checked/)
  assert.doesNotMatch(html, /disabled|task-list/)
})

test('form: a second list is another group, and `:radio` shares the form with list choices', async () => {
  const src = `:::form{name=q chat=false}\n- ( ) A\n- ( ) B\n\nText.\n\n- ( ) C\n\n:radio[D]{name=other-group}\n:::\n`
  const fields = formDetails(src)[0]!.options.map(o => `${o.field}:${o.label}`)
  assert.deepEqual(fields, ['q:A', 'q:B', 'q-2:C', 'other-group:D'])
})

test('form: an explained list choice is a row to pick, like :radio', async () => {
  const { html } = await render(`:::form{name=q chat=false}\n- ( ) One\n  Because.\n- ( ) Two\n:::\n`)
  assert.match(html, /<li data-wp-explained="">/)
})

test('form: outside a form a task item stays a state and `( )` stays text', async () => {
  const { html } = await render(`- [ ] todo\n- [x] done\n- ( ) plain\n`)
  assert.match(html, /<input type="checkbox" disabled/)
  assert.match(html, /<li>\( \) plain<\/li>/)
  assert.doesNotMatch(html, /name="/)
})

test('form: a sketch in a form keeps its list items as written', () => {
  const [detail] = formDetails(`::::form{name=q}\n:::iframe\n<div>\n\n- ( ) X\n- [ ] Y\n\n</div>\n:::\n\n- ( ) A\n::::\n`)
  assert.deepEqual(detail!.options.map(o => o.label), ['A'])
})

test('form: the thread marks the list choice an answer picked', () => {
  const md = `:::form{name=q}\n- ( ) One\n- ( ) Two\n- [ ] A\n- [ ] B\n:::`
  const event = { id: 'e1', ts: '2026-12-22T10:00:00.000Z', page: 'p', type: 'q', action: 'send', data: { q: 'Two' } } as any
  const out = thread('e1', [event], `# P\n\n${md}\n`)
  assert.match(out, /- \( \) Two   ← chosen/)
  assert.doesNotMatch(out, /- \( \) One   ← chosen/)
})
