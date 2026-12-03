// What the plugins of coding agents (claude, opencode) share: how the agent runs workpad,
// what their channels push into a session (the pong for `workpad agent ping`, an answer in one line),
// and what is left on the session's pages when a turn ends (`stopReminder`): questions nobody
// listens for, answers no agent received or that it was given and didn't handle, chats where the
// reader wrote last. The plugin continues the turn once with it.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { CommandContext, PageStatus, WpEvent } from './define.ts'
import { CHAT_MESSAGE, formOfChat, fromReader, isAction, pressText, statusLines, toHandle } from './status.ts'
import { read } from './events.ts'
import { turnStart } from './turns.ts'
import { isStale, line, running } from '../plugins/progress/state.ts'

const relFile = (file: string) => path.relative(process.cwd(), file) || file

/** What is open on a page, in short phrases; the command that picks it up comes last, once. */
const openOn = (p: PageStatus, options?: { waiting?: boolean }) => statusLines(p, relFile(p.file), options)

/**
 * Who an agent session is on the boards: `WORKPAD_AGENT` when set (any harness can set it), else the
 * session its plugin knows. The command line resolves it the same way (after `--agent`).
 */
export const identity = (session: string | null): string | null => process.env.WORKPAD_AGENT || session

/** The one listen for these pages, stopping at the first answer: a --page each. */
const waitOn = (pages: PageStatus[]) => `workpad listen --wait ${pages.map(p => `--page ${relFile(p.file)}`).join(' ')}`

/** For a page nobody listens on: a channel the session has may bring the answers instead. */
const PING =
  'run `workpad agent ping --wait` in the background if you haven\'t this session (answers may come to you; it ends when you confirmed the pong, or when none came); else'


/**
 * The open forms of `page` whose chats talked (its own, or one written in it: formOfChat): a chat
 * message in one (either side's) that `counts` (since the agent's last turn end, within a listen). Its reply may have decided the question,
 * and `--settles` would have closed it; the turn-end reminders mark them (talkedMark).
 */
export const talkedForms = (events: WpEvent[], page: string, open: string[], counts: (e: WpEvent) => boolean): string[] =>
  open.filter(name =>
    events.some(
      e =>
        e.page === page &&
        e.type === CHAT_MESSAGE &&
        typeof e.data?.chat === 'string' &&
        formOfChat(e.data.chat, [name]) === name &&
        counts(e),
    ),
  )

/** Forms named for a reminder, those whose chat talked (talkedForms) marked so: short, it costs tokens. */
export const talkedMark = (names: string[], talked: string[]): string =>
  names.map(n => (talked.includes(n) ? `${n} (its chat talked: --settles if it decided it)` : n)).join(', ')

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
  const log = read(ctx.eventsFile).events
  // what is on its way to the session is no reason to hold the turn up (see `inFlight`)
  const events = inFlight.size ? log : []
  // the open forms whose chat talked this turn: since its last end (turns.ts), when recorded. They
  // only mark a reminder that is said anyway: a chat that talked is no reason to go on by itself
  const since = turnStart(ctx.project.wp, session)
  const talkedOn = (p: PageStatus) =>
    since === null ? [] : talkedForms(log, p.page, p.open, e => Date.parse(e.ts) > since)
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
  // the session's progress gone stale (plugins/progress), on any page: it moved it last
  const now = Date.now()
  const stale = running(log).filter(p => p.by === session && isStale(p, now))
  if (!loose.length && !stale.length) return null
  // what is left, without the command line: the reason says what to do
  const said = (p: PageStatus) => {
    const lines = openOn(p, { waiting: false }).filter(l => !l.startsWith('→'))
    const these = talkedOn(p)
    if (these.length) lines.push(`still open: ${talkedMark(these, these)}`)
    return lines.join('; ')
  }
  const shown = `workpad: ${[
    ...loose.map(p => `${p.page}: ${said(p)}`),
    ...stale.map(p => `${p.page}: ${line(p, now)}`),
  ].join(' · ')}`
  // what to do about each: wait for what nobody listens for, handle what it was given, reply in
  // the chats waiting for it. Pages to wait on: one wait for all of them, said once at the end
  const toWait = loose.filter(p => p.unheard.length || p.unreceived.length)
  const reason = loose
    .map(p => {
      const todo: string[] = []
      if (toWait.length === 1 && toWait[0] === p)
        todo.push(`${PING} run \`workpad listen --wait --page ${relFile(p.file)}\` in the background`)
      const { answers, comments } = toHandle(p)
      if (answers.length)
        todo.push(
          `act on the answers you were given and reply in their chat, or \`workpad handled ${answers.map(e => e.id).join(' ')}\``,
        )
      if (comments.length)
        todo.push(`reply in the thread of the comment${comments.length > 1 ? 's' : ''} ${comments.map(e => e.id).join(', ')}`)
      if (p.awaitingReply.length)
        todo.push(`reply in the chat${p.awaitingReply.length > 1 ? 's' : ''} ${p.awaitingReply.join(', ')}`)
      return `On your workpad page ${p.page}: ${said(p)}.${todo.length ? ` Before ending your turn: ${todo.join('; ')}.` : ''}`
    })
    .concat(
      toWait.length > 1
        ? [`Before ending your turn, ${PING} run one listen for these pages in the background: \`${waitOn(toWait)}\`.`]
        : [],
    )
    .concat(
      stale.map(
        p =>
          `Your progress ${p.id} on workpad page ${p.page} is stale (${line(p, now)}): move it (\`workpad progress ${p.page} ${p.id} <n>/<total> "<note>"\`), or end it with \`done\` or \`failed\`.`,
      ),
    )
    .join('\n')
  return { reason, shown }
}

/** One line per answer, for a message pushed into a session: what the reader did, in words. */
export function describe(e: WpEvent): string {
  const d = (e.data ?? {}) as Record<string, unknown>
  if (e.type === CHAT_MESSAGE) return `chat ${d.chat}: "${d.text}"`
  // a nudge (a stale progress): it says itself what to do
  if (typeof d.nudge === 'string') return d.nudge
  // an action pressed: what to do, on which item (its data), and where
  if (isAction(e)) return pressText(e)
  if (e.type === 'form:settle') return `settled form ${d.form} from its chat${d.message ? `, with their message ${d.message}` : ''}`
  if (e.type === 'form:reopen') return `reopened form ${d.form}`
  if (e.type === 'comments:new') return `comment on "${d.quote ?? d.at ?? ''}": "${d.text}"`
  // what was chosen or written; the button only when it is the answer itself (no fields)
  const fields = Object.entries(d).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length))
  const said = fields.map(([k, v]) => (fields.length === 1 ? JSON.stringify(v) : `${k}: ${JSON.stringify(v)}`))
  if (said.length) return `form ${e.type}: ${said.join(', ')}`
  return `form ${e.type}: clicked ${e.action ?? 'send'}`
}

/**
 * How the agent runs workpad here: the project's own copy when it depends on it (the version it
 * pins, for everyone who clones it), else the one on the PATH, else from npm. The agent runs these
 * outside any node_modules/.bin; npx finds the project's copy, and names the package, since
 * `npx workpad` alone would fetch another one.
 */
export function workpadCommand(dir: string): string[] {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'node_modules', '@bigmistqke', 'workpad'))) return NPX
    if (path.dirname(d) === d) break
  }
  const onPath = spawnSync('sh', ['-c', 'command -v workpad'], { encoding: 'utf8' }).status === 0
  return onPath ? ['workpad'] : NPX
}
const NPX = ['npx', '@bigmistqke/workpad']

/** The pong a channel pushes into its session for `workpad agent ping`: what it means, and how to confirm it. */
export const pong = (code: string) =>
  `workpad: pong. Answers on your workpad pages will reach you like this message did, and count as received once they do: no \`workpad listen\` needs to run for them (\`workpad listen --channel\` makes more pages yours). Run \`workpad agent ping ${code}\` to confirm.`

/** An answer a channel pushes into its session, in one line: the page, what the reader did, how to see its question. */
export const answerLine = (e: WpEvent, again = false) =>
  `${e.page}: ${describe(e)}${again ? ' (received before, not handled yet)' : ''} (id ${e.id}; \`workpad thread ${e.id}\` shows it with ${isAction(e) ? 'where it was pressed' : 'its question'})`

/**
 * An answer a channel brings from a page no one follows (`workpad listen --unfollowed --channel`):
 * as answerLine, and under the shared server, the project it is in, where its commands run.
 */
export const unfollowedLine = (e: WpEvent, again: boolean, from: { project: string; url: string } | null) =>
  `${answerLine(e, again)}, on a page no one follows${from ? `, in ${from.project} (${from.url}): run its workpad commands there` : ''}`

/** What to do about answers a channel brought: the same for every agent. */
export const ANSWERS_NOTE =
  'Act on each as on an answer from `workpad listen`, then handle it. A chat message or a comment: answer it in its chat or thread, whole (`workpad append`): the answer goes in the reply, not on the page; change the page only for what the talk settled, and end the reply with a link to the section you changed. A form\'s answer: a reply in its chat when you have something to say, else `workpad handled <id>`. Nothing more is needed.'
