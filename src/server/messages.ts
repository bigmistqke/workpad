/**
 * Caches the rendering of chat messages, by the event's id, until what they render from changes.
 *
 * A chat message renders the same as long as what it is rendered from stays: its text, where it is
 * (its page and chat, and for an agent's, the number its unnamed forms start from), the config
 * (each load renders anew) and which of the project's files are shown. Each is kept by its event's
 * id (a reader's by its text, which is all it is rendered from), so a page with a long chat
 * renders only what is new or edited; a message replaced by another goes once it is seen to be.
 * What a message's blocks read besides (a file beside the pages, the config's imports) changing
 * forgets them all (servedFileChanged, onSourceChange).
 */
import path from 'node:path'
import type { WpEvent } from '../define.ts'
import { readEvents } from '../events.ts'
import { html } from '../html.ts'
import type { LoadedConfig } from '../loader.ts'
import { formsIn } from '../pages/markdown.ts'
import { agentMessagesIn, isAgentMessage } from '../status.ts'
import { chatContext, inChatAbout } from '../chat-hooks.ts'
import type { FileFilter } from '../files.ts'
import type { ServerContext } from './context.ts'
import type { createRendering } from './rendering.ts'

export interface MessagesDeps {
  /** what the pages are rendered with (rendering.ts) */
  context: ReturnType<typeof createRendering>['context']
  /** whether it serves its files, and which (watching.ts): a message renders anew when they change */
  files(): boolean | null
  filter(): FileFilter
}

export function createMessages({ project, config }: ServerContext, deps: MessagesDeps) {
  type MessageRender = Awaited<ReturnType<NonNullable<LoadedConfig['pages']>['agentMessage']>>
  type ReaderRender = Awaited<ReturnType<NonNullable<LoadedConfig['pages']>['message']>>
  type BlocksRender = Awaited<ReturnType<NonNullable<LoadedConfig['pages']>['blocks']>>
  const MESSAGES_KEPT = 5000
  let messagesBy: unknown = null
  const agentRenders = new Map<string, { key: string; got: Promise<MessageRender> }>()
  const readerRenders = new Map<string, Promise<ReaderRender>>()
  const contextRenders = new Map<string, Promise<BlocksRender>>()
  function forgetMessages() {
    agentRenders.clear()
    readerRenders.clear()
    contextRenders.clear()
  }
  /** The kept renders, for `pages`: none kept from another config. */
  function messagesOf(pages: NonNullable<LoadedConfig['pages']>) {
    if (pages !== messagesBy) {
      forgetMessages()
      messagesBy = pages
    }
  }
  /** Keep `got` under `id`, the oldest let go past the limit; forgotten again if it fails. */
  function keep<T>(map: Map<string, T>, id: string, value: T, got: Promise<unknown>) {
    map.delete(id)
    if (map.size >= MESSAGES_KEPT) map.delete(map.keys().next().value!)
    map.set(id, value)
    got.catch(() => {
      if (map.get(id) === value) map.delete(id)
    })
  }

  /** A reader's message (a comment, a chat message) as HTML, rendered once per text. */
  function readerMessage(pages: NonNullable<LoadedConfig['pages']>, text: string): Promise<ReaderRender> {
    messagesOf(pages)
    let got = readerRenders.get(text)
    if (!got) keep(readerRenders, text, (got = pages.message(text, deps.context())), got)
    return got
  }

  /**
   * The agent's chat messages `ids`, each as a small page (Pages.agentMessage), from the log
   * `events`; null for an id that is no message of the agent's.
   */
  function agentMessages(pages: NonNullable<LoadedConfig['pages']>, events: WpEvent[], ids: string[]) {
    messagesOf(pages)
    const byId = new Map(events.map(e => [e.id, e]))
    // each chat's messages shown, and the number each one's unnamed forms start from: once per chat
    const chats = new Map<string, { firsts: Map<string, number>; next: number }>()
    const firstOf = (e: WpEvent) => {
      const chat = String(e.data.chat)
      const at = `${e.page}\0${chat}`
      let numbered = chats.get(at)
      if (!numbered) {
        const firsts = new Map<string, number>()
        let next = 1
        for (const x of agentMessagesIn(events, e.page, chat)) {
          firsts.set(x.id, next)
          next += formsIn(String(x.data.text ?? '')).filter(f => !f.name).length
        }
        // the messages another replaced are no longer asked for
        for (const x of events)
          if (x.page === e.page && isAgentMessage(x) && x.data.chat === chat && !firsts.has(x.id)) agentRenders.delete(x.id)
        chats.set(at, (numbered = { firsts, next }))
      }
      // a replaced message asked for all the same: numbered after the chat's others
      return numbered.firsts.get(e.id) ?? numbered.next
    }
    return ids.map(id => {
      const e = byId.get(id)
      if (!e || !isAgentMessage(e)) return null
      const chat = String(e.data.chat)
      const text = String(e.data.text ?? '')
      const first = firstOf(e)
      const key = JSON.stringify([text, e.page, chat, first, deps.files(), deps.filter().key])
      const kept = agentRenders.get(e.id)
      if (kept?.key === key) return kept.got
      const file = e.page.startsWith('-/')
        ? path.join(project.dir, e.page.slice(2))
        : path.join(project.pagesDir, `${e.page}.md`)
      const got = pages.agentMessage(text, deps.context(), { page: e.page, file, chat, first, prefix: `m${e.id}-` })
      keep(agentRenders, e.id, { key, got }, got)
      return got
    })
  }

  /**
   * The chat messages `ids` as Api.message draws them: the agent's as small pages (agentMessages),
   * and either side's with what its chat's plugin shows of it (PluginChats.context `show`, chat-hooks.ts)
   * drawn above its text, inside its bubble (`.wp-chat-context`), its blocks and all. The reader's
   * are drawn here only in a chat a plugin opened about an event of its own (inChatAbout: a note, a
   * comment), the opening event included: their markdown, as Api.markdown renders it, under the
   * context if any. Null for an id that is none of these.
   */
  function withContexts(pages: NonNullable<LoadedConfig['pages']>, events: WpEvent[], ids: string[]) {
    const agents = agentMessages(pages, events, ids)
    const byId = new Map(events.map(e => [e.id, e]))
    return ids.map(async (id, i) => {
      const e = byId.get(id)
      const own = agents[i]
      if (!e) return own
      const reader = !own && e.from !== 'cli' && typeof e.data.text === 'string' && inChatAbout(e, events)
      if (!own && !reader) return own
      const show = chatContext(e, events)?.show
      const main = own ? await own : { ...(await readerMessage(pages, String(e.data.text ?? ''))), islands: {} }
      if (!main || !show) return main
      const key = `${e.id}\0${show}`
      let got = contextRenders.get(key)
      if (!got) {
        const file = e.page.startsWith('-/') ? path.join(project.dir, e.page.slice(2)) : path.join(project.pagesDir, `${e.page}.md`)
        got = pages.blocks(show, deps.context(), { page: e.page, file, prefix: `c${e.id}-` })
        keep(contextRenders, key, got, got)
      }
      const shown = await got
      return {
        html: `<div class="wp-chat-context">${shown.html}</div>${main.html}`,
        islands: { ...shown.islands, ...main.islands },
        styles: [...new Set([...shown.styles, ...main.styles])],
      }
    })
  }

  /** Readers' messages (comments, chat) written in markdown, as HTML (Core.markdown). */
  async function markdown(texts: string[]) {
    const { pages } = await config()
    const out = await Promise.all(
      texts.map(t => (pages ? readerMessage(pages, t) : Promise.resolve({ html: String(html`${t}`), styles: [] }))),
    )
    return { html: out.map(o => o.html), styles: [...new Set(out.flatMap(o => o.styles))] }
  }

  /** The chat messages `ids` drawn (withContexts), together (Core.messages). */
  async function messages(ids: string[]) {
    const { pages } = await config()
    // its unnamed forms are numbered after those of the agent's earlier messages in the chat
    const out = pages ? await Promise.all(withContexts(pages, readEvents(project.eventsFile), ids)) : ids.map(() => null)
    return {
      html: out.map(o => o?.html ?? ''),
      islands: Object.assign({}, ...out.map(o => o?.islands ?? {})),
      styles: [...new Set(out.flatMap(o => o?.styles ?? []))],
    }
  }

  return { forget: forgetMessages, markdown, messages }
}
