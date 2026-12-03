// :::form{name=…} — a named form whose body is ordinary markdown, with inputs written inline anywhere in
// it: `:radio[This **week**]{name=when}`, `:checkbox[…]`, `:text[…]`, `:button[Send]` and so on. See
// README.md.
//
// Everything here renders on the server as plain HTML: a `<form name>` the core looks after (it
// sends a submit as an event, keeps drafts, puts the last answer back and marks where the form
// stands, which the page shows). The chat under the form is the chat plugin's.
import fs from 'node:fs'
import { definePlugin, type Plugin } from '@bigmistqke/workpad'
import { anchorTaken, html, raw, type Block, type DirectiveContext } from '@bigmistqke/workpad'
import { chatThread } from '../chat/index.ts'
import { isQuestionName } from '../../src/status.ts'
import { builtinPublic } from '../../src/package.ts'

const style = 'style.css'

const CHOICES = new Set(['radio', 'checkbox', 'select', 'hidden'])

interface Node {
  type: string
  name?: string
  attributes?: Record<string, string>
  children?: Node[]
}

/** The inputs written inside a form's markdown (forms inside it excluded: forms don't nest). */
function inputsOf(nodes: Node[]) {
  const found: { name: string; attrs: Record<string, string> }[] = []
  const walk = (node: Node) => {
    if ((node.type === 'textDirective' || node.type === 'leafDirective') && node.name)
      found.push({ name: node.name, attrs: node.attributes ?? {} })
    if (node.type === 'containerDirective' && node.name === 'form') return
    for (const child of node.children ?? []) walk(child)
  }
  nodes.forEach(walk)
  return found
}

/**
 * Marks the list items that start with an option and say more under it (`data-wp-explained`): rows
 * to pick with an explanation are spaced apart, plain ones sit close. The explanation is text in the
 * item, which a stylesheet can't tell from nothing, so the markdown is looked at instead.
 */
function markExplained(nodes: Node[]) {
  const walk = (node: Node & { value?: string; data?: { hProperties?: Record<string, unknown> } }) => {
    if (node.type === 'containerDirective' && node.name === 'form') return
    if (node.type === 'listItem') {
      const [first, ...rest] = node.children ?? []
      const lead = first?.type === 'paragraph' ? (first.children ?? []) : []
      const option = lead[0]?.type === 'textDirective' && (lead[0].name === 'radio' || lead[0].name === 'checkbox')
      const more =
        rest.length > 0 || lead.slice(1).some(n => n.type !== 'text' || !!(n as { value?: string }).value?.trim())
      if (option && more) node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataWpExplained: '' } }
    }
    for (const child of node.children ?? []) walk(child)
  }
  nodes.forEach(walk)
}

const recommendedTag = html`<span class="wp-form-recommended">recommended</span>`

const form: Block = {
  style,
  async html(ctx) {
    const c = ctx as DirectiveContext
    const written = c.attrs.name || c.attrs.id || ''
    // a colon marks the events of workpad or a plugin (`chat:message`), never an answer
    if (written && !isQuestionName(written))
      throw new Error(
        `form name "${written}" has a colon: those names are reserved for events of workpad and plugins`,
      )
    // a slash marks a form in a chat message: named in its chat, `<chat>/<name>` (or its number there)
    if (written.includes('/'))
      throw new Error(`form name "${written}" has a slash: those names are a chat message's forms, \`<chat>/<name>\``)
    const name = c.chat ? `${c.chat.name}/${written || c.chat.next()}` : written || 'form'
    const inputs = inputsOf(c.children as Node[])
    markExplained(c.children as Node[])
    const choices = [...new Set(inputs.filter(i => CHOICES.has(i.name) && i.attrs.name).map(i => i.attrs.name))]
    const hasButton = inputs.some(i => i.name === 'button')
    // the first button is the form's primary one; the markup is the button block's own
    const body = (await c.toHtml(c.children)).replace(
      '<button name="action"',
      '<button class="wp-primary" name="action"',
    )
    // #form:<name> goes to it, #chat:<name> to its chat (src/anchors.ts)
    const id = c.anchor('form', name)
    // the form's chat: talk about the question, named after the form (see ../chat); one in a chat
    // message has the chat it is in, and `chat=false` has none (a button that only starts something)
    const thread =
      c.chat || c.attrs.chat === 'false' ? '' : await chatThread(c, name, { choices, anchor: c.anchor('chat', name) })
    // its label is its title (a grid's card, when the form is an item of one); a badge ending it at
    // its right (data-wp-title, base.css)
    const title = c.label && html`<div class="wp-form-title" data-wp-title>${raw(c.label)}</div>`
    return html`${!id ? anchorTaken('form', name) : ''}
      <form name="${name}" class="wp-form" ${id ? html` id="${id}"` : ''}>
        ${title}${raw(body)}${!hasButton && html`<p><button class="wp-primary">Send</button></p>`}${raw(thread)}
      </form>`
  },
}

/** The label of an inline input as HTML, else its fallback. */
const labelOf = (c: DirectiveContext, fallback = '') => (c.label ? raw(c.label) : fallback)

/**
 * :radio[label]{name=… value=… recommended checked} and :checkbox[…]{…}. With `other`, an answer not on
 * the list: the option has a text box, typing in it picks the option, and it sends what was typed
 * (the core's forms.ts, `data-wp-other`).
 */
const option =
  (type: 'radio' | 'checkbox'): Block['html'] =>
  ctx => {
    const c = ctx as DirectiveContext
    if ('other' in c.attrs) {
      const placeholder = c.attrs.placeholder ?? 'something else'
      return html`<label class="wp-form-option wp-form-other"
        ><input type="${type}" name="${c.attrs.name}" value="" data-wp-other /><span class="wp-form-option-label"
          >${labelOf(c, 'Other')}</span
        ><input
          type="text"
          class="wp-form-other-text"
          data-wp-other-text
          placeholder="${placeholder}"
          aria-label="${c.labelText ?? 'Other'}"
      /></label>`
    }
    const value = c.attrs.value ?? c.labelText ?? ''
    return html`<label class="wp-form-option"
      ><input type="${type}" name="${c.attrs.name}" value="${value}" ${'checked' in c.attrs && raw(' checked')} /><span
        class="wp-form-option-label"
        >${labelOf(c, value)}</span
      >${'recommended' in c.attrs && recommendedTag}</label
    >`
  }

/** :text[label]{name=… placeholder=…}, and number, date, range */
const field =
  (type: string): Block['html'] =>
  ctx => {
    const c = ctx as DirectiveContext
    const extra = ['placeholder', 'min', 'max', 'step', 'value']
      .filter(k => k in c.attrs)
      .map(k => html` ${raw(k)}="${c.attrs[k]}"`)
    return html`<label class="wp-form-field"
      ><span class="wp-form-label">${labelOf(c)}</span><input type="${type}" name="${c.attrs.name}" ${extra}
    /></label>`
  }

const input = (name: string, render: Block['html']): [string, Block] => [name, { html: render, style }]

const inputs: [string, Block][] = [
  input('radio', option('radio')),
  input('checkbox', option('checkbox')),
  input('text', field('text')),
  input('number', field('number')),
  input('date', field('date')),
  input('range', field('range')),
  input('textarea', ctx => {
    const c = ctx as DirectiveContext
    return html`<label class="wp-form-field"
      ><span class="wp-form-label">${labelOf(c)}</span
      ><textarea name="${c.attrs.name}" rows="3" placeholder="${c.attrs.placeholder ?? ''}">
${c.attrs.value ?? ''}</textarea>
    </label>`
  }),
  input('select', ctx => {
    const c = ctx as DirectiveContext
    const options = (c.attrs.options ?? '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    return html`<label class="wp-form-field"
      ><span class="wp-form-label">${labelOf(c)}</span
      ><select name="${c.attrs.name}">
        ${options.map(o => html`<option${o === c.attrs.value && raw(' selected')}>${o}</option>`)}
      </select></label
    >`
  }),
  input('hidden', ctx => {
    const c = ctx as DirectiveContext
    return html`<input type="hidden" name="${c.attrs.name}" value="${c.attrs.value ?? ''}" />`
  }),
  input('button', ctx => {
    const c = ctx as DirectiveContext
    const value = c.labelText ?? 'Send'
    return html`<button name="action" value="${value}">${labelOf(c, 'Send')}</button>`
  }),
]

export default function formPlugin(): Plugin {
  return definePlugin({
    name: 'form',
    public: builtinPublic('form'),
    blocks: {
      form: { ...form, menu: { group: 'ask', summary: 'questions: radios, checkboxes, text, buttons; one form per decision' } },
      ...Object.fromEntries(inputs),
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
    // the reader settles a question in its chat, or opens it again (src/status.ts): handed to the
    // agent like an answer, so it reworks the page
    events: {
      'form:settle': {
        handOut: true,
        requires: ['form'],
        description: 'the reader settled a form in its chat: `{ form, message? }`, message the id of their chat message that settled it',
      },
      'form:reopen': {
        handOut: true,
        requires: ['form'],
        description: 'the reader opened a settled form again: `{ form }`',
      },
    },
  })
}
