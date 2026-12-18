/**
 * The opencode plugin: subscribes a session to its pages and brings the reader's answers into it.
 *
 * opencode, as a workpad plugin: an agent session is subscribed to the pages it makes,
 * the reader's answers on them are brought into it, and a turn that ends with something left on
 * them goes on once. In a config:
 *
 *   import opencode from '@bigmistqke/workpad/opencode'
 *   export default defineConfig({ plugins: [opencode()] })
 *
 * `workpad opencode install` writes the plugin opencode loads, `.opencode/plugins/workpad.js`
 * (shim.ts), and `uninstall` removes it. It runs this plugin's commands:
 * - `channel`: one for the opencode process, which answers each session's `workpad agent ping` with a
 *   pong, and once the agent confirmed it says each answer on the session's pages (channel.ts);
 * - `hook stop` (a turn ends): what is left on the session's pages, as JSON, for the plugin to send
 *   the session on once with, or show the reader.
 *
 * The plugin opencode loads puts the session in the environment of each command the agent runs,
 * and of the hooks: `OPENCODE_SESSION_ID`, the session the core records when `workpad new`
 * subscribes it to a page.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from '../../src/define.ts'
import { identity, stopReminder, workpadCommand } from '../../src/agents.ts'
import { recordTurn } from '../../src/turns.ts'
import { channel } from './channel.ts'
import { shimSource } from './shim.ts'

const session = () => process.env.OPENCODE_SESSION_ID || null

export default function opencode(): Plugin {
  return {
    name: 'opencode',
    session,
    commands: {
      hook: {
        description:
          "what the opencode plugin runs when a turn ends: what is left on the session's pages (JSON, nothing when nothing is)",
        args: 'stop',
        async run(ctx) {
          if (ctx.positionals[0] !== 'stop') throw new Error('usage: workpad opencode hook stop')
          // a hook that fails must not get in the way of the session it runs in: say why, and exit cleanly
          try {
            // the turn ended, for `workpad agent ping --wait` (turns.ts); one the plugin then sends on
            // with what is left counts as ended a little early, since this can't tell
            // what is left read first: it counts the chats that talked since the turn before
            const left = await stopReminder(ctx, identity(session()))
            recordTurn(ctx.project.wp, identity(session()), true)
            if (left) console.log(JSON.stringify(left))
          } catch (err) {
            console.error(`workpad opencode hook stop: ${(err as Error).message}`)
          }
        },
      },
      channel: {
        description:
          "what the opencode plugin starts once per opencode process: says each answer on the pages of the sessions it is told to follow, marks those brought in received",
        run: channel,
      },
      install: {
        description: 'write the plugin opencode loads for this project: .opencode/plugins/workpad.js',
        run: ctx => install(ctx.project.dir),
      },
      uninstall: {
        description: 'remove the plugin opencode loads for this project again',
        run: ctx => uninstall(ctx.project.dir),
      },
    },
  }
}

const shimFile = (dir: string) => path.join(dir, '.opencode', 'plugins', 'workpad.js')
/** The first line of the file this plugin writes, so it removes only its own. */
const OURS = '// Installed by `workpad opencode install`'

function install(dir: string) {
  const file = shimFile(dir)
  const source = shimSource(workpadCommand(dir))
  if (fs.existsSync(file)) {
    const now = fs.readFileSync(file, 'utf8')
    if (!now.startsWith(OURS)) throw new Error(`${file} is not workpad's; move it out of the way first`)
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
    return console.log(`no workpad opencode plugin at ${file}`)
  fs.rmSync(file)
  // the folders it made, when nothing else is in them
  for (const d of [path.dirname(file), path.dirname(path.dirname(file))])
    if (fs.readdirSync(d).length === 0) fs.rmdirSync(d)
  console.log(`opencode plugin removed from ${file}`)
}
