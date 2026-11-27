// The opencode plugin that `whiteboard opencode install` writes to the project's
// `.opencode/plugins/whiteboard.js`. opencode loads it into its own process (under Bun), so it
// holds no whiteboard of its own: it runs the project's whiteboard, as `command`, and only carries
// between the two what opencode tells a plugin and what it lets one do:
// - `shell.env`: each command the agent runs gets its session in `OPENCODE_SESSION_ID`, so
//   `whiteboard new` claims the page for it; that session is followed from then on;
// - the channel (`whiteboard opencode channel`, one for the opencode process): told the sessions
//   to follow, it says the pong for a `whiteboard ping` in one, and once the agent confirmed it
//   each answer on its pages; these go into their session as a message once it is idle
//   (`session.promptAsync`), with the agent and model its reader last used, and the channel marks
//   the answers received once the message is in. At a turn's end it looks for new pages at once;
// - `session.idle`, with no answers to bring: `hook stop`; when something is left on its pages,
//   the session goes on once with what to do about it, and a session already sent on shows the
//   reader what is open (a toast) instead;
// - `chat.message`, a message from the reader: `hook prompt` (`hook session` for the first one of
//   a session this process sees) adds what it says to the message, as text the reader doesn't see.
// What the plugin sends itself starts with its marker, so it is told apart from the reader's.
import { ANSWERS_NOTE } from '../../src/agents.ts'

/** The plugin's source, running whiteboard as `command` (`['npx', '@bigmistqke/whiteboard']`). */
export const shimSource = (command: string[]) => `// Installed by \`whiteboard opencode install\`, which writes it again; \`whiteboard opencode uninstall\` removes it.
// It brings the reader's answers on this opencode session's whiteboard pages into it, and reminds
// the agent of what is open on them. See the opencode plugin of @bigmistqke/whiteboard.
import { spawn } from 'node:child_process'
import readline from 'node:readline'

const WHITEBOARD = ${JSON.stringify(command)}
const MARK = '[whiteboard]'
const ANSWERS_NOTE = ${JSON.stringify(ANSWERS_NOTE)}

export const Whiteboard = async ({ client, directory }) => {
  const env = session => ({ ...process.env, ...(session ? { OPENCODE_SESSION_ID: session } : {}) })

  /** Run a whiteboard opencode command for a session: what it printed ('' when it failed). */
  const run = (args, session) =>
    new Promise(resolve => {
      const child = spawn(WHITEBOARD[0], [...WHITEBOARD.slice(1), 'opencode', ...args], {
        cwd: directory,
        env: env(session),
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      let out = ''
      child.stdout.on('data', d => (out += d))
      child.on('error', () => resolve(''))
      child.on('close', code => resolve(code === 0 ? out.trim() : ''))
    })

  const known = new Set() // sessions the channel follows
  const busy = new Set() // sessions in a turn
  const sentOn = new Set() // sessions a reminder sent on, until the reader writes again
  const last = new Map() // the agent and model the reader last used, per session
  const held = new Map() // answers waiting for their session to be idle

  // the channel: one for this process, started on the first session there is
  let channel = null
  const tell = msg => channel?.stdin.write(JSON.stringify(msg) + '\\n')
  const follow = session => {
    if (!session || known.has(session)) return
    known.add(session)
    if (!channel) {
      channel = spawn(WHITEBOARD[0], [...WHITEBOARD.slice(1), 'opencode', 'channel'], {
        cwd: directory,
        env: env(),
        stdio: ['pipe', 'pipe', 'ignore'],
      })
      channel.on('error', () => (channel = null))
      readline.createInterface({ input: channel.stdout }).on('line', line => {
        let answer
        try {
          answer = JSON.parse(line)
        } catch {
          return
        }
        if (!answer.session) return
        held.set(answer.session, [...(held.get(answer.session) ?? []), answer])
        if (!busy.has(answer.session)) void bring(answer.session)
      })
      for (const s of known) tell({ follow: s })
      return
    }
    tell({ follow: session })
  }

  /** Send the session a message of the plugin's own; whether it went in. */
  const send = async (session, text) => {
    const { agent, model } = last.get(session) ?? {}
    try {
      const r = await client.session.promptAsync({
        path: { id: session },
        body: { ...(agent ? { agent } : {}), ...(model ? { model } : {}), parts: [{ type: 'text', text: MARK + ' ' + text }] },
      })
      return !r?.error
    } catch {
      return false
    }
  }

  /** The answers held for an idle session, as one message; whether there were any. */
  const bring = async session => {
    const answers = held.get(session)
    if (!answers?.length) return false
    held.delete(session)
    busy.add(session)
    const pongs = answers.filter(a => a.pong)
    const real = answers.filter(a => !a.pong)
    const text = [
      ...pongs.map(a => a.text),
      ...(real.length
        ? ['The reader answered on your whiteboard pages (received already):', ...real.map(a => '- ' + a.text), ANSWERS_NOTE]
        : []),
    ].join('\\n')
    if (await send(session, text)) {
      if (real.length) tell({ received: real.map(a => a.id) })
    } else held.set(session, [...answers, ...(held.get(session) ?? [])])
    return true
  }

  const toast = message =>
    client.tui?.showToast?.({ body: { message, variant: 'info' } }).catch?.(() => {})

  return {
    'shell.env': async (input, output) => {
      if (!input.sessionID) return
      output.env.OPENCODE_SESSION_ID = input.sessionID
      busy.add(input.sessionID)
      follow(input.sessionID)
    },

    'chat.message': async (input, output) => {
      const session = input.sessionID
      if (input.agent || input.model) last.set(session, { agent: input.agent, model: input.model })
      const ours = output.parts.some(p => p.type === 'text' && p.text?.startsWith(MARK))
      busy.add(session)
      if (ours) return
      sentOn.delete(session)
      const first = !known.has(session)
      follow(session)
      const context = await run(['hook', first ? 'session' : 'prompt'], session)
      if (!context) return
      output.parts.push({
        id: 'prt_' + Date.now().toString(16).padStart(12, '0') + Math.random().toString(36).slice(2, 16),
        sessionID: session,
        messageID: output.message.id,
        type: 'text',
        text: context,
        synthetic: true,
      })
    },

    event: async ({ event }) => {
      const session = event.properties?.sessionID
      if (!session) return
      // a turn ends: opencode says so twice (session.status idle, session.idle), once is acted on
      const idle =
        event.type === 'session.idle' || (event.type === 'session.status' && event.properties.status?.type === 'idle')
      if (event.type === 'session.status' && !idle) return void busy.add(session)
      if (!idle || !busy.has(session)) return
      busy.delete(session)
      if (!known.has(session)) return
      // pages it made this turn: the channel looks for them now, not at its next round
      tell({ follow: session })
      if (await bring(session)) return
      const left = await run(['hook', 'stop'], session)
      if (!left || busy.has(session)) return
      let said
      try {
        said = JSON.parse(left)
      } catch {
        return
      }
      if (sentOn.has(session)) return void toast(said.shown)
      sentOn.add(session)
      busy.add(session)
      if (!(await send(session, said.reason))) busy.delete(session)
    },
  }
}
`
