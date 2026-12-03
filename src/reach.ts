// What a URL written in a live block (`fetch`, `EventSource`) or given to `workpad fetch` reaches:
// a relative URL is one of the config's routes (`commits?n=5` → /api/routes/commits?n=5), and
// `@workpad/…` is workpad's own API (`@workpad/forms?state=open` → /api/forms?state=open), both on
// the project's server, below its base. Anything else (another site, a path of the server's own) is
// refused. Shared by the page, which carries a live block's requests, and the command line.

export type Reach =
  /** one of the config's routes: `path` below the project's base, `name` the route's */
  | { kind: 'route'; name: string; path: string }
  /** workpad's API: `path` below the project's base, `call` what follows `@workpad/` without its query */
  | { kind: 'workpad'; call: string; path: string }
  | { kind: 'refused'; why: string }

const WORKPAD = '@workpad/'

export function reach(input: string): Reach {
  const url = String(input).trim()
  if (url.startsWith(WORKPAD)) {
    const rest = url.slice(WORKPAD.length)
    const call = rest.split(/[?#]/)[0]!
    if (!call || call.split('/').some(s => !/^[\w-]+$/.test(s)))
      return { kind: 'refused', why: `${url}: name a call of workpad's API, such as @workpad/forms` }
    return { kind: 'workpad', call, path: `/api/${rest.replace(/#.*$/, '')}` }
  }
  const relative = url.replace(/^(\.\/)+/, '')
  const name = relative.split(/[/?#]/)[0]!
  if (/^[a-z][a-z\d+.-]*:/i.test(relative) || !/^[\w-]+$/.test(name))
    return {
      kind: 'refused',
      why: `${url}: refused: only the config's routes (a relative URL, such as commits?n=5) and workpad's API (@workpad/…) are reached`,
    }
  return { kind: 'route', name, path: `/api/routes/${relative.replace(/#.*$/, '')}` }
}
