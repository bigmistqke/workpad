/**
 * The chat plugin: a conversation between the reader and the agent on a page.
 *
 * :::chat{name=…} — a chat between the reader and the agent, anywhere on a page; and the chat under
 * every form, which the form plugin places with the form's name. See README.md.
 *
 * A message is a `chat:message` event, `{ chat, text }`, from the reader (the page) or the agent
 * (`workpad append`); the chat's name says which chat it belongs to. Messages are never answers:
 * a form's chat is talk about the question, never a choice.
 */
import fs from 'node:fs'
import path from 'node:path'
import { prune, pruneEvents, read as readEvents } from '@bigmistqke/workpad/log'
import { definePlugin, step, type Plugin, type WpEvent } from '@bigmistqke/workpad'
import { failure, json } from '../../src/routes.ts'
import { anchorTaken, cssLength, html, raw, type Block, type DirectiveContext } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'
import { isQuestionName } from '../../src/status.ts'
import { item, when } from '../../src/archive.ts'
import { readUpload, removePictures, storeUpload, uploadedFile, IMAGE_TYPES } from './uploads.ts'
import { chatsDrawn, chatsGone, goneProblem, GONE_BLOCK, THREAD_BLOCK } from './gone.ts'
import { chatsByName } from '../../src/chat-model.ts'
import { chatContext } from '../../src/chat-hooks.ts'
import { blockVersion } from '../../src/block-version.ts'

const style = 'style.css'

/**
 * What the chat needs to know. `form`: the form it sits under, if any, with the names of its choices,
 * whose values are never a remark (a message can answer text the reader typed into a submit).
 */
export interface ChatProps {
  chat: string
  /** its title, the block's label (`:::chat[A title]{name=…}`); none: its name is its title */
  title: string | null
  form: string | null
  choices: string[]
  /**
   * How tall it is on the page, its `height` with CSS's meanings (chatHeight): `auto` (also when it
   * says none), as tall as its messages, the page's scroll the chat's;
   * `stretch`, the view under the page's header and above its bar, its messages scrolling in it;
   * else a length, that box. Only on the page: docked, the dock's panel scrolls it as any other
   */
  height: string | null
  /**
   * Drawn as a band across the window it is in, its title a speech bubble, as a form's chat is
   * (`form` is one too): a task list's chat, under its steps (plugins/task, `band="true"`)
   */
  band?: boolean
  /**
   * What frames it (`chrome`): `window`, a window of its own with its bar, folding and docking (a
   * chat on the page); `band`, a band across the window it is in (a form's, a task list's: `band`
   * says so too); `bare`, its messages and box alone, no bar, no fold, no dock, growing with its
   * messages: for a chat drawn inside something of a plugin's own (a comment's thread, a note).
   */
  chrome?: ChatChrome
  /** its box (`composer`): `reply`, one line that says Reply, which grows as the reader writes in it */
  composer?: 'reply'
}

/** What frames a chat (ChatProps.chrome). */
export type ChatChrome = 'window' | 'band' | 'bare'
const CHROMES: readonly string[] = ['window', 'band', 'bare']

/**
 * A chat's `height` as written: `auto`, `stretch`, or a length as every block reads one
 * (cssLength); undefined for anything else.
 */
export const chatHeight = (value: string | undefined): string | undefined =>
  value === 'auto' || value === 'stretch' ? value : cssLength(value)

/** The chat itself: a client island, so the server renders nothing for it. */
const thread: Block<ChatProps> = {
  style,
  props: ctx => ({
    chat: (ctx as DirectiveContext).attrs.chat ?? '',
    title: (ctx as DirectiveContext).attrs.title || null,
    form: (ctx as DirectiveContext).attrs.form || null,
    choices: ((ctx as DirectiveContext).attrs.choices ?? '').split(' ').filter(Boolean),
    // none written: `auto`, as every chat on the page (heightOf)
    height: (ctx as DirectiveContext).attrs.height || 'auto',
    band: (ctx as DirectiveContext).attrs.band === 'true' || (ctx as DirectiveContext).attrs.chrome === 'band',
    ...chromeOf(ctx as DirectiveContext),
    ...((ctx as DirectiveContext).attrs.composer === 'reply' && { composer: 'reply' as const }),
  }),
  html: () => '',
  client: 'client.js',
  // its messages say themselves that they are new (the page's unread count, wp-changed)
  quiet: true,
}

/**
 * `::chats-gone`, which every page ends with (see `end`): the chats with messages whose block is
 * gone from the page, listed after its content (gone.ts). A client island, drawn from the log.
 */
const gone: Block<{ gone: true }> = {
  style,
  props: () => ({ gone: true }),
  html: () => '',
  client: 'client.js',
  // the chats in it say themselves that they are new
  quiet: true,
}

const quote = (s: string) => s.replace(/"/g, '&quot;')

/** A chat-thread's `chrome` as written: one it knows, else none (and said so). */
function chromeOf(c: DirectiveContext): { chrome?: ChatChrome } {
  const written = c.attrs.chrome
  if (!written) return {}
  if (CHROMES.includes(written)) return { chrome: written as ChatChrome }
  c.problem(`\`::chat-thread\` reads \`chrome=${written}\` as nothing: it takes \`window\`, \`band\` or \`bare\``)
  return {}
}

/**
 * The chat thread for `chat`, as markup: for the chat block, and for a form's chats, which are the
 * form's (`form`: its name and choices) and get their id (`anchor`: `chat:<name>`, so `#chat:<name>`
 * reaches a form's chat too).
 */
export const chatThread = (
  c: DirectiveContext,
  chat: string,
  form?: { form: string; choices: string[]; anchor?: string | null },
  title?: string | null,
  height?: string | null,
  chrome?: ChatChrome,
) =>
  c.markdown(
    `::${THREAD_BLOCK}{chat="${quote(chat)}"${title ? ` title="${quote(title)}"` : ''}${form ? ` form="${quote(form.form)}" choices="${form.choices.join(' ')}"` : ''}${form?.anchor ? ` anchor="${quote(form.anchor)}"` : ''}${height ? ` height="${quote(height)}"` : ''}${chrome ? ` chrome="${chrome}"` : ''}}`,
  )

/**
 * `:::chat{name=…}`: a chat on its own, after whatever the block says above it; `bare`, its
 * messages and box alone, without the window (ChatProps.chrome). In a form, one of
 * the form's chats: the form named it (`<form>/<name>`, or the form's own, plugins/form) and marked
 * it `wp-form`; it is a band across the form's window, what it says above its bar.
 */
const chat: Block = {
  style,
  attrs: ['name', 'height', 'bare', 'wp-form', 'wp-choices'],
  async html(ctx) {
    const c = ctx as DirectiveContext
    const name = c.attrs.name || c.attrs.id || 'chat'
    // a chat's name shares the forms' names: a colon marks events, never a chat
    if (!isQuestionName(name))
      throw new Error(`chat name "${name}" has a colon: those names are reserved for events of workpad and plugins`)
    const body = c.children.length ? await c.toHtml(c.children) : ''
    // its label is its title, in its window's bar; without one, its name is
    const title = c.labelText?.trim() || null
    const form = c.attrs['wp-form']
    const height = heightOf(c)
    if (form) {
      const choices = (c.attrs['wp-choices'] ?? '').split(' ').filter(Boolean)
      const anchor = c.anchor('chat', name)
      return html`${!anchor ? anchorTaken('chat', name) : ''}${raw(body)}<div class="wp-form-chat">
          ${raw(await chatThread(c, name, { form, choices, anchor }, title, height))}
        </div>`
    }
    // #chat:<name> goes to it (src/anchors.ts); in a box that shares its room, it takes its part
    // (base.css, and style.css for its inside)
    const id = c.anchor('chat', name)
    return html`<section class="wp-chat-block" data-chat="${name}" data-wp-fills${id ? html` id="${id}"` : ''}>
      ${!id ? anchorTaken('chat', name) : ''}${raw(body)}${raw(await chatThread(c, name, undefined, title, height, c.attrs.bare !== undefined ? 'bare' : undefined))}
    </section>`
  },
}

/** The chat at the bottom of every page (see `end`): for what is about none of its questions. */
export const PAGE_CHAT = 'pad'

/** That chat's block, named `name`, as `end` writes it. */
const padChat = (name: string) => `::chat[Questions or remarks about this pad]{name=${name}}`

/** An event of the pad's own chat, its name `pad` where it was `page`. */
const ownChatIsPad = (e: WpEvent): WpEvent => (e.data.chat === 'page' ? { ...e, data: { ...e.data, chat: 'pad' } } : e)

/**
 * The reader's seen flags of the chat at the bottom of every pad, under its old name (as 0.30 wrote
 * its title, and as it is now), which no pad's text holds for the step's `blocks` to carry.
 */
const endChatFlags = () => {
  const now = blockVersion('chat:pad', padChat('pad'))
  return new Map(
    ['::chat[Questions or remarks about this page]{name=page}', padChat('page')].map(text => [blockVersion('chat:page', text), now]),
  )
}

/** The plugin's migration steps (src/steps.ts). */
export const migrations = [
  step(1, "the pad's own chat is pad", {
    // after the log says pad: the seen flags carried below are found by their pad
    after: { workpad: 2 },
    events: {
      'chat:message': ownChatIsPad,
      'chat:new': ownChatIsPad,
      'workpad:flag': e => {
        const map = endChatFlags()
        const ids = e.data.ids
        if (!Array.isArray(ids) || !ids.some(id => map.has(id))) return e
        return { ...e, data: { ...e.data, ids: ids.map(id => map.get(id) ?? id) } }
      },
    },
    blocks: { chat: b => (b.attrs.name === 'page' ? { ...b, attrs: { ...b.attrs, name: 'pad' } } : b) },
    links: { '#chat:page': '#chat:pad' },
  }),
]

/**
 * How tall the chat is (ChatProps.height): its own `height` when it says one, else nothing, which
 * the chat reads as `auto`: as tall as its messages, wherever it is, the page scrolling them.
 */
function heightOf(c: DirectiveContext): string | null {
  const written = c.attrs.height
  if (written === undefined) return null
  const height = chatHeight(written)
  if (height) return height
  c.problem(
    `\`::chat\` reads \`height=${written}\` as nothing: it takes \`auto\`, \`stretch\`, or a length (\`24rem\`, \`60vh\`, \`400\` for px)`,
  )
  return null
}

/**
 * Whether a page's text could name a chat (or a form, whose chat it is) `name`: a `name=` or `id=`
 * of it, or `#name`. Without one it names none, and the page needs no parse to say so: most pages,
 * whose status asks this for every page.
 */
const mayName = (body: string, name: string) =>
  new RegExp(`(?:\\bname|\\bid)\\s*=\\s*["']?${name}(?![\\w-])|#${name}(?![\\w-])`).test(body)

/** `pad: false`: no chat at the bottom of every pad. */
export interface ChatOptions {
  pad?: boolean
}

export default function chatPlugin({ pad: pageChat = true }: ChatOptions = {}): Plugin {
  return definePlugin({
    name: 'chat',
    // a chat at the bottom of every page, for questions that are about none of its forms: not on a
    // repository's own files, nor on a page that turns it off (`plugins: { chat: false }` in its
    // frontmatter) or has a chat of that name already. It grows with its messages, as every chat
    // without a `height` (heightOf). Then, on every page, the list of chats whose
    // block is gone from it (gone.ts): talk that stays in the log has a place to be read and removed
    end(page, read) {
      const own = (page.frontmatter.plugins as Record<string, unknown> | undefined)?.chat
      const withChat =
        pageChat &&
        !page.id.startsWith('-/') &&
        own !== false &&
        !(mayName(page.body, PAGE_CHAT) && read.chatNames(page.body).includes(PAGE_CHAT))
      return `${withChat ? `${padChat(PAGE_CHAT)}\n\n` : ''}::${GONE_BLOCK}`
    },
    public: builtinPublic('chat'),
    // a picture pasted or dropped into a chat's box (uploads.ts): kept in .workpad/assets/chat/, and
    // served from there by its name, whatever the config's `files` shows of the project. No token,
    // as a chat message needs none: it runs nothing, only a picture is kept (its bytes checked), and
    // another site's page can't send one, since an image/* body asks a CORS preflight never answered
    setup: ctx => {
      return {
        routes: {
          // the list of chats whose block is gone (gone.ts) removes one, as `workpad chat prune` does.
          // The reader's own act on the page, as sending a message is: no token, as a page's events
          // need none, but never asked by another site's page
          'POST /prune': json(
            {
              description:
                "remove one chat's messages on a pad from the log, and the answers to the forms in them, as `workpad chat prune` does: `{ pad, chat }` → `{ messages, answers }`",
              auth: false,
              body: { pad: 'string', chat: 'string' },
            },
            ({ body, req }) => {
              const site = req.headers.get('sec-fetch-site')
              if (site && site !== 'same-origin' && site !== 'none') throw failure('only the pad itself removes a chat', 403)
              return pruneChat(path.join(ctx.project.wp, 'events.ndjson'), String(body.pad), String(body.chat), () => ctx.assetsDir)
            },
          ),
          'POST /upload': json(
            {
              description:
                'keep a picture for a chat message: the raw bytes, sent as image/png, image/jpeg, image/gif or image/webp, at most 20 MB, while the chat\'s pictures of the project take 256 MB at most together → { file, path, url }; `url` under the project\'s server, for `![](…)`',
              auth: false,
              raw: true,
            },
            async ({ req }) => {
              const type = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
              return storeUpload(ctx.project.wp, await readUpload(req), type)
            },
          ),
          'GET /upload': json(
            {
              description: 'a picture kept for a chat message, by its name (`?file=<name>`)',
              auth: false,
              query: { file: 'string' },
            },
            ({ query }) => {
              const file = uploadedFile(ctx.project.wp, query.file)
              if (!file) throw failure(`no picture ${String(query.file)}`, 404)
              const ext = file.slice(file.lastIndexOf('.') + 1)
              const type = Object.keys(IMAGE_TYPES).find(t => IMAGE_TYPES[t] === ext)!
              // a name is never given to another picture: the same name is the same picture, for good
              return new Response(fs.readFileSync(file), {
                headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' },
              })
            },
          ),
        },
      }
    },
    blocks: {
      chat: { ...chat, menu: { group: 'ask', summary: 'a conversation, on the pad or under a form' } },
      [THREAD_BLOCK]: thread,
      [GONE_BLOCK]: gone,
    },
    events: {
      'chat:message': {
        handOut: true,
        forReader: true,
        // the message itself (client.tsx draws each with its id), there whether its chat is folded or docked
        anchor: (_, e) => `message:${e.id}`,
        requires: ['chat', 'text'],
        description: 'a message in a chat: `{ chat, text }`, and `replaces` or `replyTo` (see below)',
      },
      'chat:new': {
        requires: ['chat', 'source'],
        description:
          "a chat's birth, once per chat on a pad: `{ chat, source }`, `source` `document` for a chat the pad's markdown draws (the server writes it when it first renders the pad with it), else the name of the plugin that opened it (see below)",
      },
    },
    commands: {
      prune: {
        description:
          "remove chats' messages from the log, and the answers to the forms in them, the pad kept: for a question taken off a pad, so its talk doesn't stay behind. Name the chats, or `--gone` for every chat whose block is no longer on the pad, the ones `workpad check` lists",
        args: '<pad|file> <chat> [<chat>…]',
        options: {
          gone: { type: 'boolean?', description: 'prune every chat whose block is gone from the pad, instead of naming them' },
        },
        async run(ctx) {
          const [target, ...named] = ctx.positionals
          const gone = ctx.options.gone === true
          if (!target || (!named.length && !gone) || (named.length && gone))
            throw new Error(
              'usage: workpad chat prune <pad|file> <chat> [<chat>…]\n       workpad chat prune <pad|file> --gone\n(name the chats or give --gone, not both)',
            )
          const page = ctx.pad(target)
          let chats = [...new Set(named)]
          if (gone) {
            // the render says which chats the page draws: the same a `workpad check` goes by (`check`, below)
            const res = await fetch(`${await ctx.server()}/api/wp/render?pad=${encodeURIComponent(page)}`)
            if (!res.ok) throw new Error(`no such pad: ${page}`)
            const { data = null } = (await res.json()) as { data?: unknown }
            chats = [...chatsGone(readEvents(ctx.eventsFile).events.filter(e => e.pad === page), chatsDrawn(data)).keys()]
            if (!chats.length) {
              console.log(`no chats gone on ${page}`)
              return
            }
          }
          for (const chat of chats) {
            const { messages, answers } = pruneChat(ctx.eventsFile, page, chat, () => ctx.assetsDir)
            console.log(
              `pruned ${messages} message${messages === 1 ? '' : 's'} of chat ${chat} on ${page}${answers ? `, and ${answers} answer${answers === 1 ? '' : 's'} to the forms in them` : ''}`,
            )
          }
        },
      },
    },
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
    migrations,
    archive: archiveChats,
    // messages gone for good (`workpad prune`, `destroy`): their pictures go with them (uploads.ts)
    removed: (events, ctx) => void removePictures(events, () => ctx.assetsDir),
    // a chat whose block is gone from the page (gone.ts): its talk is still in the log, listed after
    // the page, until it is back or pruned
    check: page =>
      [...chatsGone(page.events, chatsDrawn(page.data))].map(([chat, messages]) =>
        goneProblem(page.id, chat, messages.length),
      ),
  })
}

/**
 * Remove one chat's messages on a page from the log, the pictures they name (from `assets()`, the
 * chat's folder for its files), and the answers to the forms in them; how many messages and answers.
 */
function pruneChat(eventsFile: string, page: string, chat: string, assets: () => string) {
  const gone = pruneEvents(eventsFile, page, e => e.type === 'chat:message' && e.data?.chat === chat)
  removePictures(gone, assets)
  const messages = gone.length
  // the forms in the agent's messages there go with them: their answers (`<chat>/<name>`)
  const answers = prune(eventsFile, page, e => e.type.startsWith(`${chat}/`))
  return { messages, answers }
}

/**
 * An archived page's chats: each one's messages as the page showed them, a correction in its place;
 * one born about an event of the reader's (`about`: a comment) opening with that event's text, as it does on the page.
 */
function archiveChats(events: WpEvent[]) {
  const byChat = chatsByName(events)
  if (!byChat.size) return
  return [
    '## Chats',
    ...[...byChat].map(
      ([chat, list]) =>
        `### ${chat}\n\n${list
          .map(({ event: e }) => {
            // what it is about, as its chat's plugin says (src/chat-hooks.ts)
            const about = chatContext(e, events)?.say ?? ''
            return item(`${e.from === 'cli' ? 'agent' : 'you'}, ${when(e)}${about ? `, ${about}` : ''}`, String(e.data.text ?? ''))
          })
          .join('\n')}`,
    ),
  ].join('\n\n')
}
