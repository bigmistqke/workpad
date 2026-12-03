// What a live block may ask of workpad's API (`@workpad/…`, src/reach.ts): the calls that read, with
// GET, and those that write, with POST, as the API client (`@bigmistqke/workpad/api`) makes them.
// The page carries a block's request only when it is one of these; a write only when the config grants
// it (`live: { workpad: 'write' }`), and then the server still wants the project's token in the reader's
// browser.

/** `GET @workpad/<call>`: workpad's state as data (`stream` as server-sent events, for an EventSource). */
export const READS = [
  'projects',
  'pages',
  'status',
  'forms',
  'chats',
  'events',
  'stream',
  'subscriptions',
  'agents',
  'listeners',
  'anchors',
  'page',
] as const

/** `POST @workpad/<call>`, with a JSON body as the API takes it. */
export const WRITES = ['forms/hold', 'forms/release', 'forms/settle', 'handled', 'page'] as const

export type Mode = 'read' | 'write'

/** Why `<method> @workpad/<call>` is refused; null when the page may carry it. */
export function refusal(method: string, call: string, mode: Mode): string | null {
  const m = method.toUpperCase()
  const reads = m === 'GET' && (READS as readonly string[]).includes(call)
  const writes = m === 'POST' && (WRITES as readonly string[]).includes(call)
  if (!reads && !writes)
    return `${m} @workpad/${call}: there is no such call; it reads with GET of ${READS.join(', ')}, and writes with POST to ${WRITES.join(', ')}`
  if (reads) return null
  if (mode !== 'write')
    return `${m} @workpad/${call}: refused: this project's live blocks may only read (live: { workpad: 'read' } in its config); live: { workpad: 'write' } lets them write`
  return null
}
