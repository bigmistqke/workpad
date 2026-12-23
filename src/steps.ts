/**
 * What a migration step is, and the record of which steps a project has had.
 *
 * A step changes the shape of what workpad keeps, for one owner: workpad itself (src/migrations.ts)
 * or a plugin (`Plugin.migrations`). It is data: its owner's next number, a title, and parts that
 * describe the change (events, blocks, links, files), with `run` for what they can't say. `workpad
 * migrate` (src/migrate.ts) runs them. A project records one number per owner in
 * `.workpad/versions.json`: the last step it had.
 *
 * Light on purpose: the command line reads the record and workpad's own newest number on every
 * command, so this imports nothing but types.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Config, WpEvent } from './define.ts'

// ---- a step's version ------------------------------------------------------------------------------
// One type and one compare, so that what a version is changes in one place.

/** A step's place in its owner's line: its number, 1, 2, 3…; each owner counts its own. */
export type StepVersion = number

/** What an owner the record doesn't name is at: before its first step. */
export const NO_STEP: StepVersion = 0

/** Negative when `a` comes before `b`, 0 when they are the same, positive after. */
export const compareStepVersions = (a: StepVersion, b: StepVersion): number => a - b

/** A version as a step or the record holds it, or null when it isn't one: a whole number from 0. */
export const asStepVersion = (value: unknown): StepVersion | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null

// ---- a step ------------------------------------------------------------------------------------------

/** Event shapes by event type: each type's `data`. One per version of an owner's events. */
export type EventShapes = Record<string, Record<string, unknown>>

/** An event of the log whose type and data are known. */
export type ShapedEvent<T extends string = string, D = Record<string, unknown>> = Omit<WpEvent, 'type' | 'data'> & {
  type: T
  data: D
}

/** What an event change returns: the event (as it is, or changed), null to drop it, or the events put in its place. */
export type EventChange = (event: WpEvent) => WpEvent | WpEvent[] | null

type AnyEvent<S extends EventShapes> = { [K in keyof S & string]: ShapedEvent<K, S[K]> }[keyof S & string]

/** The types of `From` whose shape `To` doesn't take as it is: changed, or gone. */
type Changed<From extends EventShapes, To extends EventShapes> = {
  [K in keyof From & string]: K extends keyof To ? ([From[K]] extends [To[K]] ? never : K) : K
}[keyof From & string]

/**
 * The `events` part between two typed versions: a function for every type whose shape changed or
 * went (required), none for those that still fit; `'*'` for every event.
 */
type TypedEvents<From extends EventShapes, To extends EventShapes> = {
  [K in Changed<From, To>]: (
    event: ShapedEvent<K, From[K]>,
  ) => (K extends keyof To ? ShapedEvent<K, To[K]> : never) | AnyEvent<To>[] | null
} & { [K in Exclude<keyof From & string, Changed<From, To>>]?: never } & { '*'?: EventChange }

/** The `events` part: typed when the step names its shapes, else by type as written. */
export type EventsPart<From extends EventShapes, To extends EventShapes> = string extends keyof From
  ? Record<string, EventChange>
  : TypedEvents<From, To>

/** A block as a `blocks` part sees it: a directive's name, attributes and label, and its whole text. */
export interface BlockNode {
  name: string
  attrs: Record<string, string>
  /** what is between its `[` and `]`, as written; null without */
  label: string | null
  /** the block as written, from its colons to its end (a container's closing colons too) */
  text: string
}

/**
 * A block changed: return it as it is to leave it, with another name, attributes or label to have
 * its opening written anew (the rest as it was), or with another `text` to write it whole.
 */
export type BlockChange = (block: BlockNode) => BlockNode

/**
 * A file or folder under `.workpad` (a key of `files`; `*` is any name, `**` any folders; a folder
 * ends in `/`): moved, written, removed, or converted by a function: text in and out, or for a
 * `.json` file its value in and out.
 */
export type FileChange = { moveTo: string } | { write: string } | { remove: true } | ((content: any) => any)

/** What a step's `run` works on: `.workpad` as the steps before it left it, written only if all went well. */
export interface MigrationTree {
  /** a file's text, by its path in `.workpad`; null when it isn't there */
  read(file: string): string | null
  write(file: string, text: string): void
  /** a file, or a folder with all in it */
  remove(file: string): void
  /** a file, or a folder with all in it (`pages/` → `pads/`) */
  move(from: string, to: string): void
  exists(file: string): boolean
  /** the files under a folder (all of `.workpad` without one), as paths in `.workpad` */
  list(folder?: string): string[]
  /** change events, as an `events` part does: in the log and in the gone records */
  events(change: Record<string, EventChange>): void
  /** carry the reader's seen flags on a pad from one block version (`chat:page@22b9a7`) to another */
  carryFlags(pad: string, from: string, to: string): void
  /** say what changed, for the dry run: `kind` a word (`edit`), `what` a line */
  note(kind: string, what: string): void
}

/** A step as its owner writes it, without its number and title (step() takes those). */
export interface StepParts<From extends EventShapes = EventShapes, To extends EventShapes = From> {
  /** other owners' steps it needs first: `{ workpad: 1 }` */
  after?: Record<string, StepVersion>
  /** per event type, old → new; `'*'` every event, before the per-type ones */
  events?: EventsPart<From, To>
  /** per block name (a directive's), in pads and archived pads; the reader's seen flags follow */
  blocks?: Record<string, BlockChange>
  /** an anchor renamed in links, in pads and archived pads: `{ '#chat:page': '#chat:pad' }` */
  links?: Record<string, string>
  /** files and folders under `.workpad`, in the order written */
  files?: Record<string, FileChange>
  /**
   * What the project's `.workpad/config.ts` must change by hand, one sentence each; it is never
   * rewritten. `migrate --write` refuses while there is any.
   */
  config?: (config: Config) => string[]
  /** anything the parts can't say, after them */
  run?: (tree: MigrationTree) => void | Promise<void>
}

/** A step: its owner's next number, a title, and its parts. */
export interface Step extends Omit<StepParts, 'events'> {
  version: StepVersion
  title: string
  events?: Record<string, EventChange>
}

/**
 * A migration step, typed from the event shapes before (`From`) to those after (`To`) when given:
 * then a type whose shape changed needs a function, and its function must return the new shape.
 *
 *   step<V1, V2>(2, 'plans have steps', { events: { 'task:plan': e => ({ ...e, data: planOf(e.data.text) }) } })
 */
export function step<From extends EventShapes = EventShapes, To extends EventShapes = From>(
  version: StepVersion,
  title: string,
  parts: StepParts<From, To>,
): Step {
  if (asStepVersion(version) === null || version === NO_STEP)
    throw new Error(`step ${JSON.stringify(version)} (${title}): a step's number is a whole number from 1`)
  return { ...(parts as Omit<StepParts, 'events'>), events: parts.events as Record<string, EventChange> | undefined, version, title }
}

/** A block with an attribute renamed, for a `blocks` part; as it is when it hasn't the attribute. */
export function renameAttribute(block: BlockNode, from: string, to: string): BlockNode {
  if (!(from in block.attrs)) return block
  const attrs: Record<string, string> = {}
  for (const [k, v] of Object.entries(block.attrs)) attrs[k === from ? to : k] = v
  return { ...block, attrs }
}

/** A step of the machine config (`~/.config/workpad/config.json`): its JSON in, its JSON out. */
export interface MachineStep {
  version: StepVersion
  title: string
  config: (config: Record<string, unknown>) => Record<string, unknown>
}

/** The newest version of a list of steps; NO_STEP for none. */
export const newest = (steps: readonly { version: StepVersion }[]): StepVersion =>
  steps.reduce((max, s) => (compareStepVersions(s.version, max) > 0 ? s.version : max), NO_STEP)

// ---- the record ----------------------------------------------------------------------------------

/** Which steps a project (or the machine config) has had: one version per owner. */
export type Versions = Record<string, StepVersion>

/** The record's file in a `.workpad` folder (or the machine folder). */
export const recordFile = (dir: string) => path.join(dir, 'versions.json')

/** The record in `dir`: none is every owner at NO_STEP. Throws, naming the file, on one that isn't a record. */
export function readRecord(dir: string): Versions {
  const file = recordFile(dir)
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw err
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    throw new Error(`${file}: ${(err as Error).message}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${file}: must be an object of versions by owner`)
  const out: Versions = {}
  for (const [owner, v] of Object.entries(raw)) {
    const version = asStepVersion(v)
    if (version === null) throw new Error(`${file}: ${owner}'s version ${JSON.stringify(v)} is not a version`)
    out[owner] = version
  }
  return out
}

export function writeRecord(dir: string, versions: Versions): void {
  const sorted = Object.fromEntries(Object.entries(versions).sort(([a], [b]) => (a === 'workpad' ? -1 : b === 'workpad' ? 1 : a.localeCompare(b))))
  fs.writeFileSync(recordFile(dir), JSON.stringify(sorted, null, 2) + '\n')
}

/** An owner's place: where the record has it, and the newest step this workpad has for it. */
export interface OwnerState {
  owner: string
  at: StepVersion
  newest: StepVersion
}

/** `chat 1` */
export const ownerAt = (owner: string, version: StepVersion) => `${owner} ${version}`

/** What a command says on a project with steps left, naming the command that runs them. */
export function dueMessage(due: OwnerState[]): string {
  return `This project's data is older than this workpad: ${due.map(o => ownerAt(o.owner, o.newest)).join(', ')} ${due.length === 1 ? 'is' : 'are'} due.\nSee what changes with \`workpad migrate\`, then run \`workpad migrate --write\`.`
}

/** What a command says on a project a newer workpad migrated. */
export function newerMessage(ahead: OwnerState[]): string {
  return `This project was migrated by a newer workpad: it is at ${ahead.map(o => ownerAt(o.owner, o.at)).join(', ')}, and this workpad's steps reach ${ahead.map(o => ownerAt(o.owner, o.newest)).join(', ')}. Update workpad.`
}

/**
 * Whether the project in `wp` is new rather than old: it has no record, and nothing a step would
 * change: no file in a `pages/` folder, no log, no archive. A fresh clone is one (`versions.json`
 * isn't in git, and neither are the log and the archive); its record is written on first use
 * (src/migrate.ts recordNew). One with no record and any of these is at step 0 of every owner.
 */
export function isNewProject(wp: string): boolean {
  if (fs.existsSync(recordFile(wp))) return false
  if (fs.existsSync(path.join(wp, 'events.ndjson')) || fs.existsSync(path.join(wp, 'archive'))) return false
  const pages = path.join(wp, 'pages')
  return !fs.statSync(pages, { throwIfNoEntry: false })?.isDirectory() || !holdsFile(pages)
}

/** Whether a folder holds a file, at any depth (a folder of empty folders holds none). */
export function holdsFile(dir: string): boolean {
  return fs.readdirSync(dir, { withFileTypes: true }).some(d => !d.isDirectory() || holdsFile(path.join(dir, d.name)))
}

/**
 * What stops a command on this project, from workpad's own steps alone (the plugins' need their
 * config loaded: see src/migrate.ts): steps left, or a record newer than this workpad. Null when
 * nothing does, and for a new project (isNewProject).
 */
export function ownRefusal(wp: string, own: readonly { version: StepVersion }[]): string | null {
  if (isNewProject(wp)) return null
  const state = workpadState(readRecord(wp), own)
  if (compareStepVersions(state.at, state.newest) < 0) return dueMessage([state])
  if (compareStepVersions(state.at, state.newest) > 0) return newerMessage([state])
  return null
}

/** Workpad's own place in a record. */
export const workpadState = (record: Versions, own: readonly { version: StepVersion }[]): OwnerState => ({
  owner: 'workpad',
  at: record.workpad ?? NO_STEP,
  newest: newest(own),
})
