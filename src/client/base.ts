// The path the page's project is served under: '' on a server of its own, `/rg/develop` under a
// shared server (see Entries in DESIGN.md). The server says it in the page's handoff. Every request
// the page makes, and every link it writes, starts with it; what the browser keeps (drafts, what
// was seen) is kept per project with it, since the projects of a shared server share one origin.
const handoff = (() => {
  try {
    return JSON.parse(document.getElementById('wp-page')?.textContent ?? '{}') as { base?: string }
  } catch {
    return {}
  }
})()

export const base: string = handoff.base ?? ''

/** A path of the project's server (`/api/events`) as this page requests it. */
export const url = (path: string): string => base + path

/** A localStorage key, kept apart from other projects' on the same origin. */
export const storageKey = (key: string): string => (base ? `${base}|${key}` : key)

/**
 * Whether the page is shown without its chrome (`chrome: none`, `?chrome=none`; the server marks the
 * reading area): no header, no bar at the bottom right, no dock, and only the toasts that say
 * something failed.
 */
export const bare = (): boolean => document.querySelector('.wp-body')?.getAttribute('data-wp-chrome') === 'none'
