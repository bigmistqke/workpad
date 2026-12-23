/** The `workpad migrate` command: shows what the migration steps due would change, and with --write applies them. */
import path from 'node:path'
import { project as projectAt, type Project } from '../config.ts'
import { discover, readMachineConfig } from '../entries.ts'
import { isShared, projectServer, recordedPid } from '../running.ts'
import { channelsServing } from '../channel-moves.ts'
import type { Listener } from '../define.ts'
import { backups, describe, hasWork, plan, restoreProject, write } from '../migrate.ts'
import { ownerAt, readRecord } from '../steps.ts'
import type { Ctx } from './context.ts'

/** What serves `project` now, as a refusal to write while it does; null when nothing does. */
async function servedBy(project: Project, base: string | null): Promise<string | null> {
  if (!base) return null
  if (isShared(project)) return `The shared server at ${base} serves this project; stop it first.`
  const pid = recordedPid(project)
  return `The server on port ${new URL(base).port}${pid ? ` (pid ${pid})` : ''} serves this project; stop it first.`
}

/**
 * The processes that hold `project` and keep their code in memory, one line each: the listens and
 * channels its server (`base`) has, and the channels registered as serving it (src/channel-moves.ts),
 * which a channel does whether a server runs or not. A listen without a server running is seen by
 * nothing; it stops by itself once the project is migrated past its code (src/write-guard.ts).
 */
async function heldBy(project: Project, base: string | null): Promise<string[]> {
  const get = async <T>(route: string): Promise<T[]> => {
    if (!base) return []
    try {
      const res = await fetch(`${base}${route}`, { signal: AbortSignal.timeout(5000) })
      return res.ok ? ((await res.json()) as T[]) : []
    } catch {
      return []
    }
  }
  const [listeners, open] = await Promise.all([
    get<Listener>('/api/wp/listeners'),
    get<{ session: string }>('/api/wp/channels'),
  ])
  const pids = new Map(channelsServing(project.dir).map(c => [c.agent, c.pid]))
  const named = new Map(listeners.flatMap(l => (l.agent && l.name ? [[l.agent, l.name] as const] : [])))
  const who = (agent: string) => (named.has(agent) ? `${agent} (${named.get(agent)})` : agent)
  const channels = new Set([...open.map(c => c.session), ...pids.keys()])
  const lines = [...channels].map(s => `channel  ${who(s)}${pids.has(s) ? `, pid ${pids.get(s)}` : ''}`)
  // a channel holds a listener on each of its pads: those are the channel's
  const listens = new Map<string, Set<string>>()
  for (const l of listeners) {
    if (l.agent && channels.has(l.agent)) continue
    const key = l.agent ?? ''
    if (!listens.has(key)) listens.set(key, new Set())
    listens.get(key)!.add(l.unfollowed ? 'the pads no one follows' : l.pad || 'every pad')
  }
  for (const [agent, pads] of listens)
    lines.push(`listen   ${agent ? who(agent) : 'an unnamed agent'}, on ${[...pads].join(', ')}`)
  return lines
}

/** The processes holding the project, said for a dry run or a refusal. */
const heldText = (lines: string[]) =>
  `These run this project with the code they started with; stop or restart them on the current workpad before --write:\n${lines.map(l => `  ${l}`).join('\n')}`

export default async function (c: Ctx): Promise<number | void> {
  const { opts, needProject } = c
  const diff = !!opts.diff
  const writing = !!opts.write

  /** One project: its dry run, or its steps applied. Returns its exit code. */
  async function migrateOne(project: Project, { machine = true } = {}): Promise<number> {
    if (opts.undo) {
      const last = backups(project.wp).at(-1)
      if (!last) {
        console.error(`workpad: no copy to put back in ${path.join(project.wp, 'backup')}`)
        return 1
      }
      const serving = await servedBy(project, await projectServer(project))
      if (serving) {
        console.error(`workpad: ${serving}`)
        return 1
      }
      restoreProject(project.wp, last)
      console.log(`Put .workpad back as ${path.relative(project.dir, last)} has it.`)
      return 0
    }
    const p = await plan(project, { machine: machine ? undefined : null })
    if (p.newer) {
      console.error(`workpad: ${p.newer}`)
      return 1
    }
    if (!writing) {
      console.log(describe(p, { diff }))
      if (!hasWork(p)) return 0
      const held = await heldBy(project, await projectServer(project))
      if (held.length) console.log(`\n${heldText(held)}`)
      console.log(
        `\nNothing written. ${diff ? '' : '--diff shows each changed line; '}--write keeps a copy in .workpad/backup/ and applies the steps.`,
      )
      return 0
    }
    if (p.config.length) {
      console.error(`workpad: ${describe(p)}\n\nChange .workpad/config.ts first; it is never rewritten.`)
      return 1
    }
    if (!hasWork(p)) {
      console.log(describe(p))
      return 0
    }
    const base = await projectServer(project)
    const serving = await servedBy(project, base)
    const held = await heldBy(project, base)
    if (serving || held.length) {
      console.error(`workpad: ${[serving, held.length ? heldText(held) : null].filter(Boolean).join('\n')}`)
      return 1
    }
    const { backup, machineBackup } = write(p)
    if (backup) console.log(`Copied .workpad to ${path.relative(project.dir, backup)}/.`)
    const width = Math.max(0, ...p.ran.map(r => ownerAt(r.owner, r.step.version).length)) + 2
    const titles = Math.max(0, ...p.ran.map(r => r.step.title.length)) + 2
    for (const r of p.ran) {
      const name = ownerAt(r.owner, r.step.version)
      console.log(`${name.padEnd(width)}${r.step.title.padEnd(titles)}done`)
    }
    if (p.ran.length)
      console.log(
        `.workpad/versions.json: ${Object.entries(readRecord(project.wp))
          .map(([o, v]) => ownerAt(o, v))
          .join(', ')}.`,
      )
    if (p.machine)
      console.log(
        `${p.machine.file}: ${ownerAt('workpad', p.machine.newest)}${machineBackup ? `, its copy in ${machineBackup}/` : ''}.`,
      )
    return 0
  }

  if (!opts.root) return migrateOne(needProject())

  // every project of the machine config's root, one after the other, each its own copy and record
  const config = readMachineConfig()
  if (!config) {
    console.error('workpad: --root needs a machine config with a root (see `workpad help`)')
    return 1
  }
  const found = discover(config)
  if (!found.length) {
    console.log('The machine config\'s root includes no project.')
    return 0
  }
  let code = 0
  for (const [i, p] of found.entries()) {
    const project = projectAt(p.dir)
    if (!project) continue
    console.log(`${i ? '\n' : ''}== ${p.dir}`)
    // the machine config once, with the first project
    code = Math.max(code, await migrateOne(project, { machine: i === 0 }).catch(err => (console.error(`workpad: ${(err as Error)?.message ?? err}`), 1)))
  }
  return code
}
