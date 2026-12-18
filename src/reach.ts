/**
 * Works out what a URL given to `workpad fetch` reaches: a plugin's route or the core's.
 *
 * What a URL given to `workpad fetch` reaches: a relative URL is a plugin's route, its first segment
 * the plugin (`feed/sub?n=5` → /api/feed/sub?n=5), on the project's server, below its base. The core's
 * own routes are those of its plugin `wp` (`wp/forms?state=open` → /api/wp/forms?state=open). Anything
 * else (another site, a path of the server's own) is refused.
 */

export type Reach =
  /** a plugin's route: `path` below the project's base, `plugin` the plugin's name */
  | { kind: 'route'; plugin: string; path: string }
  | { kind: 'refused'; why: string }

export function reach(input: string): Reach {
  const url = String(input).trim()
  if (url.startsWith('@'))
    return { kind: 'refused', why: `${url}: refused: workpad's own routes are wp/<call>, such as wp/forms` }
  const relative = url.replace(/^(\.\/)+/, '')
  const plugin = relative.split(/[/?#]/)[0]!
  if (/^[a-z][a-z\d+.-]*:/i.test(relative) || !/^[\w-]+$/.test(plugin))
    return {
      kind: 'refused',
      why: `${url}: refused: only a plugin's routes (<plugin>/<path>, such as feed/latest?n=5) and workpad's own (wp/<call>) are reached`,
    }
  return { kind: 'route', plugin, path: `/api/${relative.replace(/#.*$/, '')}` }
}
