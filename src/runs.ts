/**
 * Groups messages from the same author into runs, as a chat or a comment thread shows them.
 *
 * Runs of messages, as a chat or a comment thread shows them: messages one after another from the
 * same author, each written within a few minutes of the one before, are one run. Only the first of
 * a run says who wrote it and when; the rest sit close under it. A new author starts a new run, and
 * so does a pause longer than `RUN_GAP`, so the time stays readable.
 */

/** The longest pause within a run: a message written later than this after the one before starts a new run. */
export const RUN_GAP = 5 * 60_000

/** A message, as far as runs are concerned: who wrote it, and when (ms; none while still being sent). */
export interface RunMessage {
  from: string
  at?: number
}

/**
 * Whether `message` follows `before` in the same run. One still being sent counts as written `now`,
 * so it joins the run it is sent into.
 */
export function follows(before: RunMessage | undefined, message: RunMessage, now = Date.now()): boolean {
  if (!before || before.from !== message.from) return false
  return (message.at ?? now) - (before.at ?? now) <= RUN_GAP
}
