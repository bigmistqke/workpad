// What a URL given to `workpad fetch` reaches: a relative URL is a plugin's route, its first segment
// the plugin (`feed/sub?n=5` → /api/feed/sub?n=5), and `@workpad/…` is workpad's own API, the
// routes of its plugin `workpad` (`@workpad/forms?state=open` → /api/workpad/forms?state=open), both
// on the project's server, below its
// base. Anything else (another site, a path of the server's own) is refused.
import { CORE_API } from './plugins.ts'
import { CORE_PLUGIN } from './core.ts'

export type Reach =
  /** a plugin's route: `path` below the project's base, `plugin` the plugin's name */
  | { kind: 'route'; plugin: string; path: string }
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
    return { kind: 'workpad', call, path: `/api/workpad/${rest.replace(/#.*$/, '')}` }
  }
  const relative = url.replace(/^(\.\/)+/, '')
  const plugin = relative.split(/[/?#]/)[0]!
  if (/^[a-z][a-z\d+.-]*:/i.test(relative) || !/^[\w-]+$/.test(plugin))
    return {
      kind: 'refused',
      why: `${url}: refused: only a plugin's routes (<plugin>/<path>, such as feed/latest?n=5) and workpad's API (@workpad/…) are reached`,
    }
  // the core's own plugin is named as such: workpad/forms is @workpad/forms
  if (plugin === CORE_PLUGIN)
    return { kind: 'refused', why: `${url}: this is workpad's own API: @workpad/${relative.slice(plugin.length + 1)}` }
  if (CORE_API.has(plugin))
    return { kind: 'refused', why: `${url}: ${plugin} is workpad's own API: @workpad/${relative}` }
  return { kind: 'route', plugin, path: `/api/${relative.replace(/#.*$/, '')}` }
}
