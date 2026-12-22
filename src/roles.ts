/**
 * Decides which of the reader's answers reach an agent, by the roles in the config.
 *
 * What an agent hears: the reader's answers on which pages reach it, through its channel, and are
 * its to see to (the turn-end check, the pages' follower lists).
 *
 * The config's `roles` name roles by what they hear:
 *
 *   roles: {
 *     coordinator: { hears: '*' },
 *     worker: { hears: ['jobs/{job}/', 'own'] },
 *   }
 *
 * An entry is `'*'` (every page, also those made later), a page id (`inbox`), a folder ending in `/`
 * (`jobs/42/`: the pages below it), or `'own'` (the pages the agent made, showed or checked). A
 * `{name}` is filled from the values the agent was given (`workpad agent ping --role worker --set
 * job=42`). An agent's role is kept in the log (ROLE), and what it hears is worked out each time it
 * is asked, from the pages there are then: a page made later under `jobs/42/` is heard.
 *
 * Without a role: an agent whose channel is confirmed hears every page (the one-agent-one-workpad
 * case); one whose channel isn't hears the pages it subscribed to (made, showed, checked, listened
 * on). Besides its role, an agent hears what it subscribed to by name (`listen --page`, `listen
 * --channel`); the pages it made, showed or checked only when its role hears `own`.
 *
 * Every page, from the moment it came to hear it: the board outlives sessions, and what earlier
 * ones left waiting (other sessions' chats, old forms) isn't a new session's to take on unasked. A
 * page it hears only through its role's `'*'` (no role, or a role of `'*'`) brings it what comes
 * after it was given the role, at its confirm for no role (Hearing.fresh): its channel pushes
 * nothing from before, and the turn-end check counts only what it was handed there. What was
 * waiting is said once instead, when it confirms (`workpad agent ping`), with how to take a page
 * up: `listen --page`, `listen --channel` (with or without a page), making, showing or checking it,
 * or a role entry naming it (a folder, a page) make the page its own, and then what waits there
 * comes too. Nothing is lost: it stays on the page, in its counts and in `workpad status`.
 */
import type { WpEvent } from './define.ts'
import { subscriptions, UNSUBSCRIBE } from './status.ts'

/**
 * The type of the event that gives an agent (its `by`) a role: `{ role, values }`, on no page;
 * `role` null for no role (its channel confirmed: every page). The latest an agent got counts;
 * `workpad agent unsubscribe` without pages takes it off.
 */
export const ROLE = 'workpad:role'

/** A role as the config writes it: what an agent given it hears. */
export interface RoleConfig {
  /** `'*'`, a page id, a folder ending in `/`, or `'own'`; one or a list. `{name}` is filled from the agent's values */
  hears: string | string[]
}

/** The config's roles, checked: each role's entries, by name. */
export type Roles = ReadonlyMap<string, readonly string[]>

const NAME = /^[\w-]+$/
const PLACEHOLDER = /\{([^{}]*)\}/g

/** A `hears` entry, checked: why it is wrong, or null. */
function entryProblem(entry: unknown): string | null {
  if (typeof entry !== 'string' || !entry) return 'an entry is a non-empty string'
  if (entry === '*' || entry === 'own') return null
  if (/\s/.test(entry)) return `${JSON.stringify(entry)} has a space`
  if (entry.includes('*')) return `${JSON.stringify(entry)}: '*' stands alone (every page); a folder ends in / (jobs/)`
  if (entry.startsWith('/')) return `${JSON.stringify(entry)}: a page id has no leading / (jobs/, not /jobs/)`
  for (const [, name] of entry.matchAll(PLACEHOLDER))
    if (!NAME.test(name!)) return `${JSON.stringify(entry)}: a {name} is letters, digits, - and _`
  if (/[{}]/.test(entry.replace(PLACEHOLDER, ''))) return `${JSON.stringify(entry)}: a { without its }`
  const parts = entry.replace(/\/$/, '').split('/')
  if (parts.some(p => !p || p === '.' || p === '..')) return `${JSON.stringify(entry)}: an empty, . or .. folder`
  return null
}

/** The config's `roles`, checked: a name is letters, digits, - and _; each has `hears`. */
export function checkRoles(roles: unknown, where: string | null): Roles {
  if (roles === undefined) return new Map()
  const shape = `an object of roles, { worker: { hears: ['jobs/{job}/', 'own'] } }`
  if (typeof roles !== 'object' || roles === null || Array.isArray(roles)) throw new Error(`roles in ${where}: ${shape}`)
  const checked = new Map<string, string[]>()
  for (const [name, role] of Object.entries(roles)) {
    const at = `role "${name}" in ${where}`
    if (!NAME.test(name)) throw new Error(`${at}: name it with letters, digits, - and _`)
    if (typeof role !== 'object' || role === null || Array.isArray(role)) throw new Error(`${at}: ${shape}`)
    for (const key of Object.keys(role)) if (key !== 'hears') throw new Error(`${at}: unknown field ${key} (it has hears)`)
    const hears = (role as { hears?: unknown }).hears
    const entries = typeof hears === 'string' ? [hears] : hears
    if (!Array.isArray(entries) || !entries.length)
      throw new Error(`${at}: hears is '*', a page id, a folder ending in /, 'own', or a list of them`)
    for (const entry of entries) {
      const problem = entryProblem(entry)
      if (problem) throw new Error(`${at}: ${problem}`)
    }
    checked.set(name, entries as string[])
  }
  return checked
}

/** The `{name}`s a role's entries take, each once, in order. */
export const placeholdersOf = (entries: readonly string[]): string[] => [
  ...new Set(entries.flatMap(e => [...e.matchAll(PLACEHOLDER)].map(m => m[1]!))),
]

/** An entry with its `{name}`s filled from `values`; null when one has no value. */
export function fill(entry: string, values: Readonly<Record<string, string>>): string | null {
  let missing = false
  const filled = entry.replace(PLACEHOLDER, (_, name: string) => values[name] ?? ((missing = true), ''))
  return missing ? null : filled
}

/** Does an entry (filled) take `page`? `own` says which pages are the agent's own. */
export function entryHears(entry: string, page: string, own: (page: string) => boolean): boolean {
  if (entry === '*') return true
  if (entry === 'own') return own(page)
  if (entry.endsWith('/')) return page.startsWith(entry)
  return page === entry
}

/** A value an agent is given: what can stand in a page id's folder. */
const VALUE = /^[\w.-]+$/

/**
 * Check a role given to an agent against the config's roles, before it is kept: it exists, and
 * every value it takes is given, and no other. Throws saying what is wrong.
 */
export function checkRole(roles: Roles, role: string | null, values: Readonly<Record<string, string>>): void {
  if (role === null) {
    if (Object.keys(values).length) throw new Error('--set goes with --role: values fill in a role')
    return
  }
  const entries = roles.get(role)
  if (!entries)
    throw new Error(
      roles.size
        ? `no role ${role}: the config names ${[...roles.keys()].join(', ')}`
        : `no role ${role}: the config names no roles (roles in .workpad/config.ts)`,
    )
  const takes = placeholdersOf(entries)
  for (const name of takes)
    if (!(name in values)) throw new Error(`role ${role} takes ${name}: --set ${name}=<value>`)
  for (const [name, value] of Object.entries(values)) {
    if (!takes.includes(name))
      throw new Error(`role ${role} takes no ${name}${takes.length ? ` (it takes ${takes.join(', ')})` : ''}`)
    if (!VALUE.test(value) || value === '.' || value === '..')
      throw new Error(`${name}=${value}: a value is letters, digits, ., - and _`)
  }
}

/**
 * Values as given: `name=value` pairs, from `--set` (each) and `WORKPAD_SET` (separated by spaces
 * or commas). Those of `--set` win.
 */
export function parseValues(flags: readonly string[], env: string | undefined): Record<string, string> {
  const values: Record<string, string> = {}
  const pairs = [...(env ?? '').split(/[\s,]+/).filter(Boolean), ...flags]
  for (const pair of pairs) {
    const at = pair.indexOf('=')
    if (at <= 0) throw new Error(`--set ${pair}: name=value`)
    values[pair.slice(0, at)] = pair.slice(at + 1)
  }
  return values
}

/** An agent's role as the log keeps it. */
export interface AgentRole {
  /** null: no role, its channel confirmed (every page) */
  role: string | null
  values: Record<string, string>
  /** the event that gave it: a channel catches up from there */
  id: string
}

/** Each agent's role, by its id: the latest it was given, unless `workpad agent unsubscribe` took it off since. */
export function rolesOf(events: WpEvent[]): Map<string, AgentRole> {
  const roles = new Map<string, AgentRole>()
  for (const e of events) {
    if (e.type === ROLE && e.by)
      roles.set(e.by, {
        role: typeof e.data?.role === 'string' ? e.data.role : null,
        values: (e.data?.values as Record<string, string>) ?? {},
        id: e.id,
      })
    else if (e.type === UNSUBSCRIBE && typeof e.data?.agent === 'string' && e.data.page === undefined)
      roles.delete(e.data.agent)
  }
  return roles
}

/** The same role and values: giving it again changes nothing. */
export const sameRole = (a: AgentRole | undefined, role: string | null, values: Record<string, string>): boolean =>
  !!a &&
  a.role === role &&
  Object.keys(a.values).length === Object.keys(values).length &&
  Object.entries(values).every(([k, v]) => a.values[k] === v)

/** What the agents of a log hear, by the config's roles: worked out when asked. */
export interface Hearing {
  /** does `agent` hear `page`? */
  hears(agent: string, page: string): boolean
  /** who hears `page`, in the order they came to hear it */
  of(page: string): string[]
  /**
   * Where a channel catches up from on `page` for `agent` (handOut's skipReceivedBefore): the event
   * that made it hear the page through its channel (its role, or `listen --channel`). Before it,
   * what someone already received is the past; the reader's answers never are. Null when the page
   * is the agent's otherwise too (it made it, or listened on it by name): then it has all of it.
   */
  since(agent: string, page: string): string | null
  /**
   * The event from which `agent` hears `page`, when it hears it only from then on: through its
   * role's `'*'` alone (its channel confirmed with no role, a role of `'*'`: the role's event), not
   * a subscription (`listen --channel` too) or a role entry that names the page. What was waiting there before it isn't
   * pushed to it, nor counted at its turn's end, unless it was handed to it. Null when the page
   * is the agent's (it took it up) or it doesn't hear it. A subscription with `fresh` (a show or
   * check of a page others follow) hears it from then on too.
   */
  fresh(agent: string, page: string): string | null
  /** an agent's role, as the log keeps it; undefined without one */
  role(agent: string): AgentRole | undefined
  /** what an agent's role hears, filled in (`'*'` for no role); null without a role */
  entries(agent: string): string[] | null
}

/** Does a subscription on `on` ('' every page) cover `page` (its own, or one below it)? */
const covers = (on: string, page: string) => on === '' || on === page || page.startsWith(`${on}/`)

/** What the agents of `events` hear, with the config's `roles`. */
export function hearing(events: WpEvent[], roles: Roles = new Map()): Hearing {
  const assigned = rolesOf(events)
  const subs = new Map<string, WpEvent[]>()
  const order = new Map<string, number>()
  events.forEach((e, i) => order.set(e.id, i))
  // who the log names, in the order of their first subscription or role in force
  const first = new Map<string, number>()
  const name = (agent: string, id: string) => {
    const at = order.get(id) ?? 0
    if (!first.has(agent) || first.get(agent)! > at) first.set(agent, at)
  }
  for (const e of subscriptions(events)) {
    // taking the unfollowed pages makes none of them the agent's (takesUnfollowed)
    if (e.data?.unfollowed) continue
    subs.set(e.by!, [...(subs.get(e.by!) ?? []), e])
    name(e.by!, e.id)
  }
  for (const [agent, r] of assigned) name(agent, r.id)
  const agents = [...first.keys()].sort((a, b) => first.get(a)! - first.get(b)!)

  const entries = (agent: string): string[] | null => {
    const r = assigned.get(agent)
    if (!r) return null
    if (r.role === null) return ['*']
    return (roles.get(r.role) ?? []).flatMap(e => fill(e, r.values) ?? [])
  }
  /**
   * why `agent` hears `page`: each the event it comes from, whether a channel catches up from it,
   * and whether it hears the page only from then on (`fresh`: through '*', see Hearing.fresh)
   */
  const reasons = (agent: string, page: string): { id: string; channel: boolean; fresh: boolean }[] => {
    const own = entries(agent)
    // its own pages count without a role (its subscriptions are what it hears), and with one that hears them
    const ownCounts = own === null || own.includes('*') || own.includes('own')
    const why: { id: string; channel: boolean; fresh: boolean }[] = []
    for (const s of subs.get(agent) ?? [])
      if (covers(s.page, page) && (ownCounts || !s.data?.own))
        why.push({ id: s.id, channel: !!s.data?.channel, fresh: !!s.data?.fresh })
    const r = assigned.get(agent)
    const by = own?.filter(e => e !== 'own' && entryHears(e, page, () => false)) ?? []
    // an entry naming the page (a folder, a page id) takes it up; '*' alone hears it from then on
    if (r && by.length) why.push({ id: r.id, channel: true, fresh: by.every(e => e === '*') })
    return why
  }
  return {
    hears: (agent, page) => reasons(agent, page).length > 0,
    // in the order they came to hear it
    of: page =>
      agents
        .map(a => ({ a, at: Math.min(...reasons(a, page).map(w => order.get(w.id) ?? 0)) }))
        .filter(x => x.at !== Infinity)
        .sort((x, y) => x.at - y.at)
        .map(x => x.a),
    since(agent, page) {
      const why = reasons(agent, page)
      if (!why.length || why.some(w => !w.channel)) return null
      return why.reduce((a, b) => ((order.get(a.id) ?? 0) <= (order.get(b.id) ?? 0) ? a : b)).id
    },
    fresh(agent, page) {
      const why = reasons(agent, page)
      if (!why.length || why.some(w => !w.fresh)) return null
      return why.reduce((a, b) => ((order.get(a.id) ?? 0) <= (order.get(b.id) ?? 0) ? a : b)).id
    },
    role: agent => assigned.get(agent),
    entries,
  }
}

/** What an agent's role hears, in words: `every page`, or its entries joined. */
export const heardText = (entries: readonly string[]): string =>
  entries.includes('*') ? 'every page, also those made later' : entries.join(', ')
