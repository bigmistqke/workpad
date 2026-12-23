/**
 * Which board an agent's channel serves, and a request to move it to another.
 *
 * A channel serves the board of the folder it was started in (plugins/claude/channel.ts); `workpad
 * -C <folder> agent ping` is how the agent asks for another one. That command talks to the other
 * board's server, which has no line to the channel: so the two meet here, in files of the machine,
 * beside the port claims (ports.ts: a folder a command inside an agent's sandbox can write as well
 * as one outside it). `<agent>.json`: the channel, as it registers itself: its process, and the
 * folder whose board it serves now. `<agent>.move`: the folder an `agent ping` asked it to serve,
 * taken by the channel.
 */
import fs from 'node:fs'
import path from 'node:path'
import { portsDir } from './ports.ts'

/** Where the channels register: beside the port claims. */
export const channelsDir = (env: NodeJS.ProcessEnv = process.env) => path.join(path.dirname(portsDir(env)), 'channels')

const file = (agent: string, ext: string) => path.join(channelsDir(), `${encodeURIComponent(agent)}.${ext}`)

function write(to: string, text: string) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.writeFileSync(`${to}.${process.pid}.tmp`, text)
  fs.renameSync(`${to}.${process.pid}.tmp`, to)
}

/** The channel of `agent` serves the board of `dir` now (from process `pid`); `null`: it is gone. */
export function registerChannel(agent: string, dir: string | null, pid = process.pid) {
  if (dir === null) {
    // only its own: another channel of the agent's may have registered since
    if (channelOf(agent)?.pid === pid) fs.rmSync(file(agent, 'json'), { force: true })
    return
  }
  write(file(agent, 'json'), JSON.stringify({ pid, dir }))
}

/** The folder whose board the channel of `agent` serves, while its process runs; else null. */
export function channelOf(agent: string): { pid: number; dir: string } | null {
  try {
    const c = JSON.parse(fs.readFileSync(file(agent, 'json'), 'utf8')) as { pid: number; dir: string }
    return alive(c.pid) ? c : null
  } catch {
    return null
  }
}

/** The channels registered as serving the board of `dir` now, whose process runs: each agent, with its process. */
export function channelsServing(dir: string): { agent: string; pid: number }[] {
  let names: string[]
  try {
    names = fs.readdirSync(channelsDir())
  } catch {
    return []
  }
  return names.flatMap(name => {
    if (!name.endsWith('.json')) return []
    const agent = decodeURIComponent(name.slice(0, -'.json'.length))
    const c = channelOf(agent)
    return c && c.dir === dir ? [{ agent, pid: c.pid }] : []
  })
}

/** Ask the channel of `agent` to serve the board of `dir` (its next round takes it). */
export const requestMove = (agent: string, dir: string) => write(file(agent, 'move'), dir)

/** The folder the channel of `agent` was asked to serve, taken (asked once, taken once); else null. */
export function takeMove(agent: string): string | null {
  const at = file(agent, 'move')
  try {
    const dir = fs.readFileSync(at, 'utf8')
    fs.rmSync(at, { force: true })
    return dir || null
  } catch {
    return null
  }
}

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}
