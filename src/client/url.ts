/**
 * Reads and writes how a page is viewed (docks, folds, sorts) in its address's query.
 *
 * How a page is viewed is in its address's query (DESIGN.md): what is docked (`dock`), the windows'
 * folds (`fold`), the overview's sort (`sort`). Read and written here, part by part, so a part this
 * doesn't change stays as it was written, and the address stays readable: `:`, `/` and `@`
 * are written as they are, a list is comma-joined (a comma in a value escaped, as all else), a
 * flag is a bare name.
 * Written with `history.replaceState`: a change of view is no step for Back, and the hash stays.
 * Holds nothing: plugins take it too.
 */

const encode = (s: string) => encodeURIComponent(s).replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/%40/gi, '@')
const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '))
  } catch {
    return s
  }
}

const parts = () => location.search.slice(1).split('&').filter(Boolean)
const nameOf = (part: string) => decode(part.includes('=') ? part.slice(0, part.indexOf('=')) : part)
const rawOf = (name: string): string | null => {
  const part = parts().find(p => nameOf(p) === name)
  if (part == null) return null
  return part.includes('=') ? part.slice(part.indexOf('=') + 1) : ''
}

/** A part's value: null without it, '' for a bare name. */
export function viewParam(name: string): string | null {
  const raw = rawOf(name)
  return raw == null ? null : decode(raw)
}

/** A list part's values (comma-joined); none without it. */
export function viewList(name: string): string[] {
  const raw = rawOf(name)
  return raw ? raw.split(',').filter(Boolean).map(decode) : []
}

/** A part's value: a string, a list, true (a bare name); null, false or an empty list removes it. */
type Value = string | string[] | boolean | null

/** Change the parts named in `changes`, keeping the others, the hash too, with no step for Back. */
export function setView(changes: Record<string, Value>) {
  const written = (name: string, v: Value): string | null => {
    if (v == null || v === false || (Array.isArray(v) && !v.length)) return null
    if (v === true) return encode(name)
    return `${encode(name)}=${Array.isArray(v) ? v.map(encode).join(',') : encode(v)}`
  }
  const left = new Set(Object.keys(changes))
  const next: string[] = []
  for (const part of parts()) {
    const name = nameOf(part)
    if (!(name in changes)) next.push(part)
    else if (left.delete(name)) {
      const w = written(name, changes[name]!)
      if (w) next.push(w)
    }
  }
  for (const name of left) {
    const w = written(name, changes[name]!)
    if (w) next.push(w)
  }
  const search = next.length ? `?${next.join('&')}` : ''
  if (search === location.search) return
  history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`)
}
