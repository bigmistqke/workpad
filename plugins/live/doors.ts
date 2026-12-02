// What a live block's `ctx.wb` may call: the calls of the API client (`@bigmistqke/workpad/api`),
// those that read and those that write. The frame offers these, the server decides: a write only
// when the config grants it (`live: { wb: 'write' }`), from a browser that has the project's token.

/** `ctx.wb`'s reads: workpad's state as data. */
export const READS = [
  'projects',
  'pages',
  'status',
  'forms',
  'form',
  'chats',
  'events',
  'subscriptions',
  'agents',
  'listeners',
  'anchors',
] as const

/** `ctx.wb`'s writes. */
export const WRITES = ['writePage', 'hold', 'release', 'settle', 'handled'] as const

export type Mode = 'read' | 'write'

/** Why `ctx.wb.<method>` is refused, with the status to answer; null when it may go ahead. */
export function refusal(method: string, mode: Mode, authorized: boolean): { status: number; message: string } | null {
  const reads = (READS as readonly string[]).includes(method)
  const writes = (WRITES as readonly string[]).includes(method)
  if (!reads && !writes)
    return {
      status: 404,
      message: `ctx.wb.${method}: there is no such call; it reads with ${READS.join(', ')}, and writes with ${WRITES.join(', ')}`,
    }
  if (reads) return null
  if (mode !== 'write')
    return {
      status: 403,
      message: `ctx.wb.${method}: refused: this project's live blocks may only read (live: { wb: 'read' } in its config); live: { wb: 'write' } lets them write`,
    }
  if (!authorized)
    return {
      status: 403,
      message: `ctx.wb.${method}: refused: a write needs the project's token in this browser; open the page from a link the command line gives`,
    }
  return null
}
