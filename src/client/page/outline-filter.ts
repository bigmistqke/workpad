/** What ☰'s filter (All · Forms · Chats · Needs You · Dangling) and Chats' two toggles keep of its lines. */

export type Filter = 'all' | 'forms' | 'chats' | 'needs' | 'dangling'

export const FILTERS: { which: Filter; label: string }[] = [
  { which: 'all', label: 'All' },
  { which: 'forms', label: 'Forms' },
  { which: 'chats', label: 'Chats' },
  { which: 'needs', label: 'Needs You' },
  { which: 'dangling', label: 'Dangling' },
]

/** The filter a reader who never picked one sees. */
export const DEFAULT_FILTER: Filter = 'needs'

/** A filter kept in the browser, read back: anything else (a value an older version kept) is the default. */
export function readFilter(kept: string | null): Filter {
  return FILTERS.some(f => f.which === kept) ? (kept as Filter) : DEFAULT_FILTER
}

/** The filter that shows: Dangling, kept while nothing dangles, is the default (its option isn't there). */
export const showing = (which: Filter, dangles: boolean): Filter =>
  which === 'dangling' && !dangles ? DEFAULT_FILTER : which

/** What Chats shows: its chats, its comments; both by default. */
export type Kinds = { chats: boolean; comments: boolean }

/** Chats' toggles kept in the browser as the kinds switched off (`"chats comments"`), read back. */
export function readKinds(kept: string | null): Kinds {
  const off = new Set((kept ?? '').split(' '))
  return { chats: !off.has('chats'), comments: !off.has('comments') }
}

/** Chats' toggles as kept: the kinds switched off, or null when both are on. */
export function keptKinds(kinds: Kinds): string | null {
  const off = (['chats', 'comments'] as const).filter(k => !kinds[k])
  return off.length ? off.join(' ') : null
}

/** A line of ☰ as the filter reads it. */
export type FilterLine =
  | { kind: 'heading'; level: 2 | 3 }
  | { kind: 'form'; needs: boolean }
  | { kind: 'chat'; needs: boolean; comment?: boolean; page?: boolean; dangling?: boolean }
  /** a chat that waits for a view to be followed (a task list's, docked): it waits, so under every filter but Forms and Dangling */
  | { kind: 'away'; needs: boolean }

/** Whether a line is under no heading: the page's chat, and what is no longer on the page. */
const headless = (line: FilterLine) => line.kind === 'away' || (line.kind === 'chat' && (!!line.page || !!line.dangling))

/** Whether `which` keeps a line that is not a heading. */
function keeps(line: Exclude<FilterLine, { kind: 'heading' }>, which: Filter, kinds: Kinds): boolean {
  const dangling = line.kind === 'chat' && !!line.dangling
  switch (which) {
    case 'all':
      return !dangling
    case 'forms':
      return line.kind === 'form'
    case 'chats':
      return line.kind === 'away' || (line.kind === 'chat' && !dangling && (line.comment ? kinds.comments : kinds.chats))
    case 'needs':
      return line.needs && !dangling
    case 'dangling':
      return dangling
  }
}

/**
 * What a filter keeps of the page's lines (in the page's order, what dangles last): with All, every
 * heading and what is on the page; else the lines it keeps and the headings above them, a `##` with
 * its `###`. What dangles shows only under Dangling, under no heading, even while it waits.
 */
export function kept<L extends FilterLine>(all: L[], which: Filter, kinds: Kinds): L[] {
  const out: L[] = []
  let h2: L | null = null
  let h3: L | null = null
  for (const line of all) {
    if (line.kind === 'heading') {
      if (which === 'all') out.push(line)
      else if (line.level === 2) [h2, h3] = [line, null]
      else h3 = line
      continue
    }
    if (!keeps(line as Exclude<FilterLine, { kind: 'heading' }>, which, kinds)) continue
    if (which !== 'all' && !headless(line)) {
      if (h2) out.push(h2)
      if (h3) out.push(h3)
      h2 = h3 = null
    }
    out.push(line)
  }
  return out
}
