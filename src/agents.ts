// What the plugins of coding agents (claude, opencode) share: how the agent runs whiteboard,
// what their channels push into a session (the pong for `whiteboard agent ping`, an answer in one line),
// and what is left on the session's pages when a turn ends (`stopReminder`): questions nobody
// listens for, answers no agent received or that it was given and didn't handle, chats where the
// reader wrote last. The plugin continues the turn once with it.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { CommandContext, PageStatus, WbEvent } from './define.ts'
import { CHAT_MESSAGE, fromReader, statusLines } from './status.ts'
import { read } from './events.ts'

const relFile = (file: string) => path.relative(process.cwd(), file) || file

/** What is open on a page, in short phrases; the command that picks it up comes last, once. */
const openOn = (p: PageStatus, options?: { waiting?: boolean }) => statusLines(p, relFile(p.file), options)

/**
 * Who an agent session is on the boards: `WHITEBOARD_AGENT` when set (any harness can set it), else the
 * session its plugin knows. The command line resolves it the same way (after `--agent`).
 */
export const identity = (session: string | null): string | null => process.env.WHITEBOARD_AGENT || session

/** The one listen for these pages, stopping at the first answer: a --page each. */
const waitOn = (pages: PageStatus[]) => `whiteboard listen --wait ${pages.map(p => `--page ${relFile(p.file)}`).join(' ')}`

/** For a page nobody listens on: a channel the session has may bring the answers instead. */
const PING = 'run `whiteboard agent ping` if you haven\'t this session (answers may come to you); else'


/**
 * A turn of `session` ends: nothing when its pages have nothing left for it; else what to tell the
 * agent to do before it ends its turn (`reason`), and what is open in one line, for the reader (`shown`).
 */
export async function stopReminder(
  ctx: CommandContext,
  session: string | null,
  /**
   * answers the session's channel sent that haven't reached it yet: Claude Code holds a channel's
   * message while a turn runs, and gives it to the agent once the turn ends, which starts a turn of
   * its own. Holding this one up for them would send it on about an answer it is about to get.
   */
  inFlight: Set<string> = new Set(),
): Promise<{ reason: string; shown: string } | null> {
  if (!session) return null
  // what is on its way to the session is no reason to hold the turn up (see `inFlight`)
  const events = inFlight.size ? read(ctx.eventsFile).events : []
  const mine = (await ctx.status())
    .filter(p => p.subscribers.includes(session))
    .map(p => {
      if (!inFlight.size) return p
      // the chats whose last message from the reader is on its way
      const lastFromReader = new Map<string, string>()
      for (const e of events)
        if (e.page === p.page && e.type === CHAT_MESSAGE && fromReader(e)) lastFromReader.set(String(e.data?.chat), e.id)
      return {
        ...p,
        unhandled: p.unhandled.filter(e => !inFlight.has(e.id)),
        awaitingReply: p.awaitingReply.filter(chat => !inFlight.has(lastFromReader.get(chat) ?? '')),
      }
    })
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
        todo.push(`${PING} run \`whiteboard listen --wait --page ${relFile(p.file)}\` in the background`)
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
        ? [`Before ending your turn, ${PING} run one listen for these pages in the background: \`${waitOn(toWait)}\`.`]
        : [],
    )
    .join('\n')
  return { reason, shown }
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

/** The pong a channel pushes into its session for `whiteboard agent ping`: what it means, and how to confirm it. */
export const pong = (code: string) =>
  `whiteboard: pong. Answers on your whiteboard pages will reach you like this message did, and count as received once they do: no \`whiteboard listen\` needs to run for them (\`whiteboard listen --channel\` makes more pages yours). Run \`whiteboard agent ping ${code}\` to confirm.`

/** An answer a channel pushes into its session, in one line: the page, what the reader did, how to see its question. */
export const answerLine = (e: WbEvent, again = false) =>
  `${e.page}: ${describe(e)}${again ? ' (received before, not handled yet)' : ''} (id ${e.id}; \`whiteboard thread ${e.id}\` shows it with its question)`

/** What to do about answers a channel brought: the same for every agent. */
export const ANSWERS_NOTE =
  'Act on each as on an answer from `whiteboard listen`. Then handle it with one of: a reply in its chat (`whiteboard append`), when you have something to say; else `whiteboard handled <id>`. Nothing more is needed.'
