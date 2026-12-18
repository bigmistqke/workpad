/**
 * Renames a project from the tool's old name, whiteboard, to workpad, for `workpad migrate`.
 *
 * From the name this tool had before, whiteboard, to workpad: a project's `.whiteboard/` folder
 * becomes `.workpad/`, the log's `whiteboard:*` events `workpad:*`, and its config and plugins
 * import @bigmistqke/workpad and use `ctx.wp` and `wp-` classes; the machine's folders move too.
 * Run once by `workpad migrate` (see bin/workpad.ts); nothing else reads the old names.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { alive } from './running.ts'

export const OLD = '.whiteboard'

/** One thing to do, said before it is done. */
export interface RenameStep {
  what: string
  run(): void
}

/** The project folder still under the old name: the nearest folder upward with a `.whiteboard/` folder and no `.workpad/`. */
export function oldProjectDir(from: string = process.cwd()): string | null {
  let dir = path.resolve(from)
  for (;;) {
    if (isDir(path.join(dir, OLD)) && !isDir(path.join(dir, '.workpad'))) return dir
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

/** The code of a config or plugin, in the new names. */
export function renameCode(source: string): string {
  return source
    .replace(/@bigmistqke\/whiteboard\b/g, '@bigmistqke/workpad')
    .replace(/\buseWhiteboard\b/g, 'useWorkpad')
    .replace(/\bWbEvent\b/g, 'WpEvent')
    .replace(/\bctx\.wb\b/g, 'ctx.wp')
    .replace(/\bwb-(?=[a-z])/g, 'wp-')
    .replace(/\bdataset\.wb(?=[A-Z])/g, 'dataset.wp')
    .replace(/\bWHITEBOARD_/g, 'WORKPAD_')
}

/** A line of the log, its type in the new name. */
export function renameEvent(line: string): string {
  if (!line.includes('"whiteboard:')) return line
  try {
    const e = JSON.parse(line)
    if (typeof e.type !== 'string' || !e.type.startsWith('whiteboard:')) return line
    return JSON.stringify({ ...e, type: `workpad:${e.type.slice('whiteboard:'.length)}` })
  } catch {
    return line
  }
}

/** What moving the project in `dir` to the new names takes; throws when its server is running. */
export function projectSteps(dir: string): RenameStep[] {
  const from = path.join(dir, OLD)
  const to = path.join(dir, '.workpad')
  refuseRunning(path.join(from, 'server.json'), `the server of ${dir}`, 'workpad stop')
  const steps: RenameStep[] = [{ what: `${rel(from)} → ${rel(to)}`, run: () => fs.renameSync(from, to) }]
  const log = path.join(from, 'events.ndjson')
  if (fs.existsSync(log)) {
    const lines = fs.readFileSync(log, 'utf8').split('\n')
    const renamed = lines.map(renameEvent)
    const n = renamed.filter((l, i) => l !== lines[i]).length
    if (n)
      steps.push({
        what: `  events.ndjson: ${n} whiteboard:* event${n === 1 ? '' : 's'} → workpad:*`,
        run: () => fs.writeFileSync(path.join(to, 'events.ndjson'), renamed.join('\n')),
      })
  }
  for (const file of codeFiles(from)) {
    const before = fs.readFileSync(file, 'utf8')
    const after = renameCode(before)
    if (after !== before)
      steps.push({
        what: `  ${path.relative(from, file)}: the new names`,
        run: () => fs.writeFileSync(path.join(to, path.relative(from, file)), after),
      })
  }
  const ignore = path.join(dir, '.gitignore')
  if (fs.existsSync(ignore)) {
    const before = fs.readFileSync(ignore, 'utf8')
    const after = before.replace(/^(\/?)\.whiteboard(\/?)$/gm, '$1.workpad$2')
    if (after !== before)
      steps.push({ what: `  ${rel(ignore)}: .whiteboard → .workpad`, run: () => fs.writeFileSync(ignore, after) })
  }
  return steps
}

/**
 * The machine's folders under the old name, moved where workpad looks: the machine config
 * (`~/.config/whiteboard`) and the shared server's state (`~/.local/state/whiteboard`). Only the
 * defaults: a folder set with $WHITEBOARD_HOME stays, and is $WORKPAD_HOME now.
 */
export function machineSteps(env: NodeJS.ProcessEnv = process.env): RenameStep[] {
  if (env.WORKPAD_HOME) return []
  const config = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  const state = env.WORKPAD_STATE ? null : env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state')
  const steps: RenameStep[] = []
  for (const base of [config, state]) {
    if (!base) continue
    const from = path.join(base, 'whiteboard')
    const to = path.join(base, 'workpad')
    if (!isDir(from) || fs.existsSync(to)) continue
    refuseRunning(path.join(from, 'server.json'), 'the shared server', 'workpad stop --shared')
    steps.push({ what: `${tilde(from)} → ${tilde(to)}`, run: () => fs.renameSync(from, to) })
  }
  return steps
}

function refuseRunning(record: string, who: string, stop: string) {
  try {
    const { pid } = JSON.parse(fs.readFileSync(record, 'utf8'))
    if (typeof pid === 'number' && alive(pid))
      throw new Error(`${who} is running (pid ${pid}) under the old name: stop it first (${stop}, or kill ${pid})`)
  } catch (e) {
    if (e instanceof Error && e.message.includes('is running')) throw e
  }
}

/** A project folder's config and plugins: the code that may name the old package, ctx.wb or wb- classes. */
function codeFiles(folder: string): string[] {
  const out: string[] = []
  const walk = (dir: string, top: boolean) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (top ? e.name === 'plugins' : e.name !== 'node_modules') walk(p, false)
      } else if (/\.(ts|tsx|js|jsx|mjs|css)$/.test(e.name) && (!top || e.name.startsWith('config.'))) out.push(p)
    }
  }
  walk(folder, true)
  return out
}

function isDir(p: string) {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

const rel = (p: string) => {
  const r = path.relative(process.cwd(), p)
  return r && !r.startsWith('..') ? r : p
}
const tilde = (p: string) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p)
