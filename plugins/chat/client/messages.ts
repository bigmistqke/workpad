/**
 * A chat's messages in order, as the chat draws them.
 */
import { createMemo } from 'solid-js'
import { useWorkpad } from '@bigmistqke/workpad/solid'
import type { WpEvent } from '@bigmistqke/workpad'
import type { ChatProps } from '../index'
import { authorName } from '../authors'
import { dayStarts } from '../time'
import { follows } from '../../../src/runs.ts'
import type { Message } from './types'

/**
 * What the reader wrote in a submit of a form: every text in it that is not one of the form's
 * choices (also from a field the form no longer has).
 */
function written(submit: WpEvent, choiceNames: string[]) {
  const choices = new Set(choiceNames)
  return Object.entries(submit.data)
    .filter(([k, v]) => !choices.has(k) && typeof v === 'string' && v.trim())
    .map(([, v]) => String(v).trim())
    .join('\n\n')
}

export function useMessages(props: ChatProps, chat: ReturnType<ReturnType<typeof useWorkpad>['chat']>) {
  const wp = useWorkpad()
  // The chat's messages in order. A message can take the place of an earlier one (`replaces` its
  // id), to correct it. Under a form, a message can answer something the reader wrote in a submit
  // of the form (`replyTo` its id): that text shows as theirs, right before the answer.
  const messages = createMemo((): Message[] => {
    const events = wp.events()
    const out: Message[] = []
    // (src/chat-model.ts: a replaced message left out; a chat born about an event of the reader's,
    // `chat:new` with `about`, a comment whose thread the chat is, opens with that event's text)
    // a chat a plugin opened about an event of its own (a note, a comment): the reader's messages are
    // drawn by the server too, for what the plugin shows in them (PluginChats.context, chat-hooks.ts)
    const birth = events.find(e => e.type === 'chat:new' && e.data.chat === props.chat)
    // the birth in the log, not still on its way: the server draws a message as one about an event
    // only once it has the chat's birth, and draws '' before (a comment's chat is sent after it)
    const about =
      !!birth && !birth.sending && typeof birth.data.about === 'string' && !!birth.data.source && birth.data.source !== 'document'
    for (const m of chat.messages()) {
      if (m.opening) {
        out.push({ id: m.id, from: 'you', text: m.text, sending: m.sending, at: m.at, ...(about && !m.sending && { event: m.event }) })
        continue
      }
      const e = m.event
      const to =
        props.form && e.data.replyTo ? events.find(x => x.id === e.data.replyTo && x.type === props.form) : undefined
      const asked = to ? written(to, props.choices) : ''
      if (to && asked && !out.some(x => x.id === to.id))
        out.push({ id: to.id, from: 'you', text: asked, at: new Date(to.ts), asked: true })
      const agent = m.from === 'agent'
      out.push({
        id: m.id,
        from: agent ? 'agent' : 'you',
        ...(agent && { name: authorName(e), by: e.by }),
        text: m.text,
        sending: m.sending,
        // as a small page (Api.message): the agent's; the reader's too once the log has it, in a chat
        // a plugin opened about an event of its own
        event: agent || (about && !m.sending) ? e : undefined,
        ...(m.quiet && { quiet: true }),
        at: m.at,
      })
    }
    // Where the reader's messages went, said quietly under the one it is about: their latest, while
    // the agent hasn't answered after it (an answer says it all), and any no agent received for long
    const delivery = wp.delivery()
    // (a quiet message of the agent's, a tool call or a status line, is no answer)
    const lastAgent = out.findLastIndex(m => m.from === 'agent' && !m.quiet)
    const lastOwn = out.findLastIndex(m => m.from === 'you' && !m.sending)
    // where a new day starts, from the message before it: a divider there names the day
    const starts = dayStarts(out.map(m => m.at ?? null))
    const now = Date.now()
    return out.map((m, i) => {
      const d = m.from === 'you' && !m.sending ? delivery.get(m.id) : undefined
      // a run of one author's messages: only its first says who and when; a new day starts a run,
      // and so does another agent, two agents talking in a chat being two authors
      const run = (x: Message) => ({ from: x.from === 'agent' ? `agent:${x.by ?? ''}` : x.from, at: x.at?.getTime() })
      const together = !starts[i] && i > 0 && follows(run(out[i - 1]), run(m), now)
      const shown = starts[i] ? { ...m, newDay: true } : together ? { ...m, follows: true } : m
      return d && (d.state === 'late' || (i === lastOwn && i > lastAgent)) ? { ...shown, delivery: d } : shown
    })
  })
  return messages
}
