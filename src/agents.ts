// What the plugins of coding agents (claude-code, opencode) share: how the agent runs whiteboard,
// what their channels push into a session (the pong for `whiteboard ping`, an answer in one line),
// and what a session is reminded of about its pages, at two moments:
// - a turn ends (`stopReminder`): what is left on the session's pages that the agent should see to
//   before it ends its turn: questions nobody listens for, answers no agent received or that it was
//   given and didn't handle, chats where the reader wrote last;
// - the reader sends a message, or a session starts (`contextReminder`): the answers on its own
//   pages that no agent received are handed over, as a wait would, and count as received from then
//   on; at a start, also what is open on other sessions' pages, without handing it over.
// The plugin decides what to do with it: continue the turn once, add it to the message as context.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { CommandContext, PageStatus, WbEvent } from './define.ts'
import { CHAT_MESSAGE, statusLines, whose } from './status.ts'

const relFile = (file: string) => path.relative(process.cwd(), file) || file

/** What is open on a page, in short phrases; the command that picks it up comes last, once. */
const openOn = (p: PageStatus, options?: { waiting?: boolean }) => statusLines(p, relFile(p.file), options)

/** The one wait for these pages: a --page each. */
const waitOn = (pages: PageStatus[]) => `whiteboard wait ${pages.map(p => `--page ${relFile(p.file)}`).join(' ')}`

/** For a page nobody listens on: a channel the session has may bring the answers instead. */
const PING = 'run `whiteboard ping` if you haven\'t this session (answers may come to you); else'

/** The pages with something open, and of those the session's own. */
async function pagesOf(ctx: CommandContext, session: string | null) {
  const pages = await ctx.status()
  const busy = pages.filter(p => p.unreceived.length || p.open.length || p.unhandled.length || p.awaitingReply.length)
  return { busy, mine: busy.filter(p => session && p.owner === session) }
}

/**
 * A turn of `session` ends: nothing when its pages have nothing left for it; else what to tell the
 * agent to do before it ends its turn (`reason`), and what is open in one line, for the reader (`shown`).
 */
export async function stopReminder(
  ctx: CommandContext,
  session: string | null,
): Promise<{ reason: string; shown: string } | null> {
  const { mine } = await pagesOf(ctx, session)
  const loose = mine.filter(p => p.unheard.length || p.unreceived.length || p.unhandled.length || p.awaitingReply.length)
  if (!loose.length) return null
  // what is left, without the command line: the reason says what to do
  const said = (p: PageStatus) =>
    openOn(p, { waiting: false })
      .filter(l => !l.startsWith('→'))
      .join('; ')
  const shown = `whiteboard: ${loose.map(p => `${p.page}: ${said(p)}`).join(' · ')}`
  // what to do about each: wait for what nobody listens for, handle what it was given, reply in
  // the chats waiting for it. Pages to wait on: one wait for all of them, said once at the end
  const toWait = loose.filter(p => p.unheard.length || p.unreceived.length)
  const reason = loose
    .map(p => {
      const todo: string[] = []
      if (toWait.length === 1 && toWait[0] === p)
        todo.push(`${PING} run \`whiteboard wait --page ${relFile(p.file)}\` in the background`)
      if (p.unhandled.length)
        todo.push(
          `act on the answers you were given and reply in their chat, or \`whiteboard handled ${p.unhandled.map(e => e.id).join(' ')}\``,
        )
      if (p.awaitingReply.length)
        todo.push(`reply in the chat${p.awaitingReply.length > 1 ? 's' : ''} ${p.awaitingReply.join(', ')}`)
      return `On your whiteboard page ${p.page}: ${said(p)}.${todo.length ? ` Before ending your turn: ${todo.join('; ')}.` : ''}`
    })
    .concat(
      toWait.length > 1
        ? [`Before ending your turn, ${PING} run one wait for these pages in the background: \`${waitOn(toWait)}\`.`]
        : [],
    )
    .join('\n')
  return { reason, shown }
}

/**
 * The reader sent `session` a message (`prompt`), or it starts (`session`): the context to give the
 * agent, '' for none. Answers on its own pages that no agent received are handed over here, as a
 * wait would, and count as received from then on; the agent still handles each (replies, or marks
 * it handled). Those received before and not handled are named, not repeated in full. Only the page
 * itself: a page below it may be another session's.
 */
export async function contextReminder(
  ctx: CommandContext,
  session: string | null,
  moment: 'prompt' | 'session',
): Promise<string> {
  const { busy, mine } = await pagesOf(ctx, session)
  const out: string[] = []
  for (const p of mine) {
    const handed: WbEvent[] = []
    await ctx.handOut({ page: p.page, exact: true }, e => handed.push(e), { follow: false, unreceived: true })
    if (handed.length) {
      out.push(
        `Answers on your page ${p.page} (${relFile(p.file)}) that no agent received yet; they are yours now: reply in their chat, or \`whiteboard handled <id>\` once you acted on one:`,
      )
      for (const e of handed) out.push(JSON.stringify(e))
    }
    if (p.unhandled.length)
      out.push(
        `Answers on your page ${p.page} you were handed and haven't handled: ${p.unhandled.map(e => `${e.type} ${e.id}`).join(', ')}. Reply in their chat, or \`whiteboard handled <id>\` once you acted on one.`,
      )
    if (p.awaitingReply.length)
      out.push(
        `Waiting for your reply on ${p.page}: the chat${p.awaitingReply.length > 1 ? 's' : ''} ${p.awaitingReply.join(', ')}.`,
      )
    if (p.unheard.length) out.push(`Nobody listens for ${p.unheard.join(', ')} on your page ${p.page}.`)
  }
  // one wait for every page nobody listens on
  const unheard = mine.filter(p => p.unheard.length)
  if (unheard.length) out.push(`To get their answers, ${PING} run \`${waitOn(unheard)}\` in the background: one wait for all of them.`)
  if (moment === 'session') {
    // a new session may carry on work another one started: say what is open elsewhere, without handing it over
    const others = busy.filter(p => !mine.includes(p))
    if (others.length) {
      out.push(
        "Other pages in this whiteboard project with something open (not this session's; their answers stay for whoever waits on them):",
      )
      for (const p of others) out.push(`- ${p.page} (${whose(p, session)}): ${openOn(p).join(' ')}`)
    }
  }
  return out.join('\n')
}

/** One line per answer, for a message pushed into a session: what the reader did, in words. */
export function describe(e: WbEvent): string {
  const d = (e.data ?? {}) as Record<string, unknown>
  if (e.type === CHAT_MESSAGE) return `chat ${d.chat}: "${d.text}"`
  if (e.type === 'comments:new') return `comment on "${d.quote ?? d.at ?? ''}": "${d.text}"`
  // what was chosen or written; the button only when it is the answer itself (no fields)
  const fields = Object.entries(d).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length))
  const said = fields.map(([k, v]) => (fields.length === 1 ? JSON.stringify(v) : `${k}: ${JSON.stringify(v)}`))
  if (said.length) return `form ${e.type}: ${said.join(', ')}`
  return `form ${e.type}: clicked ${e.action ?? 'send'}`
}

/**
 * How the agent runs whiteboard here: the project's own copy when it depends on it (the version it
 * pins, for everyone who clones it), else the one on the PATH, else from npm. The agent runs these
 * outside any node_modules/.bin; npx finds the project's copy, and names the package, since
 * `npx whiteboard` alone would fetch another one.
 */
export function whiteboardCommand(dir: string): string[] {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'node_modules', '@bigmistqke', 'whiteboard'))) return NPX
    if (path.dirname(d) === d) break
  }
  const onPath = spawnSync('sh', ['-c', 'command -v whiteboard'], { encoding: 'utf8' }).status === 0
  return onPath ? ['whiteboard'] : NPX
}
const NPX = ['npx', '@bigmistqke/whiteboard']

/** The pong a channel pushes into its session for `whiteboard ping`: what it means, and how to confirm it. */
export const pong = (code: string) =>
  `whiteboard: pong. Answers on your whiteboard pages will reach you like this message did, and count as received once they do: you need no \`whiteboard wait\`. Run \`whiteboard ping ${code}\` to confirm.`

/** An answer a channel pushes into its session, in one line: the page, what the reader did, how to see its question. */
export const answerLine = (e: WbEvent, again = false) =>
  `${e.page}: ${describe(e)}${again ? ' (received before, not handled yet)' : ''} (id ${e.id}; \`whiteboard thread ${e.id}\` shows it with its question)`

/** What to do about answers a channel brought: the same for every agent. */
export const ANSWERS_NOTE =
  'Act on each as on an answer from `whiteboard wait`. Then handle it: reply in its chat (`whiteboard append`), or `whiteboard handled <id>`.'
