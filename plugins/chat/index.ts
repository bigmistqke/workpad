// :::chat{name=…} — a chat between the reader and the agent, anywhere on a page; and the chat under
// every form, which the form plugin places with the form's name. See README.md.
//
// A message is a `chat:message` event, `{ chat, text }`, from the reader (the page) or the agent
// (`workpad append`); the chat's name says which chat it belongs to. Messages are never answers:
// a form's chat is talk about the question, never a choice.
import fs from 'node:fs'
import { prune } from '@bigmistqke/workpad/log'
import { definePlugin, type Plugin, type WpEvent } from '@bigmistqke/workpad'
import { anchorTaken, html, raw, type Block, type DirectiveContext } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'
import { isQuestionName } from '../../src/status.ts'
import { chatNames } from '../../src/pages/markdown.ts'
import { item, when } from '../../src/archive.ts'

const style = 'style.css'

/**
 * What the chat needs to know. `form`: the form it sits under, if any, with the names of its choices,
 * whose values are never a remark (a message can answer text the reader typed into a submit).
 */
export interface ChatProps {
  chat: string
  form: string | null
  choices: string[]
}

/** The chat itself: a client island, so the server renders nothing for it. */
const thread: Block<ChatProps> = {
  style,
  props: ctx => ({
    chat: (ctx as DirectiveContext).attrs.chat ?? '',
    form: (ctx as DirectiveContext).attrs.form || null,
    choices: ((ctx as DirectiveContext).attrs.choices ?? '').split(' ').filter(Boolean),
  }),
  html: () => '',
  client: 'client.js',
  // its messages say themselves that they are new (the page's unread count, wp-changed)
  quiet: true,
}

const quote = (s: string) => s.replace(/"/g, '&quot;')

/**
 * The chat thread for `chat`, as markup: for the chat block, and for the form plugin under a form,
 * which gives it its id (`anchor`: `chat:<name>`, so `#chat:<name>` reaches a form's chat too).
 */
export const chatThread = (c: DirectiveContext, chat: string, form?: { choices: string[]; anchor?: string | null }) =>
  c.markdown(
    `::chat-thread{chat="${quote(chat)}"${form ? ` form="${quote(chat)}" choices="${form.choices.join(' ')}"` : ''}${form?.anchor ? ` anchor="${quote(form.anchor)}"` : ''}}`,
  )

/**
 * How tall a chat's messages grow before they scroll in their own box, the box to write in below
 * them: about a dozen short messages, and never more than most of the window, so a long chat
 * leaves the page around it readable and its box in reach.
 */
export const MAX_HEIGHT = 'min(28rem, 70vh)'

/**
 * A chat's greatest height as the config or a block says it: a CSS length, or a number of pixels;
 * `false` or `'none'` for no limit. Anything else is an error, which `what` names.
 */
export function maxHeight(value: string | number | boolean | undefined, what: string): string {
  if (value === false || value === 'none') return 'none'
  const said = String(value ?? '').trim()
  if (/^\d+(\.\d+)?$/.test(said)) return `${said}px`
  if (/^\d+(\.\d+)?(px|em|rem|vh|svh|dvh)$/.test(said)) return said
  throw new Error(`${what} "${said}" is no height: pixels or a CSS length (28rem, 600px, 50vh), or none`)
}

/** `:::chat{name=… max-height=…}`: a chat on its own, after whatever the block says above it. */
const chat: Block = {
  style,
  attrs: ['name', 'max-height'],
  async html(ctx) {
    const c = ctx as DirectiveContext
    const name = c.attrs.name || c.attrs.id || 'chat'
    // a chat's name shares the forms' names: a colon marks events, never a chat
    if (!isQuestionName(name))
      throw new Error(`chat name "${name}" has a colon: those names are reserved for events of workpad and plugins`)
    // its own greatest height, over the project's (`chat({ maxHeight })`)
    const own = c.attrs['max-height'] != null ? maxHeight(c.attrs['max-height'], 'max-height') : null
    const body = c.children.length ? await c.toHtml(c.children) : ''
    // #chat:<name> goes to it (src/anchors.ts)
    const id = c.anchor('chat', name)
    return html`<section class="wp-chat-block" data-chat="${name}" ${id ? html` id="${id}"` : ''}${own ? html` style="--wp-chat-max-height: ${own}"` : ''}>
      ${!id ? anchorTaken('chat', name) : ''}${raw(body)}${raw(await chatThread(c, name))}
    </section>`
  },
}

/** The chat at the bottom of every page (see `end`): for what is about none of its questions. */
export const PAGE_CHAT = 'page'

/**
 * Whether a page's text could name a chat (or a form, whose chat it is) `name`: a `name=` or `id=`
 * of it, or `#name`. Without one it names none, and the page needs no parse to say so: most pages,
 * whose status asks this for every page.
 */
const mayName = (body: string, name: string) =>
  new RegExp(`(?:\\bname|\\bid)\\s*=\\s*["']?${name}(?![\\w-])|#${name}(?![\\w-])`).test(body)

export interface ChatOptions {
  /** `false`: no chat at the bottom of every page */
  page?: boolean
  /**
   * how tall a chat's messages grow before they scroll in their own box: a CSS length, or pixels
   * (default MAX_HEIGHT); `false` or `'none'`: as tall as they are
   */
  maxHeight?: string | number | false
}

export default function chatPlugin({ page: pageChat = true, maxHeight: most }: ChatOptions = {}): Plugin {
  const height = most === undefined ? MAX_HEIGHT : maxHeight(most, 'chat: maxHeight')
  return definePlugin({
    name: 'chat',
    // the greatest height on every page, as a custom property: the chats here and the ones no
    // longer on the page (src/client/page/orphans.ts) read it, and a chat block can say its own
    setup: () => ({ slots: () => ({ head: `<style>:root{--wp-chat-max-height:${height}}</style>` }) }),
    // a chat at the bottom of every page, for questions that are about none of its forms: not on a
    // repository's own files, nor on a page that turns it off (`plugins: { chat: false }` in its
    // frontmatter) or has a chat of that name already
    end(page) {
      if (!pageChat || page.id.startsWith('-/')) return null
      const own = (page.frontmatter.plugins as Record<string, unknown> | undefined)?.chat
      if (own === false || (mayName(page.body, PAGE_CHAT) && chatNames(page.body).includes(PAGE_CHAT))) return null
      return `:::chat{name=${PAGE_CHAT}}\nQuestions or remarks about this page:\n:::`
    },
    public: builtinPublic('chat'),
    blocks: { chat: { ...chat, menu: { group: 'ask', summary: 'a conversation, on the page or under a form' } }, 'chat-thread': thread },
    events: {
      'chat:message': {
        handOut: true,
        forReader: true,
        requires: ['chat', 'text'],
        description: 'a message in a chat: `{ chat, text }`, and `replaces` or `replyTo` (see below)',
      },
    },
    commands: {
      prune: {
        description:
          "remove one chat's messages from the log, and the answers to the forms in them, the page kept: for a question taken off a page, so its talk doesn't stay behind",
        args: '<page|file> <chat>',
        run(ctx) {
          const [target, chat] = ctx.positionals
          if (!target || !chat) throw new Error('usage: workpad chat prune <page|file> <chat>')
          const page = ctx.page(target)
          const removed = prune(ctx.eventsFile, page, e => e.type === 'chat:message' && e.data?.chat === chat)
          // the forms in the agent's messages there go with them: their answers (`<chat>/<name>`)
          const answers = prune(ctx.eventsFile, page, e => e.type.startsWith(`${chat}/`))
          console.log(
            `pruned ${removed} message${removed === 1 ? '' : 's'} of chat ${chat} on ${page}${answers ? `, and ${answers} answer${answers === 1 ? '' : 's'} to the forms in them` : ''}`,
          )
        },
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
    archive: archiveChats,
  })
}

/** An archived page's chats: each one's messages as the page showed them, a correction in its place. */
function archiveChats(events: WpEvent[]) {
  const messages = events.filter(e => e.type === 'chat:message')
  const replaced = new Set(
    messages
      .map(e => e.data.replaces)
      .filter(Boolean)
      .map(String),
  )
  const byChat = new Map<string, WpEvent[]>()
  for (const e of messages) {
    if (replaced.has(e.id)) continue
    const chat = String(e.data.chat ?? '')
    byChat.set(chat, [...(byChat.get(chat) ?? []), e])
  }
  if (!byChat.size) return
  return [
    '## Chats',
    ...[...byChat].map(
      ([chat, list]) =>
        `### ${chat}\n\n${list
          .map(e => item(`${e.from === 'cli' ? 'agent' : 'you'}, ${when(e)}`, String(e.data.text ?? '')))
          .join('\n')}`,
    ),
  ].join('\n\n')
}
