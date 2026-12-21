/**
 * Declares plugins' routes and commands, so the core can mount, check and document them.
 *
 * Plugins' routes and commands: declared, so the core mounts them under the plugin's name,
 * checks the token and the arguments before a plugin's code runs, and lists them in the help
 * and the docs. Two plugins can't collide: everything a plugin declares lives under its name,
 * and names are unique (and can't be a built-in command, nor a path of the core's API).
 *
 *   routes:   { 'GET /status': (req, ctx) => Response }               → GET /api/<plugin>/status
 *   commands: { '': { description, args, options, run }, stop: {…} } → workpad <plugin> [stop]
 */
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Command, FieldType, Plugin, PluginRoute, RouteContext } from './define.ts'
import { serveRoute } from './routes.ts'
import { crossSite } from './auth.ts'

/** A route as mounted: its method and full path, and the plugin it is from. */
export interface MountedRoute {
  /** GET, POST, …, or * for any */
  method: string
  /** `/api/<plugin>/<path>`, without a trailing slash */
  path: string
  /** declared with `/*`: takes every path below its own too */
  prefix: boolean
  route: PluginRoute
  plugin: string
  /** as declared: `GET /feed/*` */
  key: string
}

/** A plugin's command as the command line offers it: `workpad <plugin> [sub]`. */
export interface PluginCommand {
  /** the plugin's name */
  plugin: string
  sub: string
  command: Command
  /** `<plugin> <sub>`, as typed */
  name: string
}

// ---- fields --------------------------------------------------------------------------------------
// The small vocabulary of a route's body and query and a command's options: a type name, `?` for
// optional.

type BaseType = 'string' | 'number' | 'boolean' | 'string[]'

const TYPES: Record<BaseType, (v: unknown) => boolean> = {
  string: v => typeof v === 'string',
  number: v => typeof v === 'number' && Number.isFinite(v),
  boolean: v => typeof v === 'boolean',
  'string[]': v => Array.isArray(v) && v.every(x => typeof x === 'string'),
}

export function parseType(spec: FieldType | string, where: string): { type: BaseType; optional: boolean } {
  const optional = spec.endsWith('?')
  const type = optional ? spec.slice(0, -1) : spec
  if (!(type in TYPES))
    throw new Error(`${where}: unknown type "${spec}" (one of ${Object.keys(TYPES).join(', ')}, with ? when optional)`)
  return { type: type as BaseType, optional }
}

/** What is wrong with `value` against `spec` ({ name: 'string?' }), or null. Unknown fields are wrong too. */
export function checkFields(spec: Record<string, FieldType> = {}, input: unknown = {}, where: string): string | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return `${where} must be an object`
  const value = input as Record<string, unknown>
  for (const [name, s] of Object.entries(spec)) {
    const { type, optional } = parseType(s, where)
    if (value[name] === undefined) {
      if (!optional) return `${where}: ${name} is missing`
      continue
    }
    if (!TYPES[type](value[name])) return `${where}: ${name} must be ${type}`
  }
  for (const name of Object.keys(value)) if (!(name in spec)) return `${where}: unknown field ${name}`
  return null
}

/** Query strings are text: a number or boolean in the spec is read from it. */
export function fromQuery(spec: Record<string, FieldType> = {}, params: URLSearchParams): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, value] of params) {
    const field = spec[name]
    const type = field ? parseType(field, 'query').type : 'string'
    out[name] = type === 'number' ? Number(value) : type === 'boolean' ? value === 'true' || value === '' : value
  }
  return out
}

// ---- routes ------------------------------------------------------------------------------------
// A route is found by its path, then its method. A key's path is matched as it is (`'POST /prune'`
// is /api/chat/prune, `'GET /'` /api/chat itself), or, ending in `/*`, with everything below it
// (`'GET /feed/*'`: /feed, /feed/a/b). An exact path comes before a `/*` one, and of those the longest
// first: a route's own path is never taken by a wider one, and a typo under a plugin with no `/*`
// route is still a 404. What follows the route's path stays in the Request's URL.

const ROUTE = /^(GET|POST|PUT|PATCH|DELETE|\*) (\/[\w\-/.]*)$/

/**
 * The name below /api/ the core takes: its own plugin, `wp` (core.ts), whose routes include
 * the health check. A plugin can't be named like it, as its routes would be mounted over the core's.
 */
export const CORE_API = new Set(['wp'])

/** A plugin's routes, checked and mounted under /api/<name>/. Throws on a malformed one. */
export function mountRoutes(name: string, routes: Record<string, PluginRoute> = {}): MountedRoute[] {
  const table: MountedRoute[] = []
  for (const [key, route] of Object.entries(routes)) {
    // `/*` at its end: the path before it, and all below
    const prefix = key.endsWith('/*')
    const m = ROUTE.exec(prefix ? key.slice(0, -1) : key)
    if (!m)
      throw new Error(`plugin ${name}: route "${key}" must look like "GET /path" (or "* /path", or "GET /path/*" for all below it)`)
    if (typeof route !== 'function')
      throw new Error(`plugin ${name}: route "${key}" is a function, (req, ctx) => Response (json(…) makes one)`)
    for (const [field, spec] of Object.entries({ ...route.body, ...route.query }))
      parseType(spec, `plugin ${name}, route "${key}", ${field}`)
    const [, method, at] = m as unknown as [string, string, string]
    const path = `/api/${name}${at.replace(/\/+$/, '')}`
    if (table.some(r => r.method === method && r.path === path && r.prefix === prefix))
      throw new Error(`plugin ${name}: route "${key}" is declared twice`)
    table.push({ method, path, prefix, route, plugin: name, key })
  }
  return table
}

/**
 * The route a request's path and method go to, from every plugin's: null when no route's path
 * takes the path; `{ allow }` when some do, but none for its method.
 */
export function findRoute(
  table: MountedRoute[],
  pathname: string,
  method: string,
): { hit: MountedRoute } | { allow: string[] } | null {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const takes = table.filter(r => r.path === p || (r.prefix && p.startsWith(r.path + '/')))
  if (!takes.length) return null
  const hits = takes.filter(r => r.method === method || r.method === '*')
  if (!hits.length) return { allow: [...new Set(takes.map(r => r.method))] }
  // exact before /*, the longer before the shorter, a method named before *
  const rank = (r: MountedRoute) => [r.path === p && !r.prefix ? 1 : 0, r.path.length, r.method === '*' ? 0 : 1]
  hits.sort((a, b) => {
    const [x, y] = [rank(a), rank(b)]
    return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!
  })
  return { hit: hits[0]! }
}

const json = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(data))
}

/** Does this route need the project's token? Every one does, but one that says `auth: false`. */
export const needsToken = (route: PluginRoute) => route.auth !== false

export const TOKEN_NEEDED =
  "this needs the project's token: open a link from the command line, or send x-workpad-token"

/** Why a project's own file (`-/…`) is refused: only a browser or command with the token is shown them. */
export const REPO_TOKEN_NEEDED =
  "The project's files are shown only with its token: open a link the command line gives (`workpad show`), or send x-workpad-token."

/** The methods that change nothing. */
const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Has the request a body: a length above 0, or one sent in chunks. */
const hasBody = (req: IncomingMessage) =>
  Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined

/** Is its body declared JSON? */
const isJson = (req: IncomingMessage) =>
  (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase() === 'application/json'

/**
 * Answer a request with the route it goes to: false when none does. The core checks the token
 * (unless the route says `auth: false`) before the route's code runs, and a write without it for
 * where it comes from (`origins`: the other origins the server's pages may be at, see auth.ts);
 * `context` is what the route gets with the Request.
 */
export async function dispatch(
  table: MountedRoute[],
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  authorized: (req: IncomingMessage) => boolean,
  context: (hit: MountedRoute) => RouteContext,
  origins: readonly string[] = [],
): Promise<boolean> {
  const found = findRoute(table, url.pathname, req.method ?? 'GET')
  if (!found) return false
  if ('allow' in found) {
    res.setHeader('allow', found.allow.join(', '))
    json(res, 405, { error: `use ${found.allow.join(' or ')}` })
    return true
  }
  const { hit } = found
  // a GET that holds something here (a listener's line): never from another site's page
  if (hit.route.sameSite && crossSite(req, origins)) {
    json(res, 403, { error: 'refused: sent from a page of another site' })
    return true
  }
  if (needsToken(hit.route) && !authorized(req)) {
    json(res, 403, { error: TOKEN_NEEDED })
    return true
  }
  // A write open without the token: not from another site's page (auth.ts), and its body declared
  // JSON, which a page of another site can only send after CORS asks this server (which says no). A
  // raw route checks the type it takes itself.
  if (!needsToken(hit.route) && !READS.has(req.method ?? 'GET')) {
    if (crossSite(req, origins)) {
      json(res, 403, { error: 'refused: sent from a page of another site' })
      return true
    }
    if (!hit.route.raw && hasBody(req) && !isJson(req)) {
      json(res, 415, { error: 'send the body as application/json' })
      return true
    }
  }
  const ctx = context(hit)
  await serveRoute(
    `${hit.plugin} ${hit.key}`,
    request => hit.route(request, ctx),
    req,
    res,
    `http://${req.headers.host ?? 'localhost'}`,
  )
  return true
}

/** The routes for the docs: method, path, what it does, whether it needs the token, what it takes. */
export const describeRoutes = (table: MountedRoute[]) =>
  table.map(({ method, path, prefix, route }) => ({
    method,
    path: prefix ? `${path}/*` : path,
    description: route.description ?? '',
    auth: needsToken(route),
    body: route.body ?? null,
    query: route.query ?? null,
  }))

// ---- commands ----------------------------------------------------------------------------------

/** The commands of a plugin as `workpad <name> [sub]`, checked. */
export function pluginCommands(plugin: Plugin): PluginCommand[] {
  return Object.entries(plugin.commands ?? {}).map(([sub, command]) => {
    const where = `plugin ${plugin.name}, command "${sub}"`
    if (sub && !/^[\w-]+$/.test(sub)) throw new Error(`${where}: use letters, digits, - and _`)
    checkCommand(command, where)
    return {
      plugin: plugin.name,
      sub,
      command,
      name: [plugin.name, sub].filter(Boolean).join(' '),
    }
  })
}

function checkCommand(command: Command, where: string) {
  if (typeof command?.run !== 'function') throw new Error(`${where} has no run function`)
  for (const [name, o] of Object.entries(command.options ?? {})) parseType(o.type, `${where}, option ${name}`)
}

/** Do these arguments ask for help (--help or -h before any `--`)? */
export function asksHelp(args: string[]): boolean {
  const cut = args.indexOf('--')
  return (cut < 0 ? args : args.slice(0, cut)).some(a => a === '--help' || a === '-h')
}

/** `workpad <plugin> [sub] --help`: its usage, description, and each option with what it means. */
export function pluginCommandHelp({ name, command }: PluginCommand): string {
  const options = Object.entries(command.options ?? {}).map(([key, o]) => {
    const { type } = parseType(o.type, key)
    const flag = `--${key}${type === 'boolean' ? '' : ` <${o.value ?? type}>`}${o.short ? `, -${o.short}` : ''}`
    return `  ${flag.padEnd(22)} ${o.description ?? ''}`.trimEnd()
  })
  return [
    `usage: workpad ${[name, usage(command)].filter(Boolean).join(' ')}`,
    '',
    command.description,
    ...(options.length ? ['', ...options] : []),
    ...(command.rest ? ['', `after --: ${command.rest}, passed on as they are`] : []),
  ].join('\n')
}

/** `[page] [--restart] [-- <arguments>]` */
export function usage(command: Command): string {
  const options = Object.entries(command.options ?? {}).map(([name, o]) => {
    const { type } = parseType(o.type, name)
    return `[--${name}${type === 'boolean' ? '' : ` <${o.value ?? type}>`}]`
  })
  return [command.args ?? '', ...options, command.rest ? `[-- ${command.rest}]` : ''].filter(Boolean).join(' ')
}

/**
 * Parse a command's arguments by its declared options; throws with the usage on a wrong one. What
 * follows `--` is passed on untouched, as `rest`, when the command takes it.
 */
export function parseCommandArgs(command: Command, all: string[], name: string) {
  const cut = all.indexOf('--')
  const args = cut < 0 ? all : all.slice(0, cut)
  const rest = cut < 0 ? [] : all.slice(cut + 1)
  if (rest.length && !command.rest)
    throw new Error(`workpad ${name} takes nothing after --\nusage: workpad ${name} ${usage(command)}`)
  const options: ParseArgsOptionsConfig = Object.fromEntries(
    Object.entries(command.options ?? {}).map(([key, o]) => {
      const { type } = parseType(o.type, key)
      return [
        key,
        {
          type: type === 'boolean' ? ('boolean' as const) : ('string' as const),
          ...(o.short ? { short: o.short } : {}),
        },
      ]
    }),
  )
  let parsed
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true })
  } catch (err) {
    throw new Error(`${(err as Error).message}\nusage: workpad ${name} ${usage(command)}`)
  }
  const values: Record<string, unknown> = { ...parsed.values }
  for (const [key, o] of Object.entries(command.options ?? {})) {
    const { type, optional } = parseType(o.type, key)
    if (values[key] === undefined) {
      if (!optional && type !== 'boolean')
        throw new Error(`--${key} is missing\nusage: workpad ${name} ${usage(command)}`)
      continue
    }
    if (type === 'number') {
      values[key] = Number(values[key])
      if (!Number.isFinite(values[key])) throw new Error(`--${key} must be a number`)
    }
  }
  return { options: values, positionals: parsed.positionals, rest }
}
