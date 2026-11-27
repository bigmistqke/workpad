// opencode, as a whiteboard plugin: the pages an agent session makes are claimed for that session,
// the reader's answers on them are brought into it, and it is reminded of what is open on them. In
// a config:
//
//   import opencode from '@bigmistqke/whiteboard/opencode'
//   export default defineConfig({ plugins: [opencode()] })
//
// `whiteboard opencode install` writes the plugin opencode loads, `.opencode/plugins/whiteboard.js`
// (shim.ts), and `uninstall` removes it. It runs this plugin's commands:
// - `channel`: one for the opencode process, which answers each session's `whiteboard ping` with a
//   pong, and once the agent confirmed it says each answer on the session's pages (channel.ts);
// - `hook stop` (a turn ends): what is left on the session's pages, as JSON, for the plugin to send
//   the session on once with, or show the reader;
// - `hook prompt` (the reader sends a message), `hook session` (the first one of a session): the
//   context the plugin adds to the message: the answers on its pages no agent received, which count
//   as received from then on, and at a start what is open on other sessions' pages.
//
// The plugin opencode loads puts the session in the environment of each command the agent runs,
// and of the hooks: `OPENCODE_SESSION_ID`, the session the core records when `whiteboard new`
// claims a page.
import fs from 'node:fs'
import path from 'node:path'
import type { CommandContext, Plugin } from '../../src/define.ts'
import { contextReminder, stopReminder, whiteboardCommand } from '../../src/agents.ts'
import { channel } from './channel.ts'
import { shimSource } from './shim.ts'

type Mode = 'stop' | 'prompt' | 'session'
const MODES: Mode[] = ['stop', 'prompt', 'session']

const session = () => process.env.OPENCODE_SESSION_ID || null

export default function opencode(): Plugin {
  return {
    name: 'opencode',
    session,
    commands: {
      hook: {
        description:
          "what the opencode plugin runs on an event: stop prints what is left on the session's pages (JSON, nothing when nothing is), prompt and session the context for the reader's message",
        args: '<stop|prompt|session>',
        async run(ctx) {
          const mode = ctx.positionals[0] as Mode
          if (!MODES.includes(mode)) throw new Error(`usage: whiteboard opencode hook <${MODES.join('|')}>`)
          // a hook that fails must not get in the way of the session it runs in: say why, and exit cleanly
          try {
            await hook(ctx, mode)
          } catch (err) {
            console.error(`whiteboard opencode hook ${mode}: ${(err as Error).message}`)
          }
        },
      },
      channel: {
        description:
          "what the opencode plugin starts once per opencode process: says each answer on the pages of the sessions it is told to follow, marks those brought in received",
        run: channel,
      },
      install: {
        description: 'write the plugin opencode loads for this project: .opencode/plugins/whiteboard.js',
        run: ctx => install(ctx.project.dir),
      },
      uninstall: {
        description: 'remove the plugin opencode loads for this project again',
        run: ctx => uninstall(ctx.project.dir),
      },
    },
  }
}

async function hook(ctx: CommandContext, mode: Mode) {
  if (mode === 'stop') {
    const left = await stopReminder(ctx, session())
    if (left) console.log(JSON.stringify(left))
    return
  }
  const context = await contextReminder(ctx, session(), mode)
  if (context) console.log(context)
}

const shimFile = (dir: string) => path.join(dir, '.opencode', 'plugins', 'whiteboard.js')
/** The first line of the file this plugin writes, so it removes only its own. */
const OURS = '// Installed by `whiteboard opencode install`'

function install(dir: string) {
  const file = shimFile(dir)
  const source = shimSource(whiteboardCommand(dir))
  if (fs.existsSync(file)) {
    const now = fs.readFileSync(file, 'utf8')
    if (!now.startsWith(OURS)) throw new Error(`${file} is not whiteboard's; move it out of the way first`)
    if (now === source) return console.log(`opencode plugin already installed: ${file}`)
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.tmp`, source)
  fs.renameSync(`${file}.tmp`, file)
  console.log(`opencode plugin written to ${file}; opencode loads it when it starts in this project`)
}

function uninstall(dir: string) {
  const file = shimFile(dir)
  if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').startsWith(OURS))
    return console.log(`no whiteboard opencode plugin at ${file}`)
  fs.rmSync(file)
  // the folders it made, when nothing else is in them
  for (const d of [path.dirname(file), path.dirname(path.dirname(file))])
    if (fs.readdirSync(d).length === 0) fs.rmdirSync(d)
  console.log(`opencode plugin removed from ${file}`)
}
