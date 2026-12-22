/**
 * What the coding agents' plugins share.
 *
 * What the plugins of coding agents (claude, opencode) share: how the agent runs workpad,
 * what their channels push into a session (the pong for `workpad agent ping`, an answer in one line),
 * and what is left on the session's pages when a turn ends (`stopReminder`): questions nobody
 * listens for, answers no agent received or that it was given and didn't handle, chats where the
 * reader wrote last. The plugin continues the turn once with it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { AgentAnswer, AgentItem, CommandContext, Hearing, PageStatus, WpEvent } from './define.ts'
import { contextLine, repliedInChat, replyChat } from './chat-hooks.ts'
import { CHAT_MESSAGE, answersFor, chatsToReply, formOfChat, isAction, isQuiet, pressText, statusLines, subscriptions, toHandle, waitingOpen } from './status.ts'
import { read, receivedBy } from './events.ts'
import { turnStart } from './turns.ts'
import { isStale, line, running, span } from '../plugins/task/state.ts'

const relFile = (file: string) => path.relative(process.cwd(), file) || file

/** What is open on a page, in short phrases; the command that picks it up comes last, once. */
const openOn = (p: PageStatus, options?: { waiting?: boolean }) => statusLines(p, relFile(p.file), options)

/**
 * Who an agent session is on the boards: `WORKPAD_AGENT` when set (any harness can set it), else the
 * session its plugin knows. The command line resolves it the same way (after `--agent`).
 */
export const identity = (session: string | null): string | null => process.env.WORKPAD_AGENT || session

/** The one listen for these pages, stopping at the first answer: a --pad each. */
const waitOn = (pages: PageStatus[]) => `workpad listen --wait ${pages.map(p => `--pad ${relFile(p.file)}`).join(' ')}`

/** A confirmed channel takes these pages on: a --pad each, and it exits at once. */
const takeOn = (pages: PageStatus[]) => `workpad listen --channel ${pages.map(p => `--pad ${relFile(p.file)}`).join(' ')}`

/** For a page nobody listens on: a channel the session has may bring the answers instead. */
const PING =
  'run `workpad agent ping --wait` in the background if you haven\'t this session (answers may come to you; it ends when you confirmed the pong, or when none came); else'

/**
 * What a plugin can tell of its session's channel, for the reminder at a turn's end: `confirmed`
 * (its ping was), `possible` (set up, not confirmed), or `none` with how to get one. Without it
 * (a harness that can't tell) the reminder suggests the ping and then the listen, as it always did.
 */
export type ChannelState = { kind: 'confirmed' } | { kind: 'possible' } | { kind: 'none'; how: string }

/**
 * What to do about answers nobody listens for, in order, and only what can work in this session: a
 * channel that is possible is confirmed first (and nothing else, `ping --wait` says what then); with
 * none, how to get one, then the listen for a session that stays without; a confirmed channel takes
 * the pages on (`take`, `listen --channel`, which exits at once). `listen` is the sentence that
 * starts the wait ("run … in the background").
 */
const waitAdvice = (channel: ChannelState | undefined, listen: string, take: string): string => {
  if (!channel) return `${PING} ${listen}`
  if (channel.kind === 'possible')
    return "this session's channel is set up but not confirmed: run `workpad agent ping --wait` in the background to confirm it (it ends when you confirmed the pong, or when none came, and says what to do then)"
  if (channel.kind === 'none')
    return `this session has no channel: ${channel.how}; a session that stays without one: ${listen}`
  // confirmed: its channel brings answers, so a page it doesn't hear yet is taken on, not waited on
  return take
}


/**
 * The open forms of `page` whose chats talked (its own, or one written in it: formOfChat): a chat
 * message in one (either side's, not a quiet one: isQuiet) that `counts` (since the agent's last turn end, within a listen). Its reply may have decided the question,
 * and `--settles` would have closed it; the turn-end reminders mark them (talkedMark).
 */
export const talkedForms = (events: WpEvent[], page: string, open: string[], counts: (e: WpEvent) => boolean): string[] =>
  open.filter(name =>
    events.some(
      e =>
        e.page === page &&
        e.type === CHAT_MESSAGE &&
        !isQuiet(e) &&
        typeof e.data?.chat === 'string' &&
        formOfChat(e.data.chat, [name]) === name &&
        counts(e),
    ),
  )

/** Forms named for a reminder, those whose chat talked (talkedForms) marked so: short, it costs tokens. */
export const talkedMark = (names: string[], talked: string[]): string =>
  names.map(n => (talked.includes(n) ? `${n} (its chat talked: --settles if it decided it)` : n)).join(', ')

/**
 * A page's status as `agent`'s to see to, and what was waiting there before it came to hear it
 * (`before`). On a page it hears only from some event on (Hearing.fresh: through '*', no role),
 * what is its is what came after that, and what it was handed (received); a question nobody
 * listens for there isn't its to wait for. On a page it took up (made, showed, listened on, a role
 * entry naming it), all of it is its, and nothing is from before.
 */
export function waitingFor(
  p: PageStatus,
  events: WpEvent[],
  heard: Pick<Hearing, 'fresh'>,
  agent: string,
  had: ReadonlySet<string> = receivedBy(events, agent),
): { mine: PageStatus; before: AgentAnswer[] } {
  const from = heard.fresh(agent, p.page)
  const at = from ? events.findIndex(e => e.id === from) : -1
  if (at < 0) return { mine: p, before: [] }
  const later = new Set(events.slice(at + 1).map(e => e.id))
  // an answer by its event, a chat waiting for a reply by the reader's last message in it
  const its = (i: AgentItem) => later.has(i.id) || had.has(i.id)
  return {
    mine: { ...p, unheard: [], forAgent: p.forAgent.filter(its) },
    // in the log's order: the oldest first
    before: answersFor(p).filter(i => !its(i)),
  }
}

/** How long ago, in a word or two: `40 s`, `2 h`, `3 d`. */
const age = (ms: number) => (ms >= 2 * 86_400_000 ? `${Math.round(ms / 86_400_000)} d` : span(ms))

/**
 * What was waiting on the board before `agent` came to hear it through '*' (Hearing.fresh), said
 * once, when it confirms its channel: nothing of it is pushed to it. Per page, its title and what
 * waits (unanswered forms, the reader's chat messages, comments and answers, with the age of the
 * oldest), the command that takes the page up (its channel then brings those too), and the latest
 * one's id for `workpad thread`. Empty when nothing waits.
 */
export function backlogText(pages: PageStatus[], events: WpEvent[], heard: Pick<Hearing, 'fresh'>, agent: string, now = Date.now()): string {
  const had = receivedBy(events, agent)
  const lines: string[] = []
  for (const p of pages) {
    if (!heard.fresh(agent, p.page)) continue
    const { before } = waitingFor(p, events, heard, agent, had)
    const waiting = waitingOpen(p)
    if (!before.length && !waiting.length) continue
    const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
    const of = (list: AgentAnswer[], one: string, many?: string) =>
      list.length ? [`${counted(list.length, one, many)} (${age(now - Date.parse(list[0]!.since))})`] : []
    const chats = before.filter(e => e.type === CHAT_MESSAGE)
    // a plugin's event that wants a reply in a chat (EventSpec.replyIn) is a comment, its chat its thread
    const comments = before.filter(e => e.type !== CHAT_MESSAGE && repliedInChat(e.type))
    const answers = before.filter(e => !repliedInChat(e.type))
    const what = [
      ...(waiting.length ? [`${counted(waiting.length, 'open form')}`] : []),
      ...of(chats, 'chat message'),
      ...of(comments, 'comment'),
      ...of(answers, 'answer'),
    ]
    const latest = before.at(-1)
    lines.push(
      `- ${p.page}${p.title && p.title !== p.page ? ` "${p.title}"` : ''}: ${what.join(', ')} → \`workpad listen --channel --pad ${p.page}\`${latest ? `; latest: \`workpad thread ${latest.id}\`` : ''}`,
    )
  }
  if (!lines.length) return ''
  return [
    `Waiting from before you confirmed: not brought to you, and not yours to see to unless you take a pad up (its command; your channel then brings what waits there). It stays on its pad and in \`workpad status\`; ages are the oldest's. \`workpad thread <id>\` reads one.`,
    ...lines,
  ].join('\n')
}

/**
 * A turn of `session` ends: nothing when its pages have nothing left for it; else what to tell the
 * agent to do before it ends its turn (`reason`), and what is open in one line, for the reader (`shown`).
 */
export async function stopReminder(
  ctx: CommandContext,
  session: string | null,
  {
    inFlight = () => new Set(),
    channel,
  }: {
    /**
     * answers the session's channel sent that haven't reached it yet, out of the log: Claude Code
     * holds a channel's message while a turn runs, and gives it to the agent once the turn ends,
     * which starts a turn of its own. Holding this one up for them would send it on about an answer
     * it is about to get.
     */
    inFlight?: (log: WpEvent[]) => Set<string>
    /** what the plugin can tell of the session's channel (ChannelState), asked only when a reminder needs it */
    channel?: () => Promise<ChannelState>
  } = {},
): Promise<{ reason: string; shown: string } | null> {
  if (!session) return null
  const log = read(ctx.eventsFile).events
  // the open forms whose chat talked this turn: since its last end (turns.ts), when recorded. They
  // only mark a reminder that is said anyway: a chat that talked is no reason to go on by itself
  const since = turnStart(ctx.project.wp, session)
  const talkedOn = (p: PageStatus) =>
    since === null ? [] : talkedForms(log, p.page, waitingOpen(p), e => Date.parse(e.ts) > since)
  // on a page it hears only through '*', what it was handed or came after it came to hear it:
  // not what earlier sessions left waiting there (waitingFor)
  const heard = await ctx.hearing()
  // a session with no role and no subscription hears no page: no need to ask the server for one
  // (this runs after every turn, often under load)
  const hearsAny =
    heard.entries(session) !== null || subscriptions(log).some(s => s.by === session && !s.data?.unfollowed)
  const had = receivedBy(log, session)
  const arriving = inFlight(log)
  const mine = (hearsAny ? await ctx.status() : [])
    .filter(p => p.subscribers.includes(session))
    .map(p => waitingFor(p, log, heard, session, had).mine)
    // what is on its way to the session is no reason to hold the turn up (see `inFlight`): an answer
    // it was handed, or a chat whose last message from the reader is
    .map(p =>
      arriving.size
        ? { ...p, forAgent: p.forAgent.filter(i => !(arriving.has(i.id) && (i.kind === 'reply' || i.state === 'unhandled'))) }
        : p,
    )
  const loose = mine.filter(p => p.unheard.length || p.forAgent.length)
  // the session's task lists gone stale (plugins/task), on any page: it moved them last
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
  const toWait = loose.filter(p => p.unheard.length || answersFor(p, 'unreceived').length)
  // the channel only says how to wait, so it is asked only when there is something to wait for
  const state = toWait.length && channel ? await channel() : undefined
  const reason = loose
    .map(p => {
      const todo: string[] = []
      if (toWait.length === 1 && toWait[0] === p)
        todo.push(waitAdvice(
            state,
            `run \`workpad listen --wait --pad ${relFile(p.file)}\` in the background`,
            `its channel doesn't bring this pad's answers yet: run \`workpad listen --channel --pad ${relFile(p.file)}\` (it exits at once)`,
          ))
      const { answers, comments } = toHandle(p)
      if (answers.length)
        todo.push(
          `act on the answers you were given and reply in their chat, or \`workpad handled ${answers.map(e => e.id).join(' ')}\``,
        )
      if (comments.length)
        todo.push(`reply in the thread of the comment${comments.length > 1 ? 's' : ''} ${comments.map(e => e.id).join(', ')}`)
      const chats = chatsToReply(p)
      if (chats.length) todo.push(`reply in the chat${chats.length > 1 ? 's' : ''} ${chats.join(', ')}`)
      return `On your pad ${p.page}: ${said(p)}.${todo.length ? ` Before ending your turn: ${todo.join('; ')}.` : ''}`
    })
    .concat(
      toWait.length > 1
        ? [`Before ending your turn, ${waitAdvice(
            state,
            `run one listen for these pads in the background: \`${waitOn(toWait)}\``,
            `its channel doesn't bring these pads' answers yet: run \`${takeOn(toWait)}\` (it exits at once)`,
          )}.`]
        : [],
    )
    .concat(
      stale.map(
        p =>
          `Your task list ${p.id} on pad ${p.page} is stale (${line(p, now)}): log it (\`workpad task log ${p.page} ${p.id} "<line>"\`), or end it with \`workpad task done\` or \`task failed\`.`,
      ),
    )
    .join('\n')
  return { reason, shown }
}

/**
 * One line per answer, for a message pushed into a session: what the reader did, in words. A chat
 * message, and the event a plugin's chat opens with, say what they are about as the chat's plugin
 * says it (contextLine); `log` is the log, or a way to read it, for that.
 */
export function describe(e: WpEvent, log?: readonly WpEvent[] | (() => readonly WpEvent[])): string {
  const d = (e.data ?? {}) as Record<string, unknown>
  if (e.type === CHAT_MESSAGE) {
    const about = contextLine(e, log)
    return `chat ${d.chat}${about ? `, ${about}` : ''}: "${d.text}"`
  }
  // a nudge (a stale task list): it says itself what to do
  if (typeof d.nudge === 'string') return d.nudge
  // an action pressed: what to do, on which item (its data), and where
  if (isAction(e)) return pressText(e)
  if (e.type === 'form:settle') return `settled form ${d.form} from its chat${d.message ? `, with their message ${d.message}` : ''}`
  if (e.type === 'form:reopen') return `reopened form ${d.form}`
  // a plugin's event that wants a reply in a chat (EventSpec.replyIn: a comment): what it says,
  // what else it holds, and the chat to reply in
  const chat = replyChat(e)
  if (chat) {
    const { text, ...rest } = d
    // what its chat's plugin says it is about, else what it holds
    const about = contextLine(e, log)
    if (about) return `${e.type}, ${about}: "${text ?? ''}", reply in chat ${chat}`
    const held = Object.entries(rest)
      .filter(([, v]) => v !== '' && v != null)
      .map(([k, v]) => {
        const json = JSON.stringify(v)
        return `${k}: ${json.length > 60 ? `${json.slice(0, 59)}…` : json}`
      })
    return `${e.type}${held.length ? ` (${held.join(', ')})` : ''}: "${text ?? ''}", reply in chat ${chat}`
  }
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
  `workpad: pong. Answers on your workpad pads will reach you like this message did, from the moment you confirm, and count as received once they do: no \`workpad listen\` needs to run for them (\`workpad listen --channel --pad <pad>\` makes a pad yours, with what waits there). Run \`workpad agent ping ${code}\` to confirm: it says what was waiting from before.`

/** An answer a channel pushes into its session, in one line: the page, what the reader did, how to see its question. */
export const answerLine = (e: WpEvent, again = false, log?: readonly WpEvent[] | (() => readonly WpEvent[])) =>
  `${e.page}: ${describe(e, log)}${again ? ' (received before, not handled yet)' : ''} (id ${e.id}; \`workpad thread ${e.id}\` shows it with ${isAction(e) ? 'where it was pressed' : 'its question'})`

/**
 * An answer a channel brings from an ssh remote's page (its page named as here, `mini:rg/develop/
 * workpad-dev`, src/remote-relay.ts): as answerLine, with the commands that reach it, each with
 * `--pad`, since the event is in that remote's log, not this project's.
 */
export const remoteLine = (e: WpEvent) =>
  `${e.page}: ${describe(e)} (id ${e.id}; on a remote's pad: \`workpad thread ${e.id} --pad ${e.page}\` shows it with ${isAction(e) ? 'where it was pressed' : 'its question'}; reply with \`workpad append --pad ${e.page} …\`, or \`workpad handled ${e.id} --pad ${e.page}\`)`

/**
 * An answer a channel brings from a page no one follows (`workpad listen --unfollowed --channel`):
 * as answerLine, and under the shared server, the project it is in, where its commands run.
 */
export const unfollowedLine = (
  e: WpEvent,
  again: boolean,
  from: { project: string; url: string } | null,
  log?: readonly WpEvent[] | (() => readonly WpEvent[]),
) =>
  `${answerLine(e, again, log)}, on a pad no one follows${from ? `, in ${from.project} (${from.url}): run its workpad commands there` : ''}`

/**
 * The log of `file` as answerLine reads it for a chat message's context: read when asked, and again
 * only once the file changed (a channel brings many messages from one log).
 */
export function logReader(file: string): () => readonly WpEvent[] {
  let stamp = ''
  let events: readonly WpEvent[] = []
  return () => {
    let now = ''
    try {
      const st = fs.statSync(file)
      now = `${st.size}:${st.mtimeMs}`
    } catch {
      return []
    }
    if (now !== stamp) {
      events = read(file).events
      stamp = now
    }
    return events
  }
}

/** What to do about answers a channel brought: the same for every agent. */
export const ANSWERS_NOTE =
  'Act on each as on an answer from `workpad listen`, then handle it. A chat message or a comment: answer it in its chat or thread, whole (`workpad append`): the answer goes in the reply, not on the pad; change the pad only for what the talk settled, and end the reply with a link to the section you changed. A form\'s answer: a reply in its chat when you have something to say, else `workpad handled <id>`. Nothing more is needed.'
