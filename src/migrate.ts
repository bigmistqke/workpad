/**
 * Runs migration steps on a project: what is due, a dry run of it, the copy, and the write.
 *
 * The steps are workpad's own (src/migrations.ts) and each loaded plugin's (`Plugin.migrations`),
 * each owner's past its number in the project's record (src/steps.ts). They run in order (by
 * number, an `after` first) on a copy of `.workpad` kept in memory (a Tree): the dry run is that
 * copy's changes said, and `--write` puts them on disk at the end, after a copy of `.workpad` in
 * `.workpad/backup/<time>/`. A step that throws leaves nothing written. Nothing here reads an old
 * shape as if it were new: a step changes what it finds old, so running it on new data changes
 * nothing.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Config, Plugin, WpEvent } from './define.ts'
import type { Project } from './config.ts'
import { createConfigLoader } from './loader.ts'
import { machineDir, machineConfigFile } from './entries.ts'
import { migrations as ownSteps, machineMigrations } from './migrations.ts'
import { parseMarkdown, type MdNode } from './pages/parse.ts'
import { versionsOf } from './set.ts'
import { unifiedDiff } from './diff.ts'
import {
  asStepVersion,
  compareStepVersions,
  dueMessage,
  holdsFile,
  isNewProject,
  newerMessage,
  newest,
  NO_STEP,
  ownerAt,
  readRecord,
  recordFile,
  writeRecord,
  type BlockChange,
  type BlockNode,
  type EventChange,
  type FileChange,
  type MachineStep,
  type MigrationTree,
  type OwnerState,
  type Step,
  type StepVersion,
  type Versions,
} from './steps.ts'

/** The owner of workpad's own steps. */
export const WORKPAD = 'workpad'

/** Whose steps: workpad's or a plugin's, with them in order. */
export interface Owner {
  name: string
  steps: readonly Step[]
}

/** The owners of a project's steps: workpad, then each plugin with steps, in the config's order. */
export function ownersOf(plugins: readonly Plugin[], own: readonly Step[] = ownSteps): Owner[] {
  const owners: Owner[] = [{ name: WORKPAD, steps: own }]
  for (const p of plugins) if (p.migrations?.length) owners.push({ name: p.name, steps: p.migrations })
  checkOwners(owners)
  return owners
}

/**
 * Throws on steps that can't be run: a number that isn't one, two with one number, numbers out of
 * order, an `after` naming an owner or a step there isn't.
 */
export function checkOwners(owners: readonly Owner[]) {
  const byName = new Map(owners.map(o => [o.name, o]))
  for (const o of owners) {
    let last: StepVersion = NO_STEP
    for (const s of o.steps) {
      if (asStepVersion(s.version) === null || s.version === NO_STEP)
        throw new Error(`${o.name}: step ${JSON.stringify(s.version)} (${s.title}): a step's number is a whole number from 1`)
      const cmp = compareStepVersions(s.version, last)
      if (cmp === 0) throw new Error(`${o.name}: two steps are ${ownerAt(o.name, s.version)}`)
      if (cmp < 0) throw new Error(`${o.name}: step ${s.version} (${s.title}) comes after step ${last}: a list's numbers rise`)
      last = s.version
      for (const [other, v] of Object.entries(s.after ?? {})) {
        const dep = byName.get(other)
        if (!dep) throw new Error(`${ownerAt(o.name, s.version)} needs ${ownerAt(other, v)} first, but no loaded plugin is named ${other}`)
        if (!dep.steps.some(d => compareStepVersions(d.version, v) === 0))
          throw new Error(`${ownerAt(o.name, s.version)} needs ${ownerAt(other, v)} first, which ${other} hasn't`)
      }
    }
  }
}

/** Each owner's place: the record's number and the newest step. */
export const statesOf = (owners: readonly Owner[], record: Versions): OwnerState[] =>
  owners.map(o => ({ owner: o.name, at: record[o.name] ?? NO_STEP, newest: newest(o.steps) }))

/** A step to run, with its owner. */
export interface Due {
  owner: string
  step: Step
}

/**
 * The steps not yet had, in the order they run: each owner's by number, a step after those its
 * `after` names. Throws when they can't all be ordered (two that wait on each other).
 */
export function dueSteps(owners: readonly Owner[], record: Versions): Due[] {
  const at = new Map(owners.map(o => [o.name, record[o.name] ?? NO_STEP]))
  const left = new Map(owners.map(o => [o.name, o.steps.filter(s => compareStepVersions(s.version, at.get(o.name)!) > 0)]))
  const out: Due[] = []
  for (;;) {
    const ready = owners.find(o => {
      const next = left.get(o.name)![0]
      return next && Object.entries(next.after ?? {}).every(([other, v]) => compareStepVersions(at.get(other) ?? NO_STEP, v) >= 0)
    })
    if (!ready) break
    const next = left.get(ready.name)!.shift()!
    out.push({ owner: ready.name, step: next })
    at.set(ready.name, next.version)
  }
  const stuck = [...left].filter(([, steps]) => steps.length)
  if (stuck.length)
    throw new Error(
      `these steps wait on each other and can't run: ${stuck.map(([o, s]) => `${ownerAt(o, s[0]!.version)} (after ${Object.entries(s[0]!.after ?? {}).map(([d, v]) => ownerAt(d, v)).join(', ')})`).join('; ')}`,
    )
  return out
}

/** What stops a command on this project, from every owner's steps: steps due, a newer record. Null when nothing does. */
export function refusalOf(owners: readonly Owner[], record: Versions): string | null {
  const states = statesOf(owners, record)
  const ahead = states.filter(s => compareStepVersions(s.at, s.newest) > 0)
  if (ahead.length) return newerMessage(ahead)
  const due = states.filter(s => compareStepVersions(s.at, s.newest) < 0)
  return due.length ? dueMessage(due) : null
}

/** The project's config loaded for its plugins (no pages); throws when it doesn't load, since its plugins' steps are unknown then. */
export async function loadPlugins(project: Project): Promise<{ plugins: Plugin[]; config: Config }> {
  const loaded = await createConfigLoader(project, { pages: false }).config()
  if (loaded.errors.length)
    throw new Error(`the config didn't load, so its plugins' steps are unknown: ${(loaded.errors[0] as Error)?.message ?? loaded.errors[0]}`)
  return { plugins: loaded.plugins, config: loaded.config }
}

/**
 * What stops a server or `check` on this project: its config loaded, every owner compared. A config
 * that doesn't load leaves its plugins unknown: then workpad's own steps alone, as the command line
 * compares them, and the config's error is said where it always is.
 */
export async function projectRefusal(project: Project): Promise<string | null> {
  // a new project is recorded now; one whose config doesn't load stays new, and nothing is due on it
  if ((await recordNew(project)) || isNewProject(project.wp)) return null
  const loaded = await createConfigLoader(project, { pages: false }).config()
  const owners = loaded.errors.length ? ownersOf([]) : ownersOf(loaded.plugins)
  return refusalOf(owners, readRecord(project.wp))
}

/** Each owner's newest number, for a new project (`workpad init`): nothing is due on it. */
export async function currentVersions(project: Project): Promise<Versions> {
  const { plugins } = await loadPlugins(project)
  const out: Versions = {}
  for (const o of ownersOf(plugins)) out[o.name] = newest(o.steps)
  return out
}

/**
 * Record a new project (isNewProject: no record, nothing a step would change, as a fresh clone is)
 * at each owner's newest number, as `workpad init` would have; true when it did. Not while its
 * config doesn't load (its plugins unknown): it stays new until a use that loads it.
 */
export async function recordNew(project: Project): Promise<boolean> {
  if (!isNewProject(project.wp)) return false
  let versions: Versions
  try {
    versions = await currentVersions(project)
  } catch {
    return false
  }
  fs.mkdirSync(project.wp, { recursive: true })
  writeRecord(project.wp, versions)
  return true
}

// ---- the tree: .workpad as the steps change it ------------------------------------------------------

/** A file of the tree: its text, or a file on disk whose bytes it has (moved, not read). */
type Entry = { text: string } | { disk: string } | null

/** A line of the dry run: a word for what (`move`, `edit`, `events`), and the line. */
export interface Note {
  kind: string
  what: string
}

/** What `.workpad` holds that no step touches: earlier copies, and the running server's files. */
const UNTOUCHED = new Set(['backup', 'server.json', 'server.log', 'server.lock'])
const LOG = 'events.ndjson'

const posix = (p: string) => p.split(path.sep).join('/')
const isUnder = (file: string, folder: string) => folder === '' || file === folder || file.startsWith(folder + '/')

/** A glob of `files`' keys → a regular expression: `*` any name, `**` any folders. */
function globRegex(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*'
      i++
      if (glob[i + 1] === '/') i++
    } else if (c === '*') re += '[^/]*'
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

/**
 * `.workpad` as the steps change it, in memory: what they read is what the steps before left, and
 * nothing is on disk until commit(). The log is kept as events, written back as lines.
 */
export class Tree implements MigrationTree {
  readonly wp: string
  readonly pagesDir: string
  private entries = new Map<string, Entry>()
  private disk: string[] | null = null
  private log: ({ event: WpEvent } | { raw: string })[] | null = null
  private logChanged = false
  /** a moved file's place → where it was on disk, and the moves as made, for --diff */
  private origins = new Map<string, string>()
  private moves: { from: string; to: string; files: number; folder: boolean }[] = []
  notes: Note[] = []

  constructor(project: Pick<Project, 'wp' | 'pagesDir'>) {
    this.wp = project.wp
    this.pagesDir = posix(path.relative(project.wp, project.pagesDir))
  }

  private diskFiles(): string[] {
    if (this.disk) return this.disk
    const out: string[] = []
    const walk = (dir: string, rel: string) => {
      let items: fs.Dirent[]
      try {
        items = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const item of items) {
        const r = rel ? `${rel}/${item.name}` : item.name
        if (!rel && (UNTOUCHED.has(item.name) || item.name === LOG)) continue
        if (item.isDirectory()) walk(path.join(dir, item.name), r)
        else if (item.isFile()) out.push(r)
      }
    }
    walk(this.wp, '')
    return (this.disk = out)
  }

  private checked(file: string): string {
    const f = posix(path.normalize(file)).replace(/^\.\/|\/$/g, '')
    if (!f || f.startsWith('../') || f === '..' || path.isAbsolute(f)) throw new Error(`${file}: not a path in .workpad`)
    if (UNTOUCHED.has(f.split('/')[0]!)) throw new Error(`${file}: workpad's own, not a step's`)
    return f
  }

  list(folder = ''): string[] {
    const f = folder ? this.checked(folder) : ''
    const all = new Set(this.diskFiles())
    for (const [file, e] of this.entries) e === null ? all.delete(file) : all.add(file)
    if (this.logOrDiskHas()) all.add(LOG)
    return [...all].filter(file => isUnder(file, f) && file !== f).sort()
  }

  private logOrDiskHas() {
    return this.log ? this.log.length > 0 || fs.existsSync(path.join(this.wp, LOG)) : fs.existsSync(path.join(this.wp, LOG))
  }

  exists(file: string): boolean {
    const f = this.checked(file)
    if (f === LOG) return this.logOrDiskHas()
    const e = this.entries.get(f)
    if (e !== undefined) return e !== null || this.list(f).length > 0
    return this.diskFiles().includes(f) || this.list(f).length > 0
  }

  read(file: string): string | null {
    const f = this.checked(file)
    if (f === LOG) return this.logText()
    const e = this.entries.has(f) ? this.entries.get(f)! : this.diskFiles().includes(f) ? { disk: path.join(this.wp, f) } : null
    if (!e) return null
    return 'text' in e ? e.text : fs.readFileSync(e.disk, 'utf8')
  }

  write(file: string, text: string): void {
    const f = this.checked(file)
    if (f === LOG) {
      this.log = text.split('\n').filter(l => l.trim()).map(line => {
        try {
          return { event: JSON.parse(line) as WpEvent }
        } catch {
          return { raw: line }
        }
      })
      this.logChanged = true
      return
    }
    this.entries.set(f, { text })
  }

  remove(file: string): void {
    const f = this.checked(file)
    if (f === LOG) {
      this.log = []
      this.logChanged = true
      return
    }
    for (const sub of [f, ...this.list(f)]) {
      this.entries.set(sub, null)
      this.origins.delete(sub)
    }
  }

  move(from: string, to: string): void {
    const f = this.checked(from)
    const t = this.checked(to)
    if (f === LOG || t === LOG) throw new Error('the log is changed by events, not moved')
    const files = this.list(f)
    const single = files.length === 0
    let n = 0
    for (const sub of single ? [f] : files) {
      const e = this.entries.has(sub) ? this.entries.get(sub)! : { disk: path.join(this.wp, sub) }
      if (e === null) continue
      const to = single ? t : `${t}/${sub.slice(f.length + 1)}`
      this.entries.set(to, e)
      this.entries.set(sub, null)
      this.origins.set(to, this.origins.get(sub) ?? sub)
      this.origins.delete(sub)
      n++
    }
    if (n) this.moves.push({ from: f, to: t, files: n, folder: !single })
  }

  note(kind: string, what: string): void {
    this.notes.push({ kind, what })
  }

  // ---- events --------------------------------------------------------------------------------

  private logEntries() {
    if (this.log) return this.log
    let text = ''
    try {
      text = fs.readFileSync(path.join(this.wp, LOG), 'utf8')
    } catch {}
    this.log = text.split('\n').filter(l => l.trim()).map(line => {
      try {
        return { event: JSON.parse(line) as WpEvent }
      } catch {
        return { raw: line }
      }
    })
    return this.log
  }

  private logText(): string | null {
    const entries = this.logEntries()
    if (!entries.length && !fs.existsSync(path.join(this.wp, LOG))) return null
    return entries.map(e => ('raw' in e ? e.raw : JSON.stringify(e.event))).join('\n') + (entries.length ? '\n' : '')
  }

  /** The events of the log, as they are now in the tree. */
  logEvents(): WpEvent[] {
    return this.logEntries().flatMap(e => ('event' in e ? [e.event] : []))
  }

  events(change: Record<string, EventChange>): void {
    const keys = ['*', ...Object.keys(change).filter(k => k !== '*')].filter(k => change[k])
    const counts = new Map(keys.map(k => [k, { log: 0, gone: 0, records: new Set<string>() }]))
    const apply = (e: WpEvent, where: (k: string) => void): WpEvent[] => {
      let out = [e]
      for (const key of keys) {
        const fn = change[key]!
        out = out.flatMap(ev => {
          if (key !== '*' && ev.type !== key) return [ev]
          const before = JSON.stringify(ev)
          const result = fn(structuredClone(ev))
          const next = result === null ? [] : Array.isArray(result) ? result : [result]
          if (next.length !== 1 || JSON.stringify(next[0]) !== before) where(key)
          return next
        })
      }
      return out
    }
    // the log
    const log = this.logEntries()
    const next: typeof log = []
    for (const entry of log) {
      if ('raw' in entry) {
        next.push(entry)
        continue
      }
      let hit = false
      const out = apply(entry.event, k => ((hit = true), counts.get(k)!.log++))
      if (hit) this.logChanged = true
      next.push(...out.map(event => ({ event })))
    }
    this.log = next
    // the gone records: a page archived because its file went keeps its events there (src/gone.ts)
    for (const file of this.list('archive/.gone').filter(f => f.endsWith('.json'))) {
      const text = this.read(file)!
      let record: { events?: WpEvent[] }
      try {
        record = JSON.parse(text)
      } catch {
        continue
      }
      if (!Array.isArray(record.events)) continue
      let hit = false
      record.events = record.events.flatMap(e =>
        apply(e, k => {
          hit = true
          const c = counts.get(k)!
          c.gone++
          c.records.add(file)
        }),
      )
      if (hit) this.write(file, JSON.stringify(record) + (text.endsWith('\n') ? '\n' : ''))
    }
    for (const [key, c] of counts) {
      if (!c.log && !c.gone) continue
      const where = [c.log ? `${c.log} in the log` : '', c.gone ? `${c.gone} in ${c.records.size} gone record${c.records.size === 1 ? '' : 's'}` : '']
      this.note('events', `${where.filter(Boolean).join(', ')}: ${key === '*' ? 'every event' : key}`)
    }
  }

  carryFlags(pad: string, from: string, to: string): void {
    this.carried(pad, new Map([[from, to]]))
  }

  /** Carry seen flags on `pad` by `map` (old version → new); how many were carried. */
  carried(pad: string, map: Map<string, string>): number {
    if (!map.size) return 0
    let n = 0
    for (const entry of this.logEntries()) {
      if (!('event' in entry)) continue
      const e = entry.event
      if (e.type !== 'workpad:flag' || e.pad !== pad || !Array.isArray(e.data?.ids)) continue
      let here = 0
      const ids = (e.data.ids as unknown[]).map(id => (typeof id === 'string' && map.has(id) ? (here++, map.get(id)!) : id))
      n += here
      if (here) {
        entry.event = { ...e, data: { ...e.data, ids } }
        this.logChanged = true
      }
    }
    return n
  }

  // ---- what changed, and writing it ------------------------------------------------------------

  /** The files the tree changes: each with its text before and after (null: not there). */
  changes(): { file: string; before: string | null; after: string | null; binary: boolean }[] {
    const out: { file: string; before: string | null; after: string | null; binary: boolean }[] = []
    const diskRead = (f: string) => (this.diskFiles().includes(f) ? fs.readFileSync(path.join(this.wp, f), 'utf8') : null)
    for (const [file, e] of this.entries) {
      const before = diskRead(file)
      if (e === null) {
        if (before !== null) out.push({ file, before, after: null, binary: false })
        continue
      }
      if ('disk' in e) {
        if (e.disk !== path.join(this.wp, file)) out.push({ file, before, after: '', binary: true })
        continue
      }
      if (e.text !== before) out.push({ file, before, after: e.text, binary: false })
    }
    if (this.logChanged) {
      let before: string | null = null
      try {
        before = fs.readFileSync(path.join(this.wp, LOG), 'utf8')
      } catch {}
      const after = this.logText()
      if (after !== before) out.push({ file: LOG, before, after, binary: false })
    }
    return out.sort((a, b) => a.file.localeCompare(b.file))
  }

  /**
   * What --diff shows of the files: each move as one line, then each file's changed lines, a moved
   * file's against its text where it was (none when only moved).
   */
  fileDiff(): string[] {
    const movedAway = new Set(this.origins.values())
    const out = this.moves.map(m => {
      const slash = m.folder ? '/' : ''
      return `moved .workpad/${m.from}${slash} → .workpad/${m.to}${slash}${m.folder ? ` (${m.files} file${m.files === 1 ? '' : 's'})` : ''}\n`
    })
    for (const c of this.changes()) {
      if (c.file === LOG) continue
      // gone from where it was because it moved: the move's line says so
      if (c.after === null && movedAway.has(c.file)) continue
      const origin = this.origins.get(c.file)
      if (origin !== undefined) {
        if (c.binary) continue
        const before = fs.readFileSync(path.join(this.wp, origin), 'utf8')
        const diff = unifiedDiff(`.workpad/${c.file}`, before, c.after ?? '')
        if (diff) out.push(diff.replace(/^--- .*$/m, `--- .workpad/${origin}`))
        continue
      }
      out.push(c.binary ? `${c.after === null ? 'removed' : 'written'}: .workpad/${c.file}\n` : unifiedDiff(`.workpad/${c.file}`, c.before ?? '', c.after ?? ''))
    }
    return out
  }

  /** The events whose line changes in the log, as pairs (null: added or dropped), for --diff. */
  logDiff(): string {
    if (!this.logChanged) return ''
    let text = ''
    try {
      text = fs.readFileSync(path.join(this.wp, LOG), 'utf8')
    } catch {}
    const before = new Map<string, string>()
    for (const line of text.split('\n')) {
      try {
        const e = JSON.parse(line) as WpEvent
        if (e?.id) before.set(e.id, line)
      } catch {}
    }
    const out: string[] = []
    const seen = new Set<string>()
    for (const e of this.logEvents()) {
      const line = JSON.stringify(e)
      const old = before.get(e.id)
      seen.add(e.id)
      if (old === line) continue
      if (old !== undefined) out.push(`-${old}`)
      out.push(`+${line}`)
    }
    for (const [id, line] of before) if (!seen.has(id)) out.push(`-${line}`)
    return out.length ? [`--- .workpad/${LOG}`, `+++ .workpad/${LOG}`, ...out].join('\n') + '\n' : ''
  }

  /** Put the tree's changes on disk: what is removed first (a file may take a folder's place), then what is written. */
  commit(): void {
    const writes: [string, Buffer | string][] = []
    for (const [file, e] of this.entries) {
      if (e === null) continue
      if ('disk' in e) {
        if (e.disk !== path.join(this.wp, file)) writes.push([file, fs.readFileSync(e.disk)])
      } else writes.push([file, e.text])
    }
    const removed = [...this.entries].filter(([, e]) => e === null).map(([f]) => f)
    for (const file of removed) fs.rmSync(path.join(this.wp, file), { force: true })
    // folders a move or a remove emptied go too, deepest first
    const folders = new Set(removed.flatMap(f => f.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))
    for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
      try {
        fs.rmdirSync(path.join(this.wp, folder))
      } catch {}
    }
    for (const [file, content] of writes) {
      const at = path.join(this.wp, file)
      // a folder with no file in it, which the tree can't see, gives way to a file of its name
      // (`pages/` as `workpad init` made it, a file where it was after the move)
      if (fs.statSync(at, { throwIfNoEntry: false })?.isDirectory() && !holdsFile(at)) fs.rmSync(at, { recursive: true })
      fs.mkdirSync(path.dirname(at), { recursive: true })
      fs.writeFileSync(at, content)
    }
    if (this.logChanged) {
      const text = this.logText() ?? ''
      const tmp = path.join(this.wp, `${LOG}.migrating`)
      fs.writeFileSync(tmp, text)
      fs.renameSync(tmp, path.join(this.wp, LOG))
    }
  }
}

// ---- the parts -------------------------------------------------------------------------------------

/** The pads of the tree (`.md` under the pads folder), and the archived ones. */
function padFiles(tree: Tree) {
  const pads = tree.list(tree.pagesDir).filter(f => f.endsWith('.md'))
  const archived = tree.list('archive').filter(f => f.endsWith('.md') && !f.startsWith('archive/.gone/'))
  return { pads, archived }
}

const padId = (tree: Tree, file: string) => file.slice(tree.pagesDir.length + 1, -'.md'.length)

function walk(node: MdNode, visit: (node: MdNode) => void) {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

/** Where a directive's label and attributes are in its text: after its colons and name. */
function headOf(text: string): { name: string; nameEnd: number; label: [number, number] | null; attrs: [number, number] | null } | null {
  const m = /^(:+)([\w-]+)/.exec(text)
  if (!m) return null
  let i = m[0].length
  let label: [number, number] | null = null
  if (text[i] === '[') {
    let depth = 0
    const start = i
    for (; i < text.length; i++) {
      if (text[i] === '\\') {
        i++
        continue
      }
      if (text[i] === '[') depth++
      else if (text[i] === ']' && --depth === 0) break
    }
    label = [start, ++i]
  }
  let attrs: [number, number] | null = null
  if (text[i] === '{') {
    const start = i
    let quote: string | null = null
    for (; i < text.length; i++) {
      const c = text[i]
      if (quote) {
        if (c === quote) quote = null
      } else if (c === '"' || c === "'") quote = c
      else if (c === '}') break
    }
    attrs = [start, i + 1]
  }
  return { name: m[2]!, nameEnd: m[0].length, label, attrs }
}

/** Attributes as a directive writes them: `{name=pad open title="a b"}`. */
export function attrsText(attrs: Record<string, string>): string {
  const parts = Object.entries(attrs).map(([k, v]) =>
    v === '' ? k : /^[^\s"'=<>`{}]+$/.test(v) ? `${k}=${v}` : `${k}="${v.replace(/"/g, '&quot;')}"`,
  )
  return `{${parts.join(' ')}}`
}

/** A pad's text with its blocks changed by `blocks`; the rest as it was, byte for byte. */
export function changeBlocks(source: string, blocks: Record<string, BlockChange>): { text: string; count: number } {
  const tree = parseMarkdown(source)
  const edits: { from: number; to: number; text: string }[] = []
  walk(tree, node => {
    if (!/Directive$/.test(node.type) || !blocks[node.name]) return
    const from = node.position?.start?.offset
    const to = node.position?.end?.offset
    if (from == null || to == null) return
    const text = source.slice(from, to)
    const head = headOf(text)
    if (!head) return
    const label = head.label ? text.slice(head.label[0] + 1, head.label[1] - 1) : null
    const attrs = Object.fromEntries(Object.entries((node.attributes ?? {}) as Record<string, string | null>).map(([k, v]) => [k, v ?? '']))
    const before: BlockNode = { name: node.name, attrs, label, text }
    const after = blocks[node.name]!(structuredClone(before))
    if (after.text !== text) return void edits.push({ from, to, text: after.text })
    const attrsChanged = JSON.stringify(after.attrs) !== JSON.stringify(attrs)
    if (after.name === before.name && after.label === label && !attrsChanged) return
    const colons = /^:+/.exec(text)![0]
    const end = head.attrs?.[1] ?? head.label?.[1] ?? head.nameEnd
    const headText =
      colons +
      after.name +
      (after.label === null ? '' : `[${after.label}]`) +
      (attrsChanged ? (Object.keys(after.attrs).length ? attrsText(after.attrs) : '') : head.attrs ? text.slice(...head.attrs) : '')
    edits.push({ from, to: from + end, text: headText })
  })
  // from the end, so offsets hold; one inside a block written whole is left out
  edits.sort((a, b) => b.from - a.from)
  let text = source
  let count = 0
  let outer: { from: number; to: number } | null = null
  for (const e of edits) {
    if (outer && e.from >= outer.from && e.to <= outer.to) continue
    text = text.slice(0, e.from) + e.text + text.slice(e.to)
    count++
    outer = e
  }
  return { text, count }
}

/** A link's fragment with an anchor renamed: `#chat:page` and `#chat:page…` past a word's end. */
function renamesAnchor(url: string, from: string): boolean {
  const at = url.indexOf(from)
  if (at < 0 || !from.startsWith('#') || url.indexOf('#') !== at) return false
  return !/[\w-]/.test(url[at + from.length] ?? '')
}

/** A pad's text with the anchors of its links renamed (`links`); code and the rest as they were. */
export function changeLinks(source: string, links: Record<string, string>): { text: string; count: number } {
  const tree = parseMarkdown(source)
  const edits: { from: number; to: number; text: string }[] = []
  walk(tree, node => {
    if ((node.type !== 'link' && node.type !== 'definition') || typeof node.url !== 'string') return
    const from = node.position?.start?.offset
    const to = node.position?.end?.offset
    if (from == null || to == null) return
    for (const [old, renamed] of Object.entries(links)) {
      if (!renamesAnchor(node.url, old)) continue
      const text = source.slice(from, to)
      const at = text.lastIndexOf(old)
      if (at < 0) continue
      edits.push({ from: from + at, to: from + at + old.length, text: renamed })
      break
    }
  })
  edits.sort((a, b) => b.from - a.from)
  let text = source
  for (const e of edits) text = text.slice(0, e.from) + e.text + text.slice(e.to)
  return { text, count: edits.length }
}

/** `pads` and `archived` counted for a note: `44 pads, 52 archived`. */
const padsCount = (pads: number, archived: number) =>
  [pads ? `${pads} pad${pads === 1 ? '' : 's'}` : '', archived ? `${archived} archived` : ''].filter(Boolean).join(', ')

function runBlocks(tree: Tree, blocks: Record<string, BlockChange>) {
  const { pads, archived } = padFiles(tree)
  const changed = { pads: 0, archived: 0, flags: 0 }
  for (const file of [...pads, ...archived]) {
    const source = tree.read(file)!
    const { text, count } = changeBlocks(source, blocks)
    if (!count) continue
    tree.write(file, text)
    if (file.startsWith('archive/')) {
      changed.archived++
      continue
    }
    changed.pads++
    // the reader's seen flags name a block's version (its anchor and a hash of its text): a block
    // rewritten is a new version, which they have seen as the old one
    const old = versionsOf(source)
    const now = versionsOf(text)
    if (old.length !== now.length) continue
    const map = new Map<string, string>()
    old.forEach((v, i) => v && now[i] && v !== now[i] && map.set(v, now[i]!))
    changed.flags += tree.carried(padId(tree, file), map)
  }
  if (changed.pads || changed.archived)
    tree.note('blocks', `${Object.keys(blocks).map(b => `::${b}`).join(', ')} in ${padsCount(changed.pads, changed.archived)}`)
  if (changed.flags) tree.note('flags', `${changed.flags} seen flag${changed.flags === 1 ? '' : 's'} carried to the rewritten blocks`)
}

function runLinks(tree: Tree, links: Record<string, string>) {
  const { pads, archived } = padFiles(tree)
  const changed = { pads: 0, archived: 0 }
  for (const file of [...pads, ...archived]) {
    const { text, count } = changeLinks(tree.read(file)!, links)
    if (!count) continue
    tree.write(file, text)
    file.startsWith('archive/') ? changed.archived++ : changed.pads++
  }
  if (changed.pads || changed.archived)
    tree.note('links', `${Object.entries(links).map(([a, b]) => `${a} → ${b}`).join(', ')} in ${padsCount(changed.pads, changed.archived)}`)
}

function runFiles(tree: Tree, files: Record<string, FileChange>) {
  for (const [key, change] of Object.entries(files)) {
    const folder = key.endsWith('/')
    const name = key.replace(/\/$/, '')
    const glob = /\*/.test(name)
    const re = glob ? globRegex(name) : null
    // a key ending in / is a folder (with files in it), else a file: `pages/` is not the file `pages`
    const there = folder ? tree.list(name).length > 0 : tree.exists(name) && !tree.list(name).length
    const matches = glob ? tree.list().filter(f => re!.test(f)) : there ? [name] : []
    if (typeof change === 'function') {
      const edited: string[] = []
      for (const file of matches) {
        if (tree.list(file).length) continue // a folder: a function changes files
        const text = tree.read(file)!
        if (file.endsWith('.json')) {
          let value: unknown
          try {
            value = JSON.parse(text)
          } catch (err) {
            throw new Error(`.workpad/${file}: ${(err as Error).message}`)
          }
          const before = JSON.stringify(value)
          const after = change(value)
          if (after === undefined || JSON.stringify(after) === before) continue
          tree.write(file, JSON.stringify(after, null, text.trim().includes('\n') ? 2 : undefined) + (text.endsWith('\n') ? '\n' : ''))
        } else {
          const after = change(text)
          if (typeof after !== 'string' || after === text) continue
          tree.write(file, after)
        }
        edited.push(file)
      }
      // a glob's files in one line, as a move's
      if (edited.length === 1) tree.note('edit', `.workpad/${edited[0]}`)
      else if (edited.length) tree.note('edit', `.workpad/${name} (${edited.length} files)`)
    } else if ('moveTo' in change) {
      if (glob) throw new Error(`files: ${key}: moveTo takes a file or folder, not a glob`)
      if (!matches.length) continue
      const n = tree.list(name).length
      tree.move(name, change.moveTo.replace(/\/$/, ''))
      tree.note('move', `.workpad/${name}${folder ? '/' : ''} → .workpad/${change.moveTo}${n ? ` (${n} file${n === 1 ? '' : 's'})` : ''}`)
    } else if ('write' in change) {
      if (glob) throw new Error(`files: ${key}: write takes a file, not a glob`)
      if (tree.read(name) === change.write) continue
      tree.write(name, change.write)
      tree.note('write', `.workpad/${name}`)
    } else if ('remove' in change) {
      for (const file of matches) {
        tree.remove(file)
        tree.note('remove', `.workpad/${file}`)
      }
    }
  }
}

/** Run one step on the tree: its files, events, blocks, links, then its `run`. */
export async function runStep(tree: Tree, step: Step): Promise<void> {
  if (step.files) runFiles(tree, step.files)
  if (step.events) tree.events(step.events)
  if (step.blocks) runBlocks(tree, step.blocks)
  if (step.links) runLinks(tree, step.links)
  if (step.run) await step.run(tree)
}

// ---- a migration: planned, then written ---------------------------------------------------------------

/** A step as run on the tree, with what it changed. */
export interface Ran extends Due {
  notes: Note[]
}

/** The machine config's steps due, as run on its JSON. */
export interface MachinePlan {
  file: string
  at: StepVersion
  newest: StepVersion
  steps: { step: MachineStep; changed: boolean }[]
  before: string
  after: string
}

/** What `workpad migrate` found and would do. */
export interface Plan {
  project: Project
  states: OwnerState[]
  ran: Ran[]
  /** what the project's config.ts must change by hand first */
  config: string[]
  /** a record newer than this workpad: nothing runs */
  newer: string | null
  tree: Tree
  machine: MachinePlan | null
}

/**
 * Run the steps due on a copy of the project in memory: what each would change. A step that throws
 * is named, with where it threw. `steps`: the owners' steps instead of the loaded ones (tests).
 */
export async function plan(
  project: Project,
  { owners, machine = machineDir() }: { owners?: Owner[]; machine?: string | null } = {},
): Promise<Plan> {
  const { plugins, config } = owners ? { plugins: [], config: {} } : await loadPlugins(project)
  const all = owners ?? ownersOf(plugins)
  const record = readRecord(project.wp)
  const states = statesOf(all, record)
  const ahead = states.filter(s => compareStepVersions(s.at, s.newest) > 0)
  const tree = new Tree(project)
  const machinePlan = machine ? planMachine(machine) : null
  if (ahead.length) return { project, states, ran: [], config: [], newer: newerMessage(ahead), tree, machine: machinePlan }
  const due = dueSteps(all, record)
  const ran: Ran[] = []
  for (const d of due) {
    tree.notes = []
    try {
      await runStep(tree, d.step)
    } catch (err) {
      const frame = (err as Error)?.stack?.split('\n').find(l => /^\s+at /.test(l) && !l.includes('/src/migrate.ts'))?.trim()
      throw new Error(`${ownerAt(d.owner, d.step.version)} (${d.step.title}) failed: ${(err as Error)?.message ?? err}${frame ? `\n  ${frame}` : ''}`)
    }
    ran.push({ ...d, notes: tree.notes })
  }
  const configProblems = due.flatMap(d => d.step.config?.(config).map(p => `${ownerAt(d.owner, d.step.version)}: ${p}`) ?? [])
  return { project, states, ran, config: configProblems, newer: null, tree, machine: machinePlan }
}

/** The machine config's steps due, run on its JSON; null when there is no machine config or none is due. */
export function planMachine(dir: string, steps: readonly MachineStep[] = machineMigrations): MachinePlan | null {
  const file = machineConfigFile(dir)
  let before: string
  try {
    before = fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const at = readRecord(dir).workpad ?? NO_STEP
  const due = steps.filter(s => compareStepVersions(s.version, at) > 0)
  if (!due.length) return null
  let value: Record<string, unknown>
  try {
    value = JSON.parse(before)
  } catch (err) {
    throw new Error(`${file}: ${(err as Error).message}`)
  }
  const ran = due.map(step => {
    const was = JSON.stringify(value)
    value = step.config(structuredClone(value))
    return { step, changed: JSON.stringify(value) !== was }
  })
  const after = ran.some(r => r.changed) ? JSON.stringify(value, null, 2) + '\n' : before
  return { file, at, newest: newest(steps), steps: ran, before, after }
}

/** Is anything to be done: steps due (the project's or the machine config's)? */
export const hasWork = (p: Plan) => p.ran.length > 0 || p.machine !== null

/** The time as a folder's name: `2026-12-23T10-12-04`. */
const stamp = (d = new Date()) => d.toISOString().replace(/\.\d+Z$/, '').replace(/:/g, '-')

/** How many copies `migrate --write` keeps in `.workpad/backup/`: the newest. */
export const KEEP_BACKUPS = 5

/** A folder of copies, made with a .gitignore that ignores all of it, as a plugin's own folder is. */
function backupDir(parent: string): string {
  const dir = path.join(parent, 'backup')
  fs.mkdirSync(dir, { recursive: true })
  const ignore = path.join(dir, '.gitignore')
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# copies taken by `workpad migrate --write`, the project\'s token among them; not for git\n*\n')
  return dir
}

/** A free folder for a copy in `dir`, by the time. */
function freshCopy(dir: string): string {
  const base = path.join(dir, stamp())
  let at = base
  for (let i = 2; fs.existsSync(at); i++) at = `${base}-${i}`
  return at
}

/** The copies in a backup folder, oldest first. */
export function backups(parent: string): string[] {
  const dir = path.join(parent, 'backup')
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => path.join(dir, d.name))
      .sort()
  } catch {
    return []
  }
}

function prune(parent: string, keep = KEEP_BACKUPS) {
  const all = backups(parent)
  for (const old of all.slice(0, Math.max(0, all.length - keep))) fs.rmSync(old, { recursive: true, force: true })
}

/** Copy `.workpad` (but earlier copies and the running server's files) to `.workpad/backup/<time>/`. */
export function backupProject(wp: string): string {
  const to = freshCopy(backupDir(wp))
  fs.mkdirSync(to, { recursive: true })
  for (const item of fs.readdirSync(wp)) {
    if (UNTOUCHED.has(item)) continue
    fs.cpSync(path.join(wp, item), path.join(to, item), { recursive: true, verbatimSymlinks: true })
  }
  prune(wp)
  return to
}

/** Put `.workpad` back as a copy has it: all but the copies and the running server's files replaced. */
export function restoreProject(wp: string, from: string): void {
  for (const item of fs.readdirSync(wp)) {
    if (UNTOUCHED.has(item)) continue
    fs.rmSync(path.join(wp, item), { recursive: true, force: true })
  }
  for (const item of fs.readdirSync(from)) fs.cpSync(path.join(from, item), path.join(wp, item), { recursive: true, verbatimSymlinks: true })
}

/**
 * Write a plan: a copy of `.workpad` first, then the tree's changes and the record. Should writing
 * fail, the copy is put back. The machine config the same, its copy beside it. Returns the copies.
 */
export function write(p: Plan): { backup: string | null; machineBackup: string | null } {
  let backup: string | null = null
  if (p.ran.length) {
    backup = backupProject(p.project.wp)
    try {
      p.tree.commit()
      const record = readRecord(p.project.wp)
      for (const r of p.ran) record[r.owner] = r.step.version
      writeRecord(p.project.wp, record)
    } catch (err) {
      restoreProject(p.project.wp, backup)
      throw new Error(`writing failed, and .workpad was put back as it was: ${(err as Error)?.message ?? err}`)
    }
  }
  let machineBackup: string | null = null
  if (p.machine) {
    const dir = path.dirname(p.machine.file)
    machineBackup = freshCopy(backupDir(dir))
    fs.mkdirSync(machineBackup, { recursive: true })
    fs.copyFileSync(p.machine.file, path.join(machineBackup, path.basename(p.machine.file)))
    if (fs.existsSync(recordFile(dir))) fs.copyFileSync(recordFile(dir), path.join(machineBackup, 'versions.json'))
    prune(dir)
    if (p.machine.after !== p.machine.before) fs.writeFileSync(p.machine.file, p.machine.after)
    writeRecord(dir, { ...readRecord(dir), workpad: p.machine.newest })
  }
  return { backup, machineBackup }
}

// ---- what is said --------------------------------------------------------------------------------

const pad = (s: string, n: number) => s + ' '.repeat(Math.max(1, n - s.length))

/** The dry run, as `workpad migrate` prints it. `diff`: each changed line too. */
export function describe(p: Plan, { diff = false }: { diff?: boolean } = {}): string {
  const out: string[] = []
  const at = p.states.map(s => ownerAt(s.owner, s.at)).join(', ')
  const reach = p.states.map(s => ownerAt(s.owner, s.newest)).join(', ')
  if (p.newer) out.push(p.newer)
  else if (!p.ran.length) out.push(`Nothing to migrate: this project is at ${at}.`)
  else {
    out.push(`This project is at ${at}; this workpad's steps reach ${reach}.`, '')
    const width = Math.max(...p.ran.map(r => ownerAt(r.owner, r.step.version).length)) + 2
    for (const r of p.ran) {
      const after = Object.entries(r.step.after ?? {}).map(([o, v]) => ownerAt(o, v))
      out.push(`${pad(ownerAt(r.owner, r.step.version), width)}${r.step.title}${after.length ? ` (after ${after.join(', ')})` : ''}`)
      if (!r.notes.length) out.push(`  nothing to change here`)
      for (const n of r.notes) out.push(`  ${pad(n.kind, 9)}${n.what}`)
    }
  }
  if (p.config.length) out.push('', `.workpad/config.ts needs changing by hand first:`, ...p.config.map(c => `  ${c}`))
  if (p.machine) {
    out.push('', `The machine config, ${p.machine.file}, is at ${ownerAt(WORKPAD, p.machine.at)}; this workpad's steps reach ${ownerAt(WORKPAD, p.machine.newest)}.`)
    for (const s of p.machine.steps) out.push(`  ${pad(ownerAt(WORKPAD, s.step.version), 12)}${s.step.title}${s.changed ? '' : ': nothing to change here'}`)
  }
  if (diff) {
    const diffs = p.tree.fileDiff()
    const parts = [...diffs, p.tree.logDiff(), p.machine ? unifiedDiff(p.machine.file, p.machine.before, p.machine.after) : ''].filter(Boolean)
    if (parts.length) out.push('', ...parts.map(d => d.replace(/\n$/, '')))
  }
  return out.join('\n')
}
