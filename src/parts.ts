// A route to one part of a page: `/<page>/~<part>`, the part named as a link names it (src/anchors.ts):
// `chat:<name>` (a chat block), `form:<name>`, or a heading's anchor (`the-pieces`: that heading and
// what follows it, up to the next heading of its level or higher). The server renders only that
// part (pages/markdown.ts, RenderOptions.part); the page around it is the page's own. A last segment
// starting with `~` is a part (so a page named `~x` can't be reached), but in the project's files
// (`-/…`, whose names may hold one) and workpad's own paths (`_/…`, `api/…`), which have no parts.

/** A path's page and part (`design/x/~form:pick` → `design/x`, `form:pick`), or null when it names no part. */
export function splitPart(path: string): { page: string; part: string } | null {
  const m = /^(?:(.*)\/)?~([^/]+)\/?$/.exec(path)
  if (!m) return null
  const page = m[1] ?? ''
  if (page === '-' || /^(?:-|_|api)(?:\/|$)/.test(page)) return null
  return { page, part: m[2]! }
}

/** The part a page's address in the browser names, or null on the whole page. */
export const partOfPath = (pathname: string): string | null => {
  const m = /\/~([^/]+)\/?$/.exec(pathname)
  if (!m) return null
  try {
    return decodeURIComponent(m[1]!)
  } catch {
    return m[1]!
  }
}
