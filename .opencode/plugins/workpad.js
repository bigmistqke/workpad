// Installed by `workpad opencode install`, which writes it again; `workpad opencode uninstall` removes it.
// It brings the reader's answers on this opencode session's workpad pages into it, and sends a
// turn that ends with something left on them on once. See the opencode plugin of @bigmistqke/workpad.
import { spawn } from 'node:child_process'
import readline from 'node:readline'

const WORKPAD = ["workpad"]
const MARK = '[workpad]'
const ANSWERS_NOTE = "Act on each as on an answer from `workpad listen`, then handle it. A chat message or a comment: answer it in its chat or thread, whole (`workpad append`): the answer goes in the reply, not on the page; change the page only for what the talk settled, and end the reply with a link to the section you changed. A form's answer: a reply in its chat when you have something to say, else `workpad handled <id>`. Nothing more is needed."

export const Workpad = async ({ client, directory }) => {
  const env = session => ({ ...process.env, ...(session ? { OPENCODE_SESSION_ID: session } : {}) })

  /** Run a workpad opencode command for a session: what it printed ('' when it failed). */
  const run = (args, session) =>
    new Promise(resolve => {
      const child = spawn(WORKPAD[0], [...WORKPAD.slice(1), 'opencode', ...args], {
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
  const tell = msg => channel?.stdin.write(JSON.stringify(msg) + '\n')
  const follow = session => {
    if (!session || known.has(session)) return
    known.add(session)
    if (!channel) {
      channel = spawn(WORKPAD[0], [...WORKPAD.slice(1), 'opencode', 'channel'], {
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
        ? ['The reader answered on your workpad pages (received already):', ...real.map(a => '- ' + a.text), ANSWERS_NOTE]
        : []),
    ].join('\n')
    if (await send(session, text)) {
      if (real.length) tell({ session, received: real.map(a => a.id) })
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
      busy.add(session)
      if (output.parts.some(p => p.type === 'text' && p.text?.startsWith(MARK))) return
      sentOn.delete(session)
      follow(session)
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
