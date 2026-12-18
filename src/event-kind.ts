/**
 * Tells the kind of an event of the log, without loading the markdown stack.
 *
 * The kind of an event of the log, as the API gives it with each (state.ts, api.ts): apart from
 * state.ts, which reads what forms ask off their markdown, so the client library and the command
 * line tell an event's kind without loading the markdown stack (DESIGN.md, Load only what's needed).
 */
import type { WpEvent } from './define.ts'
import { CHAT_MESSAGE, fromReader, isQuestionName } from './status.ts'

/**
 * What an event is, for a stream that wants only some (`kind=answer,chat`): a reader's `answer` to a
 * question, a `chat` message (either side's), a `comment` (the comments plugin's), a `mark` the
 * core writes (`workpad:received`, `:handled`, `:hold`…), or `other` (a plugin's own).
 */
export type EventKind = 'answer' | 'chat' | 'comment' | 'mark' | 'other'

export const kindOf = (e: WpEvent): EventKind =>
  e.type === CHAT_MESSAGE
    ? 'chat'
    : e.type.startsWith('comments:')
      ? 'comment'
      : e.type.startsWith('workpad:')
        ? 'mark'
        : isQuestionName(e.type)
          ? fromReader(e)
            ? 'answer'
            : 'other'
          : 'other'
