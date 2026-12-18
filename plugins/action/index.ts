/**
 * The action block: a button the reader presses to have the agent do something now.
 *
 * :action[Investigate]{name=investigate call=c-8812}, and :::action{name=…} around inputs: a button
 * the reader presses to have the agent do something now. Not a question: nothing about it waits for
 * the reader, and the same action can be on a page any number of times (one per item of a list). See
 * README.md.
 *
 * Rendered on the server as plain HTML the core looks after in the browser (src/client/forms.ts,
 * `data-wp-action`): a press appends an event of the action's name, its attributes (or the
 * container's inputs) as its data and where on the page it was pressed as its `at`, and the button
 * says how it went. The inputs inside the container are the form plugin's.
 */
import fs from 'node:fs'
import { definePlugin, html, raw, type Block, type DirectiveContext, type Plugin } from '@bigmistqke/workpad'
import { isQuestionName } from '../../src/status.ts'
import { builtinPublic } from '../../src/package.ts'

/** What an action reads itself; every other attribute of the inline form is its data. */
export const RESERVED = ['name', 'compose', 'title', 'id', 'class']

/** The action's name as written, checked as a form's is: none with a colon or a slash. */
function nameOf(c: DirectiveContext): string {
  const name = c.attrs.name ?? ''
  if (!name) throw new Error('an action needs a name: `:action[Investigate]{name=investigate}`')
  // a colon marks the events of workpad or a plugin (`chat:message`), never the reader's
  if (!isQuestionName(name))
    throw new Error(`action name "${name}" has a colon: those names are reserved for events of workpad and plugins`)
  if (name.includes('/'))
    throw new Error(`action name "${name}" has a slash: those names are a chat message's forms, \`<chat>/<name>\``)
  return name
}

const action: Block = {
  style: 'style.css',
  async html(ctx) {
    const c = ctx as DirectiveContext
    const name = nameOf(c)
    if (c.kind === 'containerDirective') {
      // its data is its inputs: an attribute besides the name does nothing (a `:hidden` sends a fixed value)
      for (const k of Object.keys(c.attrs))
        if (!RESERVED.includes(k))
          c.problem(
            `\`:::action\` doesn't read \`${k}\`: its data is its inputs, so send a fixed value with \`:hidden{name=${k} value=…}\``,
          )
      const body = await c.toHtml(c.children)
      const hasButton = body.includes('<button')
      const title = c.label && html`<div class="wp-form-title" data-wp-title>${raw(c.label)}</div>`
      return html`<form class="wp-form wp-action" data-wp-action="${name}">
        ${title}${raw(body.replace('<button name="action"', '<button class="wp-primary" name="action"'))}${
          !hasButton && html`<p><button class="wp-primary" name="action" value="Send">Send</button></p>`
        }
      </form>`
    }
    // inline or on a line of its own: a button, every attribute but the reserved ones its data
    const data = Object.fromEntries(Object.entries(c.attrs).filter(([k]) => !RESERVED.includes(k)))
    const label = c.label ? raw(c.label) : name
    const value = c.labelText ?? name
    const attrs = html`type="button" class="wp-action" data-wp-action="${name}"`
    // the label right inside the button: no space around it in the line it sits in
    const button = html`<button ${attrs} data-wp-data="${JSON.stringify(data)}" value="${value}">${label}</button>`
    return c.kind === 'leafDirective' ? html`<p>${button}</p>` : button
  },
}

export default function actionPlugin(): Plugin {
  return definePlugin({
    name: 'action',
    public: builtinPublic('action'),
    blocks: {
      action: {
        ...action,
        menu: { group: 'act', summary: 'a button that has the agent do something now, not a question' },
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
  })
}
