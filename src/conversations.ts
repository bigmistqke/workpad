/**
 * Lists the chats with messages across a project's live pages, the latest active first.
 *
 * The conversations going on in a project: each chat with messages on its live pages, the latest
 * active first, as the overview lists them above its pages (src/pages/conversations.ts). An
 * archived page left the pages and the log (src/archive.ts), so its chats are in none of it.
 */
import type { IndexChat, WpEvent } from './define.ts'
import { destinationOf, destinationUrl } from './destination.ts'
import { pageUrl, type StateSource } from './state.ts'
import { CHAT_MESSAGE, agentLabel, formOfChat, namesOf } from './status.ts'

/**
 * The first line of a message with text in it, as words: a link or a picture its text ("picture"
 * for one without), its markdown's marks of emphasis and code left out.
 */
const firstLine = (text: string): string =>
  (text.split('\n').find(l => l.trim()) ?? '')
    .replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => alt || 'picture')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]+/g, '')
    .trim()
    .slice(0, 200)

/** A project's chats with messages, from its status and log: the latest active first. */
export function conversationsOf(s: Pick<StateSource, 'base' | 'statuses' | 'events' | 'details'>): IndexChat[] {
  const statuses = new Map(s.statuses.map(p => [p.pad, p]))
  // each chat's messages as they show: a message a later one replaced (`replaces`) left out
  const replaced = new Set<string>()
  const byChat = new Map<string, WpEvent[]>()
  for (const e of s.events) {
    if (e.type !== CHAT_MESSAGE || !statuses.has(e.page) || typeof e.data?.chat !== 'string') continue
    if (e.data.replaces) replaced.add(String(e.data.replaces))
    const key = `${e.page}\n${e.data.chat}`
    byChat.set(key, [...(byChat.get(key) ?? []), e])
  }
  const names = namesOf(s.events)
  const chats: IndexChat[] = []
  for (const [key, messages] of byChat) {
    const [page, chat] = key.split('\n') as [string, string]
    const last = messages.findLast(m => !replaced.has(m.id) && typeof m.data.text === 'string' && m.data.text.trim())
    if (!last) continue
    const status = statuses.get(page)!
    // a chat gone from its page is an error to settle, not a conversation to go to
    if (status.dangling?.includes(chat)) continue
    const form = formOfChat(chat, status.asks)
    const label =
      chat === 'page' ? '' : form ? (s.details(page).find(d => d.name === form)?.question ?? form) : chat
    chats.push({
      pad: page,
      title: status.title,
      chat,
      label,
      url: destinationUrl(pageUrl(s.base, page), destinationOf(`chat:${chat}`, chat)),
      last: firstLine(String(last.data.text)),
      ts: Date.parse(last.ts),
      // what waits for the reader there: the page's attention that is one of the chat's messages
      unread: status.attention.filter(i => messages.some(m => m.id === i.id)).length,
      hears: status.subscribers.map(id => agentLabel(id, names)),
    })
  }
  return chats.toSorted((a, b) => b.ts - a.ts)
}
