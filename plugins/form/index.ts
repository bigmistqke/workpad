/**
 * The form block: a named form whose body is markdown with inputs written inline.
 *
 * :::form{name=…} — a named form whose body is ordinary markdown, with inputs written inline anywhere in
 * it: `:radio[This **week**]{name=when}`, `:checkbox[…]`, `:text[…]`, `:button[Send]` and so on. See
 * README.md.
 *
 * Everything here renders on the server as plain HTML: a `<form name>` the core looks after (it
 * sends a submit as an event, keeps drafts, puts the last answer back and marks where the form
 * stands, which the page shows). The chat under the form is the chat plugin's.
 */
import fs from 'node:fs'
import { definePlugin, type Plugin } from '@bigmistqke/workpad'
import { anchorTaken, html, raw, type Block, type DirectiveContext } from '@bigmistqke/workpad'
import { chatThread } from '../chat/index.ts'
import { isQuestionName } from '../../src/status.ts'
import { FOLD_ICON } from '../../src/icons.ts'
import { builtinPublic } from '../../src/package.ts'

const style = 'style.css'

const CHOICES = new Set(['radio', 'checkbox', 'select', 'hidden'])

interface Node {
  type: string
  name?: string
  attributes?: Record<string, string>
  children?: Node[]
}

/** A sketch (`:::iframe`): HTML taken as written, so what looks like markdown in it is not the form's. */
const verbatim = (node: Node) => node.type === 'containerDirective' && node.name === 'iframe'

/** The inputs written inside a form's markdown (forms inside it, and sketches, excluded: forms don't nest). */
function inputsOf(nodes: Node[]) {
  const found: { name: string; attrs: Record<string, string> }[] = []
  const walk = (node: Node) => {
    if ((node.type === 'textDirective' || node.type === 'leafDirective') && node.name)
      found.push({ name: node.name, attrs: node.attributes ?? {} })
    if (node.type === 'containerDirective' && node.name === 'form') return
    if (verbatim(node)) return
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
    if (verbatim(node)) return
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

/** A <p> holding buttons and nothing else (but the spaces between them), at its opening tag. */
const BUTTONS_ONLY = /<p>(?=\s*(?:<button [^>]*name="action"[^>]*>(?:(?!<\/button>)[\s\S])*<\/button>\s*)+<\/p>)/g

// a form's chevron: folds its window to its bar and unfolds it (src/client/page/window.ts). A span
// acting as a button, not a <button>: the first button of a form is taken for its send button (Enter
// in a field, a script's `form button`), and this one sends nothing
const FOLD = raw(FOLD_ICON)

const recommendedTag = html`<span class="wp-form-recommended">recommended</span>`

/** A node's plain words. */
const wordsOf = (node: Node & { value?: string }): string =>
  node.value ?? (node.children ?? []).map(n => wordsOf(n)).join('')

/** Only whitespace: no content of its own. */
const blank = (node: Node & { value?: string }) => node.type === 'text' && !node.value?.trim()

/**
 * Its first sentence (up to and with the first "?" or "." that ends one), and what follows it: the
 * nodes split in the first text among them (not inside a link or code) where a sentence ends. All of
 * it, and nothing after, when none ends before its end.
 */
function firstSentence(nodes: Node[]): [Node[], Node[]] {
  for (const [k, n] of nodes.entries()) {
    const value = (n as { value?: string }).value
    if (n.type !== 'text' || !value) continue
    const end = /[?.](?=\s+\S)/.exec(value)
    if (!end) continue
    const head = { ...n, value: value.slice(0, end.index + 1) } as Node
    const tail = { ...n, value: value.slice(end.index + 1).replace(/^\s+/, '') } as Node
    return [
      [...nodes.slice(0, k), head],
      [tail, ...nodes.slice(k + 1)],
    ]
  }
  return [nodes, []]
}

/**
 * The title for the form's bar, taken out of its first block (the form's label goes before it):
 * a heading; a paragraph all in bold (`**Which logger?**`, as the docs write a question); or a
 * paragraph that starts with a question in bold (`**Is this it?** More words…`), which keeps the
 * words after it. Only its first sentence is the title: what follows it stays at the top of the
 * form, as written (in bold, for a bold one). Anything else starts no title: the bar has only where
 * the form stands.
 */
function takeTitle(children: Node[]): Node[] | null {
  const i = children.findIndex(n => !blank(n))
  const first = children[i] as (Node & { depth?: number }) | undefined
  if (!first) return null
  // the rest of the block, after its first sentence, in its place (or nothing)
  const keep = (rest: Node[], wrap: (nodes: Node[]) => Node[]) =>
    children.splice(i, 1, ...(rest.some(n => !blank(n)) ? [{ type: 'paragraph', children: wrap(rest) } as Node] : []))
  if (first.type === 'heading') {
    const [title, rest] = firstSentence(first.children ?? [])
    keep(rest, nodes => nodes)
    return title
  }
  if (first.type !== 'paragraph') return null
  const parts = (first.children ?? []).filter(n => !blank(n) && n.type !== 'break')
  const lead = first.children?.[0]
  if (parts.length === 1 && parts[0].type === 'strong') {
    const [title, rest] = firstSentence(parts[0].children ?? [])
    keep(rest, nodes => [{ type: 'strong', children: nodes } as Node])
    return title
  }
  if (lead?.type === 'strong' && wordsOf(lead).trim().endsWith('?')) {
    const [title, more] = firstSentence(lead.children ?? [])
    const rest = [...(more.some(n => !blank(n)) ? [{ type: 'strong', children: more } as Node] : []), ...(first.children ?? []).slice(1)]
    // the words after it start the paragraph: no space or line break left before them
    while (rest[0] && (rest[0].type === 'break' || blank(rest[0]))) rest.shift()
    const head = rest[0] as (Node & { value?: string }) | undefined
    if (head?.type === 'text') rest[0] = { ...head, value: head.value!.replace(/^\s+/, '') } as Node
    first.children = rest
    return title
  }
  return null
}

/**
 * The chats written in a form (`::chat`, `:::chat{name=…}`), forms in it aside: each named in the
 * form, `<form>/<name>`, and a bare `::chat` is the form's own chat, named as the form, put there
 * instead of at its foot. Each gets what it needs to draw as the form's (`wp-form`, `wp-choices`).
 * Whether the form placed its own.
 */
function nameChats(nodes: Node[], form: string, choices: string[]) {
  let own = false
  const walk = (node: Node) => {
    if (node.type === 'containerDirective' && node.name === 'form') return
    if (verbatim(node)) return
    if ((node.type === 'containerDirective' || node.type === 'leafDirective') && node.name === 'chat') {
      const attrs = node.attributes ?? {}
      const written = attrs.name || attrs.id || ''
      if (written.includes('/'))
        throw new Error(
          `chat name "${written}" in the form ${form} has a slash: it is named in the form, as ${form}/<name>`,
        )
      if (!written) own = true
      node.attributes = {
        ...attrs,
        name: written ? `${form}/${written}` : form,
        'wp-form': form,
        'wp-choices': choices.join(' '),
      }
      delete node.attributes.id
    }
    for (const child of node.children ?? []) walk(child)
  }
  nodes.forEach(walk)
  return own
}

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
    // a `:button` of its own, or a block in it that draws its own submit buttons (`name="action"`,
    // as a project's plugin may): then no Send besides. A sketch's buttons are its text (escaped)
    const drawsButton = (body: string) => /<button\b[^>]*\bname="action"/.test(body)
    const hasButton = inputs.some(i => i.name === 'button')
    // its chats: those written in it, and its own at its foot unless it placed it (or has none)
    const noChat = !!c.chat || c.attrs.chat === 'false'
    const placed = c.chat ? false : nameChats(c.children as Node[], name, choices)
    // the bar's title: its label, else its first block when that is a title (takeTitle)
    const titleNodes = c.label ? null : takeTitle(c.children as Node[])
    // the first button is the form's primary one; the markup is the button block's own
    const body = (await c.toHtml(c.children))
      .replace('<button name="action"', '<button class="wp-primary" name="action"')
      // a paragraph of buttons alone is a row of them, laid out apart by one gap across and down
      .replace(BUTTONS_ONLY, '<p class="wp-form-buttons">')
    // #form:<name> goes to it, #chat:<name> to its chat (src/anchors.ts)
    const id = c.anchor('form', name)
    // the form's own chat: talk about the question, named after the form (see ../chat), at its foot
    // unless written in it; one in a chat message has the chat it is in, and `chat=false` has none (a
    // button that only starts something)
    const thread =
      noChat || placed
        ? ''
        : html`<div class="wp-form-chat">
            ${raw(await chatThread(c, name, { form: name, choices, anchor: c.anchor('chat', name) }))}
          </div>`
    // the form is a window (base.css .wp-window): its bar holds its title (its label, a grid's card's
    // when the form is an item of one; else takeTitle) and where it stands (.wp-form-state, said by
    // the page from the core's marks); its body the rest, its chat a band across it, under the body.
    // The bar is the summary of a <details> (.wp-fold) that holds the body, so the browser folds the
    // question to the bar (src/client/page/window.ts keeps the reader's fold) and opens it for
    // Find-in-page and a #fragment into it. The chat is outside it: a folded question's talk goes on
    // the badges that end a title (base.css .wp-title-end) leave it for the bar's right, stacked over
    // where the form stands: two marks side by side crowded the title
    const [badges, titleHtml] = titleEnd(c.label ?? (titleNodes ? await c.toHtml(titleNodes) : ''))
    // its label marked so (data-wp-label): a tab that is the form shows it as its tab already
    const title = titleHtml
      ? html`<span class="wp-window-title" data-wp-title ${c.label ? raw(' data-wp-label') : ''}>${raw(titleHtml)}</span>`
      : ''
    // parked (`parked`): an idea set aside, which waits for no one until answered (the core marks it
    // data-wp-parked then: src/client/forms.ts). Its window starts folded to its bar. Any form's
    // chevron, or a click on its bar, folds and unfolds it, the reader's choice kept in the page's address
    // (src/client/page/window.ts)
    const parked = 'parked' in c.attrs
    // `wide`: past the text column, as a wide window or tabs, so the sketches in it have the room
    const wide = 'wide' in c.attrs
    return html`${!id ? anchorTaken('form', name) : ''}
      <form name="${name}" class="wp-form wp-window${wide ? raw(' wp-wide') : ''}" ${id ? html` id="${id}"` : ''}${parked ? raw(' data-parked') : ''}>
        <details class="wp-fold" open>
          <summary class="wp-window-bar wp-form-bar">
            <span class="wp-window-button wp-window-fold" data-wp-unfold aria-hidden="true" title="Fold">${FOLD}</span
            ><span class="wp-window-name">${title}</span><span class="wp-form-marks">${badges && raw(badges)}<span class="wp-window-state wp-form-state"></span></span>
          </summary>
          <div class="wp-window-body wp-form-body">
            ${raw(body)}${!hasButton && !drawsButton(body) && html`<p><button class="wp-primary">Send</button></p>`}
          </div>
        </details>
        ${thread}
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

/** A title's leading `<span class="wp-title-end">…</span>` (its badges) apart from the rest. */
function titleEnd(html: string): [string, string] {
  const open = '<span class="wp-title-end">'
  if (!html.startsWith(open)) return ['', html]
  // to its closing tag: spans nest inside it (a badge)
  let depth = 0
  for (const m of html.matchAll(/<span\b|<\/span>/g)) {
    depth += m[0] === '</span>' ? -1 : 1
    if (depth === 0) {
      const end = m.index! + m[0].length
      return [html.slice(open.length, m.index), html.slice(end)]
    }
  }
  return ['', html]
}
