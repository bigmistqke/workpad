/**
 * Anchors: what a link's fragment goes to on a page.
 *
 * A heading's id is its slug, as GitHub and GitLab make it (`#open-questions`); a block's is
 * `<type>:<name>` (`#form:logger`, `#chat:notes`, `#tab:intro`), given out while the page renders
 * (BaseContext.anchor). A slug never holds a colon, so the two never meet; ids starting `wp-` are
 * the page's own.
 */
import { html, type Html } from './html.ts'

/** Text as a forge makes it an anchor, without numbering repeats: lowercased, punctuation dropped, spaces as hyphens. */
export const slugText = (text: string): string =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-')

/** What a block shows in place of its id when the page has one of that type and name already. */
export const anchorTaken = (type: string, name: string): Html =>
  html`<p class="wp-error" role="note">
    another ${type} on this page is named "${name}" already: links to #${type}:${name} go to that one
  </p>`

/** What a page can be linked to (`workpad anchors`): an id, what kind of thing it is, what it says. */
export interface Anchor {
  /** the id, the `#…` that goes to it */
  id: string
  /** its type (`form`, `chat`, `tab`, `details`, a plugin's own), or `heading` */
  kind: string
  /** what the reader sees of it, short: a heading's text, a details' label; the name when nothing else */
  label: string
}

const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

const textOf = (s: string) =>
  decode(s.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

/** The text of the element with id `id` in the HTML (what an aria-labelledby points at). */
function labelOf(html: string, id: string): string | undefined {
  const m = new RegExp(`<(\\w+)\\b[^>]*?\\sid="${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`).exec(html)
  if (!m) return undefined
  const after = html.slice(m.index + m[0].length)
  return textOf(after.slice(0, after.indexOf(`</${m[1]}>`)))
}

/**
 * The anchors in a page's HTML as the server renders it, in page order: its headings' ids and the
 * ids blocks asked for (BaseContext.anchor). What a page's script draws later (a chat's messages,
 * `#message:<id>`) isn't in it.
 */
export function anchorsOf(html: string): Anchor[] {
  const out: Anchor[] = []
  for (const m of html.matchAll(/<(\w+)\b[^>]*?\sid="([^"]+)"[^>]*>/g)) {
    const [tag, id] = [m[1].toLowerCase(), decode(m[2])]
    const labelledBy = /\saria-labelledby="([^"]*)"/.exec(m[0])?.[1]
    const named = /\saria-label="([^"]*)"/.exec(m[0])?.[1]
    const after = html.slice(m.index! + m[0].length)
    if (/^h[1-6]$/.test(tag)) {
      out.push({ id, kind: 'heading', label: textOf(after.slice(0, after.indexOf(`</${tag}>`))) })
      continue
    }
    const typed = /^([a-z][\w-]*):(.+)$/.exec(id)
    if (!typed || id.startsWith('wp-')) continue
    const [, kind, name] = typed
    // what names it: its aria-label or the element it's labelled by (a tab's title), a details' summary, else its name
    const label = named
      ? decode(named)
      : labelledBy && labelOf(html, labelledBy) !== undefined
        ? labelOf(html, labelledBy)!
        : kind === 'details'
        ? textOf(/<summary>([\s\S]*?)<\/summary>/.exec(after)?.[1] ?? name)
        : kind === 'step'
        ? // a timeline's step: its title, after the time it happened if it has one
          textOf(/^\s*(?:<time\b[^>]*>[\s\S]*?<\/time>\s*)?<div\b[^>]*\sdata-wp-title[^>]*>([\s\S]*?)<\/div>/.exec(after)?.[1] ?? name)
        : name
    out.push({ id, kind, label })
  }
  return out
}

/** A hash as a link writes it: escaped where it must be, the colon and slash of an id left readable. */
export const hashOf = (id: string): string => '#' + encodeURIComponent(id).replace(/%3A/gi, ':').replace(/%2F/gi, '/')

/**
 * The query that docks window `name` on the page (`?dock=task:<id>`, `?dock=chat:<name>`), written as
 * the page writes it (src/client/url.ts); none without one.
 */
export const dockQuery = (name: string | undefined): string =>
  name ? '?dock=' + encodeURIComponent(name).replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/%40/gi, '@') : ''

/** How many single-character edits turn `a` into `b`. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/**
 * Of a page's anchors, the `n` whose ids are nearest `id` by name, nearest first: what a link to a
 * missing anchor most likely meant. One of its own kind (`form:` for `form:…`) comes before one of
 * another at the same distance.
 */
export function closest(id: string, ids: string[], n = 3): string[] {
  const kind = id.includes(':') ? id.slice(0, id.indexOf(':') + 1) : ''
  return ids
    .map(other => ({ other, d: distance(id, other) - (kind && other.startsWith(kind) ? 0.5 : 0) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map(c => c.other)
}

/** For a message about a missing anchor: `; nearest: #a, #b` of those a page has, or how to list them. */
export const nearest = (id: string, ids: string[]): string =>
  ids.length
    ? `; nearest: ${closest(id, ids).map(hashOf).join(', ')} (\`workpad anchors\` lists all)`
    : '; it has no anchors'
