/**
 * What the chat client's modules share: a message as the chat draws it, and a chat's title.
 */
import type { Delivery, WpEvent } from '@bigmistqke/workpad'
import type { ChatProps } from '../index'

export interface Message {
  id: string
  from: 'you' | 'agent'
  /**
   * an agent's: who wrote it, as the chat names it (authors.ts), and the agent's id (the event's
   * `by`), which tells its run and its colour; none when the log doesn't say which agent
   */
  name?: string
  by?: string
  text: string
  /** shown at once, but the server hasn't confirmed it yet */
  sending?: boolean
  /** the message as it is in the log, when it shows as a small page (Api.message): the agent's, or one with a context */
  event?: WpEvent
  /** status, not prose (`quiet: true`, src/status.ts isQuiet): no answer to the reader's message */
  quiet?: boolean
  /** the reader's message: where it went, said under it (see `messages`) */
  delivery?: Delivery
  /** when the server logged it (the event's `ts`); none while it is still being sent */
  at?: Date
  /** the first message of its day: a divider above it names the day */
  newDay?: boolean
  /** written by the same author soon after the one before (src/runs.ts): no header of its own */
  follows?: boolean
  /** text the reader wrote in a submit of the form, shown as theirs before the answer to it: no message of the chat's */
  asked?: boolean
}

/** A chat's title: its label, else its name; in a form, its name in the form (the form's own: the form's). */
export const chatTitle = (props: ChatProps) =>
  props.title ?? (props.form ? props.chat.slice(props.chat.lastIndexOf('/') + 1) : props.chat)
