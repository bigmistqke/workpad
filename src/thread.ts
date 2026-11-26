// `whiteboard thread <event id>`: an answer with its question. What an agent is handed (a wait's
// line, the channel's message) is the answer alone; to act on it, the agent needs what was asked and
// what was said around it. For a form's answer or a chat message: the page, the form as written
// under its heading (its options, the chosen ones marked), the answers given to it, and its chat, in
// order. Read from the page's markdown and the log, so it needs no server.
import type { WbEvent } from './define.ts'
import { fromReader, isQuestionName } from './status.ts'
import { chatForms, formSource } from './pages/markdown.ts'

const who = (e: WbEvent) => (fromReader(e) ? 'reader' : 'agent')
const when = (e: WbEvent) => e.ts.replace('T', ' ').slice(0, 16)
const indent = (text: string) =>
  text
    .split('\n')
    .map(l => `  ${l}`)
    .join('\n')

/** What was chosen or written in an answer, as the reader gave it. */
function said(e: WbEvent): string {
  const d = (e.data ?? {}) as Record<string, unknown>
  const fields = Object.entries(d).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length))
  const parts = fields.map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
  if (e.action && e.action !== 'send') parts.unshift(`pressed ${e.action}`)
  return parts.join(', ') || `pressed ${e.action ?? 'send'}`
}

/**
 * The form as written, each option the answer chose marked: `:radio[…]{name=x value=a}` is chosen
 * when the answer's `x` is `a` (or holds it, for a check).
 */
function marked(markdown: string, answer: WbEvent | undefined): string {
  if (!answer) return markdown
  const d = (answer.data ?? {}) as Record<string, unknown>
  return markdown
    .split('\n')
    .map(line => {
      const chosen = [...line.matchAll(/:(?:radio|check)\[[^\]]*\]\{([^}]*)\}/g)].some(m => {
        const name = /\bname=("([^"]*)"|(\S+))/.exec(m[1])
        const value = /\bvalue=("([^"]*)"|(\S+))/.exec(m[1])
        if (!name || !value) return false
        const got = d[name[2] ?? name[3]]
        const want = value[2] ?? value[3]
        return Array.isArray(got) ? got.map(String).includes(want) : String(got) === want
      })
      return chosen ? `${line}   ← chosen` : line
    })
    .join('\n')
}

/**
 * The thread of `id` on its page, as lines to print: the event, its form and its chat. `source` is
 * the page's markdown ('' when it is gone); `events` the page's events.
 */
export function thread(id: string, events: WbEvent[], source: string): string {
  const event = events.find(e => e.id === id)
  if (!event) throw new Error(`no event ${id}`)
  const d = (event.data ?? {}) as Record<string, unknown>
  // the form and chat it belongs to: a form's answer is its form's, whose chat is named after it; a
  // chat message is its chat's, which may be a form's
  const name = isQuestionName(event.type) ? event.type : typeof d.chat === 'string' ? d.chat : null
  const out: string[] = [`page ${event.page}`]
  if (!name) {
    out.push('', `${who(event)} ${when(event)} ${event.type} (${event.id}):`, indent(JSON.stringify(d)))
    return out.join('\n')
  }
  // a form in an agent's chat message (`<chat>/<name>`) is written there, not in the page; its chat is
  // the one that message is in
  const chat = name.includes('/') ? name.slice(0, name.indexOf('/')) : name
  const inChat = chat !== name ? chatForms(events, event.page, chat).find(f => f.name === name) : undefined
  const form = inChat ? { heading: null, markdown: inChat.markdown } : formSource(source, name)
  const answers = events.filter(e => e.type === name && fromReader(e))
  if (form) {
    out.push(
      '',
      `form ${name}${inChat ? `, in a message of the chat ${chat}` : form.heading ? `, under "${form.heading}"` : ''}:`,
      indent(marked(form.markdown, answers.includes(event) ? event : answers.at(-1))),
    )
  } else if (isQuestionName(event.type)) out.push('', `form ${name}: no longer on the page`)
  if (answers.length) {
    out.push('', answers.length > 1 ? 'answers:' : 'answer:')
    for (const a of answers) out.push(`  ${when(a)}${a.id === id ? ' (this one)' : ''}: ${said(a)}`)
  }
  // the chat, a correction in place of what it replaced
  const messages = events.filter(e => e.type === 'chat:message' && e.data?.chat === chat)
  const replaced = new Set(
    messages
      .map(m => m.data?.replaces)
      .filter(Boolean)
      .map(String),
  )
  const shown = messages.filter(m => !replaced.has(m.id))
  if (shown.length) {
    out.push('', `chat ${chat}:`)
    for (const m of shown)
      out.push(`  ${who(m)} ${when(m)}${m.id === id ? ' (this one)' : ''}:`, indent(indent(String(m.data?.text ?? ''))))
  }
  return out.join('\n')
}
